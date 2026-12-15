/**
 * services/evidenceService.js — Evidence Registry, Signed Custody Transfers,
 * Chain Continuity & Gap/Break Verification
 */

const crypto = require("crypto");
const {
  GENESIS_HASH,
  sha256,
  canonicalJson,
  computeTransferEntryHash,
  verifyHashChain,
} = require("../utils/hash");
const {
  KEY_ALGORITHM,
  isEcdsaP256KeyPair,
  signHashWithPrivateKey,
  verifySignatureWithPublicKey,
} = require("../utils/keys");
const { AuditService } = require("./auditService");
const { PostgresLedger } = require("./ledger/PostgresLedger");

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

function sanitizeActor(actor) {
  if (!actor) return null;
  return {
    id: actor.id,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    badgeNumber: actor.badgeNumber || null,
  };
}

function sanitizeTransfer(tr) {
  if (!tr) return null;
  return {
    id: tr.id,
    evidenceId: tr.evidenceId,
    status: tr.status || "ACCEPTED",
    newStatus: tr.newStatus || null,
    fromUserId: tr.fromUserId,
    toUserId: tr.toUserId,
    initiatedById: tr.initiatedById || tr.fromUserId,
    fromUser: sanitizeActor(tr.fromUser),
    toUser: sanitizeActor(tr.toUser),
    fromCustodian: sanitizeActor(tr.fromUser),
    toCustodian: sanitizeActor(tr.toUser),
    initiatedBy: sanitizeActor(tr.initiatedBy || tr.fromUser),
    fromLocation: tr.fromLocation || null,
    toLocation: tr.toLocation || null,
    reason: tr.reason,
    conditionNotes: tr.conditionNotes || null,
    prevHash: tr.prevHash || null,
    previousTransferHash: tr.prevHash || null,
    entryHash: tr.entryHash,
    hash: tr.entryHash,
    signature: tr.signature || null,
    receiverSignature: tr.receiverSignature || null,
    blockchainTxHash: tr.blockchainTxHash || null,
    transferredAt: tr.transferredAt,
    acceptedAt: tr.acceptedAt || null,
  };
}

function sanitizeEvidence(ev) {
  if (!ev) return null;
  const transfers = Array.isArray(ev.transfers) ? ev.transfers.map(sanitizeTransfer) : undefined;
  const pendingTransfer = transfers
    ? transfers.find((t) => t.status === "PENDING") || null
    : undefined;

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
    collectedBy: sanitizeActor(ev.collectedBy),
    currentCustodianId: ev.currentCustodianId || null,
    currentCustodian: sanitizeActor(ev.currentCustodian),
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
    ...(transfers ? { transfers, pendingTransfer } : {}),
  };
}

/**
 * Generate sequential per-case Evidence ID in E-001, E-002, ... format.
 */
async function generateNextEvidenceNumber(tx, caseId) {
  const existing = await tx.evidence.findMany({
    where: { caseId },
    select: { evidenceNumber: true, caseId: true },
  });

  let maxNum = 0;
  for (const row of existing) {
    if (row.caseId && row.caseId !== caseId) continue;
    const match = /^E-(\d+)$/i.exec(String(row.evidenceNumber || "").trim());
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }

  return `E-${String(maxNum + 1).padStart(3, "0")}`;
}

