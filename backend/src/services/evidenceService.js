/**
 * services/evidenceService.js — Evidence Registry, Custody Chaining & Integrity Verification
 */

const crypto = require("crypto");
const {
  GENESIS_HASH,
  sha256,
  canonicalJson,
  computeTransferEntryHash,
  verifyHashChain,
} = require("../utils/hash");
const { AuditService } = require("./auditService");

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  badgeNumber: true,
};

function sanitizeEvidence(ev) {
  if (!ev) return null;
  return {
    id: ev.id,
    evidenceNumber: ev.evidenceNumber,
    title: ev.title,
    description: ev.description,
    type: ev.type,
    status: ev.status,
    caseId: ev.caseId,
    case: ev.case || null,
    collectedById: ev.collectedById,
    collectedBy: ev.collectedBy || null,
    currentCustodianId: ev.currentCustodianId || null,
    currentCustodian: ev.currentCustodian || null,
    collectionDate: ev.collectionDate,
    collectionLocation: ev.collectionLocation || null,
    storageLocation: ev.storageLocation || null,
    sha256Hash: ev.sha256Hash || null,
    hasFile: Boolean(ev.storagePath),
    size: ev.size || null,
    mimeType: ev.mimeType || null,
    blockchainTxHash: ev.blockchainTxHash || null,
    notes: ev.notes || null,
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
    ...(ev._count ? { _count: ev._count } : {}),
    ...(ev.transfers ? { transfers: ev.transfers } : {}),
  };
}

function generateEvidenceNumber() {
  const year = new Date().getUTCFullYear();
  const rand = Math.floor(1000 + Math.random() * 9000);
  const suffix = Math.floor(10 + Math.random() * 90);
  return `EV-${year}-${rand}-${suffix}`;
}

