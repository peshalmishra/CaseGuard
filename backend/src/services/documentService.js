/**
 * services/documentService.js — Core Document Management & Integrity Logic
 *
 * Handles encrypted storage, SHA-256 hashing, immutable version chaining,
 * decryption with RBAC/case access checks, and tamper detection.
 */

const crypto = require("crypto");
const { sha256 } = require("../utils/hash");
const { recordAuditLog } = require("../utils/audit");

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  badgeNumber: true,
};

function sanitizeVersion(ver) {
  if (!ver) return null;
  return {
    id: ver.id,
    documentId: ver.documentId,
    versionNumber: ver.versionNumber,
    sha256: ver.sha256,
    previousHash: ver.previousHash || null,
    authorId: ver.authorId,
    author: ver.author || null,
    reason: ver.reason || null,
    size: ver.size,
    mimeType: ver.mimeType,
    originalFilename: ver.originalFilename || null,
    blockchainTxHash: ver.blockchainTxHash || null,
    createdAt: ver.createdAt,
  };
}

function sanitizeDocument(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description || null,
    summary: doc.summary || null,
    documentType: doc.documentType,
    caseId: doc.caseId,
    case: doc.case || null,
    uploadedById: doc.uploadedById,
    uploadedBy: doc.uploadedBy || null,
    currentVersion: doc.currentVersion,
    isConfidential: Boolean(doc.isConfidential),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    ...(doc.versions ? { versions: doc.versions.map(sanitizeVersion) } : {}),
  };
}

/**
 * Verify a user can access a given caseId (mirrors requireCaseAccess semantics,
 * allowing AUDITOR on verification/read operations).
 */
async function assertCaseAccessForDocument(db, user, caseId, { isAuditorAllowed = false } = {}) {
  if (user.role === "ADMIN") return true;
  if (isAuditorAllowed && user.role === "AUDITOR") return true;

  const targetCase = await db.case.findUnique({
    where: { id: caseId },
    select: { id: true, createdById: true },
  });

  if (!targetCase) return false;
  if (targetCase.createdById === user.id) return true;

  const assignment = await db.caseAssignment.findFirst({
    where: { caseId, userId: user.id, removedAt: null },
    select: { id: true },
  });

  return Boolean(assignment);
}

/**
 * Upload a brand new document (v1) to a case.
 */
async function createDocumentWithV1({
  db,
  storage,
  caseId,
  user,
  file,
  meta,
  ipAddress = null,
  userAgent = null,
}) {
  const documentId = crypto.randomUUID();
  const storagePath = `documents/${caseId}/${documentId}/v1-${crypto.randomUUID()}.enc`;

  const stored = await storage.put(file.buffer, { storagePath });

  try {
    const result = await db.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: {
          id: documentId,
          title: meta.title || file.originalname,
          description: meta.description || null,
          summary: meta.summary || null,
          documentType: meta.documentType || "OTHER",
          caseId,
          uploadedById: user.id,
          currentVersion: 1,
          isConfidential: Boolean(meta.isConfidential),
        },
        include: {
          uploadedBy: { select: SAFE_ACTOR_SELECT },
          case: { select: { id: true, caseNumber: true, title: true } },
        },
      });

      const version = await tx.documentVersion.create({
        data: {
          documentId: doc.id,
          versionNumber: 1,
          sha256: stored.sha256,
          previousHash: null,
          authorId: user.id,
          reason: meta.reason || "Initial document upload",
          storagePath: stored.storagePath,
          iv: stored.iv,
          authTag: stored.authTag,
          size: stored.size,
          mimeType: file.mimetype,
          originalFilename: file.originalname,
        },
        include: {
          author: { select: SAFE_ACTOR_SELECT },
        },
      });

      await recordAuditLog(tx, {
        action: "DOCUMENT_UPLOADED",
        entityType: "DOCUMENT",
        entityId: doc.id,
        userId: user.id,
        caseId,
        metadata: {
          title: doc.title,
          documentType: doc.documentType,
          versionNumber: 1,
          sha256: stored.sha256,
          size: stored.size,
          mimeType: file.mimetype,
        },
        ipAddress,
        userAgent,
      });

      return { doc, version };
    });

    return {
      document: sanitizeDocument({ ...result.doc, versions: [result.version] }),
      version: sanitizeVersion(result.version),
    };
  } catch (err) {
    await storage.delete(storagePath).catch(() => {});
    throw err;
  }
}

/**
 * Append a new immutable version to an existing document.
 */
async function appendDocumentVersion({
  db,
  storage,
  document,
  user,
  file,
  reason,
  ipAddress = null,
  userAgent = null,
}) {
  const latestVersion = await db.documentVersion.findFirst({
    where: { documentId: document.id },
    orderBy: { versionNumber: "desc" },
  });

  const nextVersionNumber = (latestVersion?.versionNumber || 0) + 1;
  const previousHash = latestVersion?.sha256 || null;
  const storagePath = `documents/${document.caseId}/${document.id}/v${nextVersionNumber}-${crypto.randomUUID()}.enc`;

  const stored = await storage.put(file.buffer, { storagePath });

  try {
    const result = await db.$transaction(async (tx) => {
      const version = await tx.documentVersion.create({
        data: {
          documentId: document.id,
          versionNumber: nextVersionNumber,
          sha256: stored.sha256,
          previousHash,
          authorId: user.id,
          reason,
          storagePath: stored.storagePath,
          iv: stored.iv,
          authTag: stored.authTag,
          size: stored.size,
          mimeType: file.mimetype,
          originalFilename: file.originalname,
        },
        include: {
          author: { select: SAFE_ACTOR_SELECT },
        },
      });

      const updatedDoc = await tx.document.update({
        where: { id: document.id },
        data: { currentVersion: nextVersionNumber },
        include: {
          uploadedBy: { select: SAFE_ACTOR_SELECT },
          case: { select: { id: true, caseNumber: true, title: true } },
        },
      });

      await recordAuditLog(tx, {
        action: "DOCUMENT_VERSION_ADDED",
        entityType: "DOCUMENT",
        entityId: document.id,
        userId: user.id,
        caseId: document.caseId,
        metadata: {
          versionNumber: nextVersionNumber,
          sha256: stored.sha256,
          previousHash,
          reason,
        },
        ipAddress,
        userAgent,
      });

      return { doc: updatedDoc, version };
    });

    return {
      document: sanitizeDocument(result.doc),
      version: sanitizeVersion(result.version),
    };
  } catch (err) {
    await storage.delete(storagePath).catch(() => {});
    throw err;
  }
}

