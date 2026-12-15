/**
 * utils/hash.js — Deterministic SHA-256 & Hash-Chain Utilities
 *
 * Used for document integrity, ledger blocks, custody transfers,
 * and append-only audit log chaining.
 */

const crypto = require("crypto");

const GENESIS_HASH = "0".repeat(64);

/**
 * Compute lowercase hex SHA-256 digest of a Buffer or UTF-8 string.
 * @param {Buffer|string} input
 * @returns {string}
 */
function sha256(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * Recursively normalize a value so JSON serialization is deterministic
 * regardless of object key insertion order.
 * @param {*} value
 * @returns {*}
 */
function sortValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = sortValue(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Produce canonical JSON string with sorted keys.
 * @param {*} value
 * @returns {string}
 */
function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

/**
 * Compute hash for a LedgerBlock record.
 * @param {object} block
 * @returns {string}
 */
function computeBlockHash({
  blockIndex,
  entityType,
  entityId,
  action,
  payloadHash,
  metadataHash = undefined,
  previousHash,
  anchoredAt,
  signer = undefined,
}) {
  const canonicalPayload = {
    blockIndex,
    entityType,
    entityId,
    action,
    payloadHash,
    previousHash: previousHash || GENESIS_HASH,
    anchoredAt: anchoredAt instanceof Date ? anchoredAt.toISOString() : anchoredAt,
  };
  if (metadataHash !== undefined && metadataHash !== null) {
    canonicalPayload.metadataHash = metadataHash;
  }
  if (signer !== undefined && signer !== null) {
    canonicalPayload.signer = signer;
  }
  return sha256(canonicalJson(canonicalPayload));
}

/**
 * Compute hash for an AuditLog entry.
 * @param {object} entry
 * @returns {string}
 */
function computeAuditEntryHash({
  action,
  entityType,
  entityId,
  userId = null,
  caseId = null,
  metadata = null,
  prevHash = null,
  createdAt,
}) {
  return sha256(
    canonicalJson({
      action,
      entityType,
      entityId,
      userId,
      caseId,
      metadata,
      prevHash: prevHash || GENESIS_HASH,
      createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
    })
  );
}

/**
 * Compute hash for an EvidenceTransfer custody record.
 * @param {object} transfer
 * @returns {string}
 */
function computeTransferEntryHash({
  evidenceId,
  fromUserId,
  toUserId,
  reason,
  prevHash = null,
  transferredAt,
}) {
  return sha256(
    canonicalJson({
      evidenceId,
      fromUserId,
      toUserId,
      reason,
      prevHash: prevHash || GENESIS_HASH,
      transferredAt: transferredAt instanceof Date ? transferredAt.toISOString() : transferredAt,
    })
  );
}

/**
 * Verify an ordered array of hash-chained records.
 *
 * @template T
 * @param {T[]} records - Ordered records (oldest to newest)
 * @param {(record: T) => string} computeHashFn - Recomputes expected hash for a record
 * @param {object} [options]
 * @param {string} [options.prevField="previousHash"]
 * @param {string} [options.hashField="blockHash"]
 * @param {string|null} [options.genesisPrev=GENESIS_HASH]
 * @returns {{ valid: boolean, brokenAtIndex: number|null, reason: string|null }}
 */
function verifyHashChain(records, computeHashFn, options = {}) {
  const {
    prevField = "previousHash",
    hashField = "blockHash",
    genesisPrev = GENESIS_HASH,
  } = options;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const expectedPrev = i === 0 ? genesisPrev : records[i - 1][hashField];
    const actualPrev = rec[prevField] ?? null;

    if (actualPrev !== expectedPrev) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `Previous hash mismatch at index ${i}`,
      };
    }

    const expectedHash = computeHashFn(rec);
    if (rec[hashField] !== expectedHash) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `Entry hash mismatch at index ${i}`,
      };
    }
  }

  return { valid: true, brokenAtIndex: null, reason: null };
}

module.exports = {
  GENESIS_HASH,
  sha256,
  canonicalJson,
  computeBlockHash,
  computeAuditEntryHash,
  computeTransferEntryHash,
  verifyHashChain,
};