async function assertCaseAccessForEvidence(db, user, caseId, { isAuditorAllowed = false } = {}) {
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

async function registerEvidence({
  db,
  storage,
  user,
  input,
  file = null,
  ipAddress = null,
  userAgent = null,
}) {
  const evidenceId = crypto.randomUUID();
  const evidenceNumber = input.evidenceNumber || generateEvidenceNumber();
  const collectionDate = input.collectionDate ? new Date(input.collectionDate) : new Date();

  let fileStorage = null;
  let storagePath = null;

  if (file) {
    storagePath = `evidence/${input.caseId}/${evidenceId}/${crypto.randomUUID()}.enc`;
    fileStorage = await storage.put(file.buffer, { storagePath });
  }

  const sha256Hash = fileStorage
    ? fileStorage.sha256
    : sha256(
        canonicalJson({
          evidenceNumber,
          title: input.title,
          description: input.description,
          type: input.type,
          caseId: input.caseId,
          collectionDate: collectionDate.toISOString(),
        })
      );

  try {
    const created = await db.$transaction(async (tx) => {
      const ev = await tx.evidence.create({
        data: {
          id: evidenceId,
          evidenceNumber,
          title: input.title,
          description: input.description,
          type: input.type,
          status: "COLLECTED",
          caseId: input.caseId,
          collectedById: user.id,
          currentCustodianId: user.id,
          collectionDate,
          collectionLocation: input.collectionLocation || null,
          storageLocation: input.storageLocation || null,
          sha256Hash,
          storagePath: fileStorage?.storagePath || null,
          iv: fileStorage?.iv || null,
          authTag: fileStorage?.authTag || null,
          size: fileStorage?.size || null,
          mimeType: file?.mimetype || null,
          notes: input.notes || null,
        },
        include: {
          case: { select: { id: true, caseNumber: true, title: true } },
          collectedBy: { select: SAFE_ACTOR_SELECT },
          currentCustodian: { select: SAFE_ACTOR_SELECT },
        },
      });

      await AuditService.log(
        "EVIDENCE_UPLOADED",
        user,
        { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
        {
          evidenceNumber: ev.evidenceNumber,
          type: ev.type,
          sha256Hash: ev.sha256Hash,
          hasFile: Boolean(fileStorage),
        },
        ipAddress,
        userAgent,
        { tx }
      );

      return ev;
    });

    return sanitizeEvidence(created);
  } catch (err) {
    if (storagePath) {
      await storage.delete(storagePath).catch(() => {});
    }
    throw err;
  }
}

async function transferEvidenceCustody({
  db,
  evidence,
  user,
  toUser,
  input,
  ipAddress = null,
  userAgent = null,
}) {
  return db.$transaction(async (tx) => {
    const latestTransfer = await tx.evidenceTransfer.findFirst({
      where: { evidenceId: evidence.id },
      orderBy: { transferredAt: "desc" },
      select: { entryHash: true },
    });

    const prevHash = latestTransfer?.entryHash || GENESIS_HASH;
    const fromUserId = evidence.currentCustodianId || evidence.collectedById;
    const transferredAt = new Date();

    const entryHash = computeTransferEntryHash({
      evidenceId: evidence.id,
      fromUserId,
      toUserId: toUser.id,
      reason: input.reason,
      prevHash,
      transferredAt,
    });

    const transfer = await tx.evidenceTransfer.create({
      data: {
        evidenceId: evidence.id,
        fromUserId,
        toUserId: toUser.id,
        fromLocation: evidence.storageLocation || evidence.collectionLocation || null,
        toLocation: input.toLocation || evidence.storageLocation || null,
        reason: input.reason,
        conditionNotes: input.conditionNotes || null,
        prevHash,
        entryHash,
        transferredAt,
      },
      include: {
        fromUser: { select: SAFE_ACTOR_SELECT },
        toUser: { select: SAFE_ACTOR_SELECT },
      },
    });

    const updatedEvidence = await tx.evidence.update({
      where: { id: evidence.id },
      data: {
        currentCustodianId: toUser.id,
        ...(input.toLocation ? { storageLocation: input.toLocation } : {}),
        ...(input.newStatus ? { status: input.newStatus } : {}),
      },
      include: {
        case: { select: { id: true, caseNumber: true, title: true } },
        collectedBy: { select: SAFE_ACTOR_SELECT },
        currentCustodian: { select: SAFE_ACTOR_SELECT },
      },
    });

    await AuditService.log(
      "EVIDENCE_TRANSFERRED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        evidenceNumber: evidence.evidenceNumber,
        fromUserId,
        toUserId: toUser.id,
        toLocation: input.toLocation || null,
        reason: input.reason,
        entryHash,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    return { transfer, evidence: sanitizeEvidence(updatedEvidence) };
  });
}

async function verifyEvidenceIntegrity({
  db,
  storage,
  evidence,
  user,
  ipAddress = null,
  userAgent = null,
}) {
  const transfers = await db.evidenceTransfer.findMany({
    where: { evidenceId: evidence.id },
    orderBy: { transferredAt: "asc" },
  });

  const chainCheck = verifyHashChain(transfers, computeTransferEntryHash, {
    prevField: "prevHash",
    hashField: "entryHash",
    genesisPrev: GENESIS_HASH,
  });

  let fileIntegrityValid = true;
  let computedFileHash = null;
  let details = "Custody transfer chain verified intact.";

  if (evidence.storagePath) {
    try {
      const plaintext = await storage.get(evidence.storagePath, {
        iv: evidence.iv,
        authTag: evidence.authTag,
      });
      computedFileHash = sha256(plaintext);
      if (computedFileHash !== evidence.sha256Hash) {
        fileIntegrityValid = false;
        details = "Digital evidence SHA-256 does not match recorded hash.";
      } else {
        details = "Digital evidence AES-256-GCM file and custody transfer chain verified intact.";
      }
    } catch {
      fileIntegrityValid = false;
      details = "Digital evidence file failed decryption/authentication or is missing from storage.";
    }
  }

  if (!chainCheck.valid) {
    details = chainCheck.reason || "Custody transfer chain break detected.";
  }

  const verified = chainCheck.valid && fileIntegrityValid;
  const status = verified ? "MATCH" : "MISMATCH";

  await db.$transaction(async (tx) => {
    await AuditService.log(
      verified ? "EVIDENCE_VERIFIED" : "EVIDENCE_TAMPER_DETECTED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        evidenceNumber: evidence.evidenceNumber,
        status,
        custodyChainValid: chainCheck.valid,
        fileIntegrityValid,
        transferCount: transfers.length,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    if (!verified) {
      await tx.alert.create({
        data: {
          type: chainCheck.valid ? "HASH_MISMATCH" : "CHAIN_BREAK",
          severity: "CRITICAL",
          status: "OPEN",
          entityRefs: [
            { entityType: "EVIDENCE", entityId: evidence.id },
            { entityType: "CASE", entityId: evidence.caseId },
          ],
          message: `Integrity check failed (${status}) for evidence ${evidence.evidenceNumber}.`,
          details: {
            custodyChainValid: chainCheck.valid,
            fileIntegrityValid,
            reason: details,
          },
        },
      });
    }
  });

  return {
    status,
    verified,
    evidenceId: evidence.id,
    evidenceNumber: evidence.evidenceNumber,
    custodyChainValid: chainCheck.valid,
    brokenAtIndex: chainCheck.brokenAtIndex,
    fileIntegrityValid,
    recordedHash: evidence.sha256Hash || null,
    computedHash: computedFileHash,
    transferCount: transfers.length,
    details,
  };
}

module.exports = {
  SAFE_ACTOR_SELECT,
  sanitizeEvidence,
  assertCaseAccessForEvidence,
  registerEvidence,
  transferEvidenceCustody,
  verifyEvidenceIntegrity,
};