/**
 * Verify integrity of a document's version(s) by decrypting stored files,
 * re-computing SHA-256, and validating previousHash chaining across versions.
 */
async function verifyDocumentIntegrity({
  db,
  storage,
  document,
  versionNumber = null,
  user,
  ipAddress = null,
  userAgent = null,
}) {
  const allVersions = await db.documentVersion.findMany({
    where: { documentId: document.id },
    orderBy: { versionNumber: "asc" },
  });

  if (allVersions.length === 0) {
    return {
      status: "MISMATCH",
      verified: false,
      documentId: document.id,
      versionNumber: null,
      recordedHash: null,
      computedHash: null,
      chainValid: false,
      details: "No document versions found.",
      versions: [],
    };
  }

  let chainValid = true;
  const versionResults = [];

  for (let i = 0; i < allVersions.length; i += 1) {
    const ver = allVersions[i];
    const expectedPrevHash = i === 0 ? null : allVersions[i - 1].sha256;
    const prevLinkValid = (ver.previousHash || null) === expectedPrevHash;
    if (!prevLinkValid) {
      chainValid = false;
    }

    let computedHash = null;
    let fileStatus = "MATCH";
    let reason = "Decrypted file SHA-256 matches recorded hash.";

    try {
      const plaintext = await storage.get(ver.storagePath, {
        iv: ver.iv,
        authTag: ver.authTag,
      });
      computedHash = sha256(plaintext);

      if (computedHash !== ver.sha256) {
        fileStatus = "MISMATCH";
        reason = "Computed SHA-256 of decrypted contents does not match recorded hash.";
      } else if (!prevLinkValid) {
        fileStatus = "MISMATCH";
        reason = "Version previousHash chain link does not match prior version SHA-256.";
      }
    } catch (err) {
      fileStatus = "MISMATCH";
      reason =
        err.code === "ENOENT"
          ? "Encrypted file is missing from storage."
          : "AES-256-GCM decryption/authentication failed; file on disk was modified or corrupted.";
    }

    versionResults.push({
      versionNumber: ver.versionNumber,
      status: fileStatus,
      verified: fileStatus === "MATCH",
      recordedHash: ver.sha256,
      computedHash,
      previousHash: ver.previousHash || null,
      prevLinkValid,
      details: reason,
    });
  }

  const targetResult = versionNumber
    ? versionResults.find((v) => v.versionNumber === versionNumber)
    : versionResults[versionResults.length - 1];

  const overallMatch =
    Boolean(targetResult) &&
    targetResult.status === "MATCH" &&
    chainValid &&
    (versionNumber ? true : versionResults.every((v) => v.status === "MATCH"));

  const overallStatus = overallMatch ? "MATCH" : "MISMATCH";

  await db.$transaction(async (tx) => {
    await recordAuditLog(tx, {
      action: overallMatch ? "DOCUMENT_VERIFIED" : "DOCUMENT_TAMPER_DETECTED",
      entityType: "DOCUMENT",
      entityId: document.id,
      userId: user.id,
      caseId: document.caseId,
      metadata: {
        status: overallStatus,
        versionNumber: targetResult?.versionNumber || null,
        recordedHash: targetResult?.recordedHash || null,
        computedHash: targetResult?.computedHash || null,
        chainValid,
      },
      ipAddress,
      userAgent,
    });

    if (!overallMatch) {
      await tx.alert.create({
        data: {
          type: "HASH_MISMATCH",
          severity: "CRITICAL",
          status: "OPEN",
          entityRefs: [
            { entityType: "DOCUMENT", entityId: document.id },
            { entityType: "CASE", entityId: document.caseId },
          ],
          message: `Integrity verification failed (${overallStatus}) for document "${document.title}" (v${
            targetResult?.versionNumber || document.currentVersion
          }).`,
          details: {
            recordedHash: targetResult?.recordedHash || null,
            computedHash: targetResult?.computedHash || null,
            chainValid,
            reason: targetResult?.details || "Hash or chain mismatch detected.",
          },
        },
      });
    }
  });

  return {
    status: overallStatus,
    verified: overallMatch,
    documentId: document.id,
    versionNumber: targetResult?.versionNumber || null,
    recordedHash: targetResult?.recordedHash || null,
    computedHash: targetResult?.computedHash || null,
    chainValid,
    details: targetResult?.details || "Verification completed.",
    versions: versionResults,
  };
}

module.exports = {
  SAFE_ACTOR_SELECT,
  sanitizeVersion,
  sanitizeDocument,
  assertCaseAccessForDocument,
  createDocumentWithV1,
  appendDocumentVersion,
  verifyDocumentIntegrity,
};
