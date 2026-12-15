/**
 * services/documentService.js — Core Document Management, Integrity & Digital Signatures
 *
 * Handles encrypted storage, SHA-256 hashing, immutable version chaining,
 * ECDSA P-256 digital signatures, decryption with RBAC/case access checks,
 * and tamper detection.
 */

const crypto = require("crypto");
const { sha256, canonicalJson } = require("../utils/hash");
const { recordAuditLog } = require("../utils/audit");
const { PostgresLedger } = require("./ledger/PostgresLedger");
const {
  KEY_ALGORITHM,
  isEcdsaP256KeyPair,
  signHashWithPrivateKey,
  verifySignatureWithPublicKey,
} = require("../utils/keys");

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  badgeNumber: true,
};

const SAFE_SIGNER_SELECT = {
  ...SAFE_ACTOR_SELECT,
  publicKey: true,
};

function sanitizeSigner(signer) {
  if (!signer) return null;
  return {
    id: signer.id,
    name: signer.name,
    email: signer.email,
    role: signer.role,
    badgeNumber: signer.badgeNumber || null,
  };
}

/**
 * Re-verify a single DigitalSignature row against the current version SHA-256 hash
 * and the signer's plaintext ECDSA P-256 public key.
 */
function verifySignatureRecord(versionSha256, sigRecord) {
  let valid = false;
  let reason = "ECDSA P-256 signature matches version SHA-256 hash and signer public key.";

  if (!sigRecord) {
    return null;
  }

  if (sigRecord.payloadHash !== versionSha256) {
    reason = "Version SHA-256 hash does not match the signed payload hash.";
  } else if (sigRecord.algorithm !== KEY_ALGORITHM) {
    reason = `Unsupported or mismatched signature algorithm (${sigRecord.algorithm}); expected ${KEY_ALGORITHM}.`;
  } else if (!sigRecord.signer?.publicKey) {
    reason = "Signer public key is missing.";
  } else if (
    verifySignatureWithPublicKey(
      versionSha256,
      sigRecord.signature,
      sigRecord.signer.publicKey
    )
  ) {
    valid = true;
  } else {
    reason = "ECDSA P-256 signature verification failed for signer public key or hash.";
  }

  return {
    id: sigRecord.id,
    entityType: sigRecord.entityType,
    entityId: sigRecord.entityId,
    documentVersionId: sigRecord.documentVersionId || null,
    signerId: sigRecord.signerId,
    signer: sanitizeSigner(sigRecord.signer),
    payloadHash: sigRecord.payloadHash,
    signature: sigRecord.signature,
    algorithm: sigRecord.algorithm,
    signedAt: sigRecord.signedAt,
    valid,
    status: valid ? "VALID" : "INVALID",
    reason,
  };
}

function evaluateVersionSignatures(versionSha256, rawSignatures = []) {
  const signatures = Array.isArray(rawSignatures)
    ? rawSignatures.map((sig) => verifySignatureRecord(versionSha256, sig)).filter(Boolean)
    : [];

  const signatureCount = signatures.length;
  const validCount = signatures.filter((s) => s.valid).length;
  const invalidCount = signatureCount - validCount;
  const signaturesStatus =
    signatureCount === 0 ? "UNSIGNED" : invalidCount === 0 ? "VALID" : "INVALID";

  return {
    signatureCount,
    validCount,
    invalidCount,
    signaturesStatus,
    allValid: signatureCount > 0 && invalidCount === 0,
    noInvalid: invalidCount === 0,
    signatures,
  };
}

function sanitizeVersion(ver) {
  if (!ver) return null;
  const sigEval = Array.isArray(ver.signatures)
    ? evaluateVersionSignatures(ver.sha256, ver.signatures)
    : null;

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
    ...(sigEval
      ? {
          signatureCount: sigEval.signatureCount,
          signaturesStatus: sigEval.signaturesStatus,
          signatures: sigEval.signatures,
        }
      : {}),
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

      if (tx.ledgerBlock) {
        const ledger = new PostgresLedger({ db });
        const block = await ledger.anchor(
          {
            entityType: "DOCUMENT_VERSION",
            entityId: version.id,
            action: "DOCUMENT_VERSION_ANCHORED",
            dataHash: version.sha256,
            metadata: {
              documentId: doc.id,
              caseId,
              versionNumber: 1,
              title: doc.title,
              documentType: doc.documentType,
            },
            signer: user.id,
          },
          { tx }
        );
        version.blockchainTxHash = block.blockHash;
        if (typeof tx.documentVersion.update === "function") {
          await tx.documentVersion.update({
            where: { id: version.id },
            data: { blockchainTxHash: block.blockHash },
          });
        }
      }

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
      document: sanitizeDocument({ ...result.doc, versions: [{ ...result.version, signatures: [] }] }),
      version: sanitizeVersion({ ...result.version, signatures: [] }),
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

      if (tx.ledgerBlock) {
        const ledger = new PostgresLedger({ db });
        const block = await ledger.anchor(
          {
            entityType: "DOCUMENT_VERSION",
            entityId: version.id,
            action: "DOCUMENT_VERSION_ANCHORED",
            dataHash: version.sha256,
            metadata: {
              documentId: document.id,
              caseId: document.caseId,
              versionNumber: nextVersionNumber,
              previousHash,
              reason,
            },
            signer: user.id,
          },
          { tx }
        );
        version.blockchainTxHash = block.blockHash;
        if (typeof tx.documentVersion.update === "function") {
          await tx.documentVersion.update({
            where: { id: version.id },
            data: { blockchainTxHash: block.blockHash },
          });
        }
      }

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
      version: sanitizeVersion({ ...result.version, signatures: [] }),
    };
  } catch (err) {
    await storage.delete(storagePath).catch(() => {});
    throw err;
  }
}