async function assertCaseAccessForEvidence(
  db,
  user,
  caseId,
  { isAuditorAllowed = false, evidence = null } = {}
) {
  if (user.role === "ADMIN") return true;
  if (isAuditorAllowed && user.role === "AUDITOR") return true;
  if (
    evidence &&
    (evidence.currentCustodianId === user.id || evidence.collectedById === user.id)
  ) {
    return true;
  }

  if (evidence && db.evidenceTransfer) {
    const pendingToUser = await db.evidenceTransfer.findFirst({
      where: { evidenceId: evidence.id, toUserId: user.id, status: "PENDING" },
      select: { id: true },
    });
    if (pendingToUser) return true;
  }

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
 * Register new evidence for a case (supports optional AES-256-GCM encrypted file).
 */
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
  const collectionDate = input.collectionDate ? new Date(input.collectionDate) : new Date();

  let fileStorage = null;
  let storagePath = null;

  if (file) {
    storagePath = `evidence/${input.caseId}/${evidenceId}/${crypto.randomUUID()}.enc`;
    fileStorage = await storage.put(file.buffer, { storagePath });
  }

  try {
    const created = await db.$transaction(async (tx) => {
      const evidenceNumber = input.evidenceNumber
        ? input.evidenceNumber.trim()
        : await generateNextEvidenceNumber(tx, input.caseId);

      const duplicate = await tx.evidence.findFirst({
        where: { caseId: input.caseId, evidenceNumber },
        select: { id: true },
      });
      if (duplicate) {
        const err = new Error(`Evidence ID "${evidenceNumber}" already exists for this case.`);
        err.statusCode = 409;
        throw err;
      }

      const title =
        (input.title && input.title.trim()) ||
        (file?.originalname ? `${input.type} — ${file.originalname}` : `${input.type} (${evidenceNumber})`);

      const sha256Hash = fileStorage
        ? fileStorage.sha256
        : sha256(
            canonicalJson({
              evidenceNumber,
              title,
              description: input.description,
              type: input.type,
              caseId: input.caseId,
              collectionDate: collectionDate.toISOString(),
            })
          );

      const ev = await tx.evidence.create({
        data: {
          id: evidenceId,
          evidenceNumber,
          title,
          description: input.description,
          type: input.type,
          status: input.status || "COLLECTED",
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

      if (tx.ledgerBlock) {
        const ledger = new PostgresLedger({ db });
        const block = await ledger.anchor(
          {
            entityType: "EVIDENCE",
            entityId: ev.id,
            action: "EVIDENCE_REGISTERED",
            dataHash: ev.sha256Hash,
            metadata: {
              caseId: ev.caseId,
              evidenceNumber: ev.evidenceNumber,
              type: ev.type,
              collectionLocation: ev.collectionLocation || null,
            },
            signer: user.id,
          },
          { tx }
        );
        ev.blockchainTxHash = block.blockHash;
        if (typeof tx.evidence.update === "function") {
          await tx.evidence.update({
            where: { id: ev.id },
            data: { blockchainTxHash: block.blockHash },
          });
        }
      }

      await AuditService.log(
        "EVIDENCE_UPLOADED",
        user,
        { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
        {
          evidenceNumber: ev.evidenceNumber,
          type: ev.type,
          sha256Hash: ev.sha256Hash,
          hasFile: Boolean(fileStorage),
          collectionLocation: ev.collectionLocation,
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

/**
 * Step 1 of two-person custody handoff:
 * Current custodian (or ADMIN) initiates and signs a PENDING EvidenceTransfer.
 * Custody does NOT move until the designated receiver accepts and co-signs.
 */
async function initiateEvidenceTransfer({
  db,
  evidence,
  user,
  toUser,
  input,
  ipAddress = null,
  userAgent = null,
}) {
  if (evidence.status === "DISPOSED") {
    const err = new Error("Disposed evidence cannot be transferred.");
    err.statusCode = 422;
    throw err;
  }

  const fromUserId = evidence.currentCustodianId || evidence.collectedById;
  if (user.role !== "ADMIN" && user.id !== fromUserId) {
    const err = new Error(
      "Only the current custodian or an administrator can initiate a custody transfer."
    );
    err.statusCode = 403;
    throw err;
  }

  if (toUser.id === fromUserId) {
    const err = new Error("Recipient custodian must differ from the current custodian.");
    err.statusCode = 422;
    throw err;
  }

  const initiatorRecord = await db.user.findUnique({
    where: { id: user.id },
    select: {
      ...SAFE_SIGNER_SELECT,
      isActive: true,
      encryptedPrivateKey: true,
    },
  });

  if (
    !initiatorRecord ||
    !isEcdsaP256KeyPair(initiatorRecord.publicKey, initiatorRecord.encryptedPrivateKey)
  ) {
    const err = new Error(
      "ECDSA P-256 signing keypair is not provisioned for the initiating user. Please log in again."
    );
    err.statusCode = 422;
    throw err;
  }

  const existingPending = await db.evidenceTransfer.findFirst({
    where: { evidenceId: evidence.id, status: "PENDING" },
    select: { id: true },
  });
  if (existingPending) {
    const err = new Error(
      "A custody transfer is already pending receiver acceptance for this evidence item."
    );
    err.statusCode = 409;
    throw err;
  }

  return db.$transaction(async (tx) => {
    const latestAccepted = await tx.evidenceTransfer.findFirst({
      where: { evidenceId: evidence.id, status: "ACCEPTED" },
      orderBy: { transferredAt: "desc" },
      select: { entryHash: true },
    });

    const prevHash = latestAccepted?.entryHash || GENESIS_HASH;
    const transferredAt = new Date();
    const entryHash = computeTransferEntryHash({
      evidenceId: evidence.id,
      fromUserId,
      toUserId: toUser.id,
      reason: input.reason,
      prevHash,
      transferredAt,
    });

    const signature = signHashWithPrivateKey(entryHash, initiatorRecord.encryptedPrivateKey);

    const transfer = await tx.evidenceTransfer.create({
      data: {
        evidenceId: evidence.id,
        fromUserId,
        toUserId: toUser.id,
        initiatedById: user.id,
        status: "PENDING",
        newStatus: input.newStatus || null,
        fromLocation: evidence.storageLocation || evidence.collectionLocation || null,
        toLocation: input.toLocation || evidence.storageLocation || null,
        reason: input.reason,
        conditionNotes: input.conditionNotes || null,
        prevHash,
        entryHash,
        signature,
        receiverSignature: null,
        transferredAt,
        acceptedAt: null,
      },
      include: {
        fromUser: { select: SAFE_ACTOR_SELECT },
        toUser: { select: SAFE_ACTOR_SELECT },
        initiatedBy: { select: SAFE_ACTOR_SELECT },
      },
    });

    if (tx.digitalSignature) {
      await tx.digitalSignature.create({
        data: {
          entityType: "EVIDENCE_TRANSFER",
          entityId: transfer.id,
          signerId: user.id,
          payloadHash: entryHash,
          signature,
          algorithm: KEY_ALGORITHM,
        },
      });
    }

    if (tx.ledgerBlock) {
      const ledger = new PostgresLedger({ db });
      await ledger.anchor(
        {
          entityType: "EVIDENCE_TRANSFER",
          entityId: transfer.id,
          action: "EVIDENCE_TRANSFER_INITIATED",
          dataHash: entryHash,
          metadata: {
            evidenceId: evidence.id,
            evidenceNumber: evidence.evidenceNumber,
            caseId: evidence.caseId,
            fromUserId,
            toUserId: toUser.id,
            toLocation: transfer.toLocation,
          },
          signer: user.id,
        },
        { tx }
      );
    }

    await AuditService.log(
      "EVIDENCE_TRANSFER_INITIATED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        transferId: transfer.id,
        evidenceNumber: evidence.evidenceNumber,
        fromUserId,
        toUserId: toUser.id,
        toLocation: transfer.toLocation,
        reason: transfer.reason,
        prevHash,
        entryHash,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    return {
      transfer: sanitizeTransfer(transfer),
      evidence: sanitizeEvidence(evidence),
    };
  });
}

/**
 * Step 2 of two-person custody handoff:
 * Designated receiving custodian accepts and co-signs the PENDING transfer.
 * Moves currentCustodianId, updates storageLocation/status, and completes chain link.
 */
async function acceptEvidenceTransfer({
  db,
  evidence,
  transferId = null,
  user,
  conditionNotes = null,
  ipAddress = null,
  userAgent = null,
}) {
  const transfer = transferId
    ? await db.evidenceTransfer.findUnique({ where: { id: transferId } })
    : await db.evidenceTransfer.findFirst({
        where: { evidenceId: evidence.id, status: "PENDING" },
        orderBy: { transferredAt: "desc" },
      });

  if (!transfer || transfer.evidenceId !== evidence.id) {
    const err = new Error("Pending custody transfer not found for this evidence item.");
    err.statusCode = 404;
    throw err;
  }

  if (transfer.status !== "PENDING") {
    const err = new Error(`Custody transfer is already ${transfer.status.toLowerCase()}.`);
    err.statusCode = 422;
    throw err;
  }

  if (transfer.toUserId !== user.id) {
    const err = new Error("Only the designated receiving custodian can accept this transfer.");
    err.statusCode = 403;
    throw err;
  }

  const receiverRecord = await db.user.findUnique({
    where: { id: user.id },
    select: {
      ...SAFE_SIGNER_SELECT,
      isActive: true,
      encryptedPrivateKey: true,
    },
  });

  if (
    !receiverRecord ||
    !isEcdsaP256KeyPair(receiverRecord.publicKey, receiverRecord.encryptedPrivateKey)
  ) {
    const err = new Error(
      "ECDSA P-256 signing keypair is not provisioned for the receiving user. Please log in again."
    );
    err.statusCode = 422;
    throw err;
  }

  return db.$transaction(async (tx) => {
    const latestAccepted = await tx.evidenceTransfer.findFirst({
      where: { evidenceId: evidence.id, status: "ACCEPTED" },
      orderBy: { transferredAt: "desc" },
      select: { entryHash: true },
    });
    const expectedPrev = latestAccepted?.entryHash || GENESIS_HASH;
    if ((transfer.prevHash || GENESIS_HASH) !== expectedPrev) {
      const err = new Error("Custody chain state changed while transfer was pending.");
      err.statusCode = 409;
      throw err;
    }

    const receiverSignature = signHashWithPrivateKey(
      transfer.entryHash,
      receiverRecord.encryptedPrivateKey
    );
    const acceptedAt = new Date();

    const updatedTransfer = await tx.evidenceTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "ACCEPTED",
        receiverSignature,
        acceptedAt,
        ...(conditionNotes && !transfer.conditionNotes ? { conditionNotes } : {}),
      },
      include: {
        fromUser: { select: SAFE_ACTOR_SELECT },
        toUser: { select: SAFE_ACTOR_SELECT },
        initiatedBy: { select: SAFE_ACTOR_SELECT },
      },
    });

    if (tx.digitalSignature) {
      await tx.digitalSignature.create({
        data: {
          entityType: "EVIDENCE_TRANSFER",
          entityId: updatedTransfer.id,
          signerId: user.id,
          payloadHash: updatedTransfer.entryHash,
          signature: receiverSignature,
          algorithm: KEY_ALGORITHM,
        },
      });
    }

    if (tx.ledgerBlock) {
      const ledger = new PostgresLedger({ db });
      const block = await ledger.anchor(
        {
          entityType: "EVIDENCE_TRANSFER",
          entityId: updatedTransfer.id,
          action: "EVIDENCE_TRANSFER_ACCEPTED",
          dataHash: updatedTransfer.entryHash,
          metadata: {
            evidenceId: evidence.id,
            evidenceNumber: evidence.evidenceNumber,
            caseId: evidence.caseId,
            fromUserId: updatedTransfer.fromUserId,
            toUserId: updatedTransfer.toUserId,
            acceptedAt: acceptedAt.toISOString(),
          },
          signer: user.id,
        },
        { tx }
      );
      updatedTransfer.blockchainTxHash = block.blockHash;
      await tx.evidenceTransfer.update({
        where: { id: updatedTransfer.id },
        data: { blockchainTxHash: block.blockHash },
      });
    }

    const updatedEvidence = await tx.evidence.update({
      where: { id: evidence.id },
      data: {
        currentCustodianId: updatedTransfer.toUserId,
        ...(updatedTransfer.toLocation ? { storageLocation: updatedTransfer.toLocation } : {}),
        ...(updatedTransfer.newStatus ? { status: updatedTransfer.newStatus } : {}),
      },
      include: {
        case: { select: { id: true, caseNumber: true, title: true } },
        collectedBy: { select: SAFE_ACTOR_SELECT },
        currentCustodian: { select: SAFE_ACTOR_SELECT },
      },
    });

    await AuditService.log(
      "EVIDENCE_TRANSFER_ACCEPTED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        transferId: updatedTransfer.id,
        evidenceNumber: evidence.evidenceNumber,
        fromUserId: updatedTransfer.fromUserId,
        toUserId: updatedTransfer.toUserId,
        toLocation: updatedTransfer.toLocation,
        entryHash: updatedTransfer.entryHash,
        prevHash: updatedTransfer.prevHash,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    return {
      transfer: sanitizeTransfer(updatedTransfer),
      evidence: sanitizeEvidence(updatedEvidence),
    };
  });
}

/**
 * Reject or cancel a PENDING custody transfer without deleting the record.
 */
async function rejectEvidenceTransfer({
  db,
  evidence,
  transferId = null,
  user,
  reason = null,
  ipAddress = null,
  userAgent = null,
}) {
  const transfer = transferId
    ? await db.evidenceTransfer.findUnique({ where: { id: transferId } })
    : await db.evidenceTransfer.findFirst({
        where: { evidenceId: evidence.id, status: "PENDING" },
        orderBy: { transferredAt: "desc" },
      });

  if (!transfer || transfer.evidenceId !== evidence.id) {
    const err = new Error("Pending custody transfer not found for this evidence item.");
    err.statusCode = 404;
    throw err;
  }

  if (transfer.status !== "PENDING") {
    const err = new Error(`Custody transfer is already ${transfer.status.toLowerCase()}.`);
    err.statusCode = 422;
    throw err;
  }

  const canReject =
    user.role === "ADMIN" ||
    user.id === transfer.toUserId ||
    user.id === transfer.fromUserId ||
    user.id === transfer.initiatedById;

  if (!canReject) {
    const err = new Error("Only the receiver, initiator, or an administrator can reject this transfer.");
    err.statusCode = 403;
    throw err;
  }

  const updatedTransfer = await db.$transaction(async (tx) => {
    const tr = await tx.evidenceTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "REJECTED",
        ...(reason ? { conditionNotes: `${transfer.conditionNotes ? transfer.conditionNotes + " | " : ""}Rejected: ${reason}` } : {}),
      },
      include: {
        fromUser: { select: SAFE_ACTOR_SELECT },
        toUser: { select: SAFE_ACTOR_SELECT },
        initiatedBy: { select: SAFE_ACTOR_SELECT },
      },
    });

    await AuditService.log(
      "EVIDENCE_TRANSFER_REJECTED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        transferId: tr.id,
        evidenceNumber: evidence.evidenceNumber,
        fromUserId: tr.fromUserId,
        toUserId: tr.toUserId,
        rejectionReason: reason || null,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    return tr;
  });

  return { transfer: sanitizeTransfer(updatedTransfer) };
}

/**
 * Verify hash-chain continuity, custodian handoff continuity (gap detection),
 * and ECDSA P-256 transfer signatures across an evidence item's custody history.
 */
function verifyCustodyAndChain(evidence, allTransfers = []) {
  const ordered = [...allTransfers].sort(
    (a, b) => new Date(a.transferredAt) - new Date(b.transferredAt)
  );
  const accepted = ordered.filter((t) => (t.status || "ACCEPTED") === "ACCEPTED");
  const pending = ordered.filter((t) => t.status === "PENDING");

  const anomalies = [];

  // 1. Cryptographic hash-chain check (prevHash links + entryHash recomputation)
  const hashCheck = verifyHashChain(accepted, computeTransferEntryHash, {
    prevField: "prevHash",
    hashField: "entryHash",
    genesisPrev: GENESIS_HASH,
  });

  if (!hashCheck.valid) {
    const brokenTransfer = accepted[hashCheck.brokenAtIndex];
    anomalies.push({
      type: hashCheck.reason?.includes("Previous hash")
        ? "HASH_LINK_BREAK"
        : "ENTRY_HASH_MISMATCH",
      index: hashCheck.brokenAtIndex,
      transferId: brokenTransfer?.id || null,
      reason: hashCheck.reason,
    });
  }

  // 2. Custodian continuity check (gap detection)
  let continuityValid = true;
  let gapAtIndex = null;

  for (let i = 0; i < accepted.length; i += 1) {
    const tr = accepted[i];
    const expectedFromUserId = i === 0 ? evidence.collectedById : accepted[i - 1].toUserId;

    if (tr.fromUserId !== expectedFromUserId) {
      continuityValid = false;
      if (gapAtIndex === null) gapAtIndex = i;
      anomalies.push({
        type: "CUSTODIAN_GAP",
        index: i,
        transferId: tr.id,
        expectedCustodianId: expectedFromUserId,
        actualCustodianId: tr.fromUserId,
        reason:
          i === 0
            ? "Custody gap at transfer #1: fromCustodian does not match collecting officer."
            : `Custody gap at transfer #${i + 1}: fromCustodian does not match previous transfer's toCustodian.`,
      });
    }
  }

  const expectedCurrentCustodianId =
    accepted.length > 0 ? accepted[accepted.length - 1].toUserId : evidence.collectedById;

  if (evidence.currentCustodianId !== expectedCurrentCustodianId) {
    continuityValid = false;
    if (gapAtIndex === null) gapAtIndex = accepted.length;
    anomalies.push({
      type: "CURRENT_CUSTODIAN_MISMATCH",
      index: accepted.length,
      transferId: accepted[accepted.length - 1]?.id || null,
      expectedCustodianId: expectedCurrentCustodianId,
      actualCustodianId: evidence.currentCustodianId,
      reason:
        "Evidence currentCustodianId does not match the latest accepted custody transfer recipient.",
    });
  }

  // 3. ECDSA P-256 signature verification for signed transfers
  let signaturesValid = true;
  for (let i = 0; i < accepted.length; i += 1) {
    const tr = accepted[i];
    if (tr.signature) {
      const initiatorPub = tr.initiatedBy?.publicKey || tr.fromUser?.publicKey;
      if (!verifySignatureWithPublicKey(tr.entryHash, tr.signature, initiatorPub)) {
        signaturesValid = false;
        anomalies.push({
          type: "INITIATOR_SIGNATURE_INVALID",
          index: i,
          transferId: tr.id,
          reason: `Initiator ECDSA P-256 signature invalid on transfer #${i + 1}.`,
        });
      }
    }
    if (tr.receiverSignature) {
      const receiverPub = tr.toUser?.publicKey;
      if (!verifySignatureWithPublicKey(tr.entryHash, tr.receiverSignature, receiverPub)) {
        signaturesValid = false;
        anomalies.push({
          type: "RECEIVER_SIGNATURE_INVALID",
          index: i,
          transferId: tr.id,
          reason: `Receiver ECDSA P-256 signature invalid on transfer #${i + 1}.`,
        });
      }
    }
  }

  const valid = hashCheck.valid && continuityValid && signaturesValid;
  let details = "Custody chain continuity, SHA-256 links, and ECDSA P-256 signatures verified intact.";
  if (!valid && anomalies.length > 0) {
    details = anomalies[0].reason;
  }

  return {
    valid,
    status: valid ? "VALID" : "INVALID",
    chainValid: hashCheck.valid,
    continuityValid,
    signaturesValid,
    brokenAtIndex: hashCheck.brokenAtIndex,
    gapAtIndex,
    transferCount: accepted.length,
    pendingCount: pending.length,
    anomalies,
    details,
  };
}

/**
 * Full evidence + custody verification (used by POST /api/evidence/:id/verify).
 */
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
    include: {
      fromUser: { select: SAFE_SIGNER_SELECT },
      toUser: { select: SAFE_SIGNER_SELECT },
      initiatedBy: { select: SAFE_SIGNER_SELECT },
    },
  });

  const custodyCheck = verifyCustodyAndChain(evidence, transfers);

  let fileIntegrityValid = true;
  let computedFileHash = null;
  let details = custodyCheck.details;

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
      } else if (custodyCheck.valid) {
        details =
          "Digital evidence AES-256-GCM file, custody continuity, and hash chain verified intact.";
      }
    } catch {
      fileIntegrityValid = false;
      details = "Digital evidence file failed decryption/authentication or is missing from storage.";
    }
  }

  if (!custodyCheck.valid) {
    details = custodyCheck.details;
  }

  const verified = custodyCheck.valid && fileIntegrityValid;
  const status = verified ? "MATCH" : "MISMATCH";

  await db.$transaction(async (tx) => {
    await AuditService.log(
      verified ? "EVIDENCE_VERIFIED" : "EVIDENCE_TAMPER_DETECTED",
      user,
      { type: "EVIDENCE", id: evidence.id, caseId: evidence.caseId },
      {
        evidenceNumber: evidence.evidenceNumber,
        status,
        custodyChainValid: custodyCheck.chainValid,
        continuityValid: custodyCheck.continuityValid,
        signaturesValid: custodyCheck.signaturesValid,
        fileIntegrityValid,
        transferCount: custodyCheck.transferCount,
        anomalies: custodyCheck.anomalies,
      },
      ipAddress,
      userAgent,
      { tx }
    );

    if (!verified) {
      await tx.alert.create({
        data: {
          type: !custodyCheck.chainValid
            ? "CHAIN_BREAK"
            : !custodyCheck.continuityValid
            ? "CUSTODY_ANOMALY"
            : "HASH_MISMATCH",
          severity: "CRITICAL",
          status: "OPEN",
          entityRefs: [
            { entityType: "EVIDENCE", entityId: evidence.id },
            { entityType: "CASE", entityId: evidence.caseId },
          ],
          message: `Integrity check failed (${status}) for evidence ${evidence.evidenceNumber}.`,
          details: {
            custodyChainValid: custodyCheck.chainValid,
            continuityValid: custodyCheck.continuityValid,
            signaturesValid: custodyCheck.signaturesValid,
            fileIntegrityValid,
            anomalies: custodyCheck.anomalies,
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
    custodyChainValid: custodyCheck.chainValid,
    continuityValid: custodyCheck.continuityValid,
    signaturesValid: custodyCheck.signaturesValid,
    brokenAtIndex: custodyCheck.brokenAtIndex,
    gapAtIndex: custodyCheck.gapAtIndex,
    anomalies: custodyCheck.anomalies,
    fileIntegrityValid,
    recordedHash: evidence.sha256Hash || null,
    computedHash: computedFileHash,
    transferCount: custodyCheck.transferCount,
    pendingCount: custodyCheck.pendingCount,
    details,
  };
}

module.exports = {
  SAFE_ACTOR_SELECT,
  SAFE_SIGNER_SELECT,
  sanitizeTransfer,
  sanitizeEvidence,
  generateNextEvidenceNumber,
  assertCaseAccessForEvidence,
  registerEvidence,
  initiateEvidenceTransfer,
  acceptEvidenceTransfer,
  rejectEvidenceTransfer,
  verifyCustodyAndChain,
  verifyEvidenceIntegrity,
};