/**
 * Sign a specific DocumentVersion's SHA-256 hash using the authenticated user's
 * decrypted ECDSA P-256 private key, persist a DigitalSignature, and audit-log.
 */
async function signDocumentVersion({
  db,
  document,
  version,
  user,
  ipAddress = null,
  userAgent = null,
}) {
  const signerRecord = await db.user.findUnique({
    where: { id: user.id },
    select: {
      ...SAFE_ACTOR_SELECT,
      isActive: true,
      publicKey: true,
      encryptedPrivateKey: true,
    },
  });

  if (!signerRecord || !signerRecord.isActive) {
    const err = new Error("Signer account not found or inactive.");
    err.statusCode = 403;
    throw err;
  }

  if (!isEcdsaP256KeyPair(signerRecord.publicKey, signerRecord.encryptedPrivateKey)) {
    const err = new Error(
      "ECDSA P-256 signing keypair is not provisioned for this user. Please log in again."
    );
    err.statusCode = 422;
    throw err;
  }

  const existingSignature = await db.digitalSignature.findFirst({
    where: {
      documentVersionId: version.id,
      signerId: signerRecord.id,
    },
  });

  if (existingSignature) {
    const err = new Error("You have already signed this document version.");
    err.statusCode = 409;
    throw err;
  }

  const signatureValue = signHashWithPrivateKey(
    version.sha256,
    signerRecord.encryptedPrivateKey
  );

  const created = await db.$transaction(async (tx) => {
    const sig = await tx.digitalSignature.create({
      data: {
        entityType: "DOCUMENT_VERSION",
        entityId: version.id,
        documentVersionId: version.id,
        signerId: signerRecord.id,
        payloadHash: version.sha256,
        signature: signatureValue,
        algorithm: KEY_ALGORITHM,
      },
      include: {
        signer: { select: SAFE_SIGNER_SELECT },
      },
    });

    if (tx.ledgerBlock) {
      const ledger = new PostgresLedger({ db });
      const sigDataHash = sha256(
        canonicalJson({
          signatureId: sig.id,
          documentId: document.id,
          documentVersionId: version.id,
          payloadHash: version.sha256,
          signature: sig.signature,
          signerId: signerRecord.id,
        })
      );
      await ledger.anchor(
        {
          entityType: "DIGITAL_SIGNATURE",
          entityId: sig.id,
          action: "DOCUMENT_VERSION_SIGNED",
          dataHash: sigDataHash,
          metadata: {
            documentId: document.id,
            documentVersionId: version.id,
            versionNumber: version.versionNumber,
            caseId: document.caseId,
            payloadHash: version.sha256,
            algorithm: KEY_ALGORITHM,
          },
          signer: signerRecord.id,
        },
        { tx }
      );
    }

    await recordAuditLog(tx, {
      action: "DOCUMENT_SIGNED",
      entityType: "DOCUMENT",
      entityId: document.id,
      userId: signerRecord.id,
      caseId: document.caseId,
      metadata: {
        documentId: document.id,
        documentVersionId: version.id,
        versionNumber: version.versionNumber,
        signatureId: sig.id,
        algorithm: KEY_ALGORITHM,
        payloadHash: version.sha256,
      },
      ipAddress,
      userAgent,
    });

    return sig;
  });

  return {
    documentId: document.id,
    versionId: version.id,
    versionNumber: version.versionNumber,
    signature: verifySignatureRecord(version.sha256, created),
  };
}

/**
 * Re-verify all stored digital signatures on a DocumentVersion and audit-log the check.
 */
async function verifyVersionSignaturesAction({
  db,
  document,
  version,
  user,
  ipAddress = null,
  userAgent = null,
}) {
  const rawSignatures = db.digitalSignature
    ? await db.digitalSignature.findMany({
        where: { documentVersionId: version.id },
        include: { signer: { select: SAFE_SIGNER_SELECT } },
        orderBy: { signedAt: "asc" },
      })
    : version.signatures || [];

  const evalResult = evaluateVersionSignatures(version.sha256, rawSignatures);

  await recordAuditLog(db, {
    action:
      evalResult.signaturesStatus === "INVALID"
        ? "DOCUMENT_SIGNATURE_INVALID"
        : "DOCUMENT_SIGNATURE_VERIFIED",
    entityType: "DOCUMENT",
    entityId: document.id,
    userId: user.id,
    caseId: document.caseId,
    metadata: {
      documentId: document.id,
      documentVersionId: version.id,
      versionNumber: version.versionNumber,
      status: evalResult.signaturesStatus,
      valid: evalResult.allValid,
      signatureCount: evalResult.signatureCount,
      invalidCount: evalResult.invalidCount,
    },
    ipAddress,
    userAgent,
  });

  return {
    documentId: document.id,
    versionId: version.id,
    versionNumber: version.versionNumber,
    payloadHash: version.sha256,
    algorithm: KEY_ALGORITHM,
    valid: evalResult.allValid,
    status: evalResult.signaturesStatus,
    signatureCount: evalResult.signatureCount,
    validCount: evalResult.validCount,
    invalidCount: evalResult.invalidCount,
    signatures: evalResult.signatures,
  };
}

/**
 * Verify integrity of a document's version(s) by decrypting stored files,
 * re-computing SHA-256, validating previousHash chaining across versions,
 * and re-verifying all stored ECDSA P-256 digital signatures.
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
    include: {
      signatures: {
        include: { signer: { select: SAFE_SIGNER_SELECT } },
        orderBy: { signedAt: "asc" },
      },
    },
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
      signaturesValid: false,
      signaturesStatus: "UNSIGNED",
      signatureCount: 0,
      signatures: [],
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

    const rawSignatures = Array.isArray(ver.signatures)
      ? ver.signatures
      : db.digitalSignature
      ? await db.digitalSignature.findMany({
          where: { documentVersionId: ver.id },
          include: { signer: { select: SAFE_SIGNER_SELECT } },
          orderBy: { signedAt: "asc" },
        })
      : [];

    const sigEval = evaluateVersionSignatures(ver.sha256, rawSignatures);

    let computedHash = null;
    let fileStatus = "MATCH";
    let reason =
      sigEval.signatureCount > 0
        ? "Decrypted file SHA-256 matches recorded hash and ECDSA P-256 signature(s) are valid."
        : "Decrypted file SHA-256 matches recorded hash.";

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
      } else if (sigEval.invalidCount > 0) {
        fileStatus = "MISMATCH";
        reason =
          sigEval.signatures.find((s) => !s.valid)?.reason ||
          "ECDSA P-256 digital signature verification failed.";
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
      signaturesStatus: sigEval.signaturesStatus,
      signaturesValid: sigEval.noInvalid,
      signatureCount: sigEval.signatureCount,
      signatures: sigEval.signatures,
      details: reason,
    });
  }

  const targetResult = versionNumber
    ? versionResults.find((v) => v.versionNumber === versionNumber)
    : versionResults[versionResults.length - 1];

  const overallSignaturesValid = versionNumber
    ? Boolean(targetResult?.signaturesValid)
    : versionResults.every((v) => v.signaturesValid);

  const overallMatch =
    Boolean(targetResult) &&
    targetResult.status === "MATCH" &&
    chainValid &&
    overallSignaturesValid &&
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
        signaturesValid: overallSignaturesValid,
        signaturesStatus: targetResult?.signaturesStatus || "UNSIGNED",
        signatureCount: targetResult?.signatureCount || 0,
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
            signaturesValid: overallSignaturesValid,
            signaturesStatus: targetResult?.signaturesStatus || "UNSIGNED",
            reason: targetResult?.details || "Hash, chain, or signature mismatch detected.",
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
    signaturesValid: overallSignaturesValid,
    signaturesStatus: targetResult?.signaturesStatus || "UNSIGNED",
    signatureCount: targetResult?.signatureCount || 0,
    signatures: targetResult?.signatures || [],
    details: targetResult?.details || "Verification completed.",
    versions: versionResults,
  };
}

module.exports = {
  SAFE_ACTOR_SELECT,
  SAFE_SIGNER_SELECT,
  verifySignatureRecord,
  evaluateVersionSignatures,
  sanitizeVersion,
  sanitizeDocument,
  assertCaseAccessForDocument,
  createDocumentWithV1,
  appendDocumentVersion,
  signDocumentVersion,
  verifyVersionSignaturesAction,
  verifyDocumentIntegrity,
};
