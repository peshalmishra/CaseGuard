/**
 * services/ledger/PostgresLedger.js — Append-Only PostgreSQL Ledger Implementation
 *
 * Implements LedgerService using the append-only `ledger_blocks` table inside
 * serialized transactions (pg_advisory_xact_lock + in-process mutex fallback).
 */

const defaultPrisma = require("../../config/database");
const {
  GENESIS_HASH,
  sha256,
  canonicalJson,
  computeBlockHash,
} = require("../../utils/hash");
const { LedgerService } = require("./LedgerService");

const LEDGER_ADVISORY_LOCK_KEY = 8421002;

let ledgerMutex = Promise.resolve();
function withLedgerMutex(fn) {
  const run = ledgerMutex.then(fn, fn);
  ledgerMutex = run.catch(() => {});
  return run;
}

function computeMetadataHash(metadata) {
  return sha256(canonicalJson(metadata ?? {}));
}

function sanitizeBlock(block) {
  if (!block) return null;
  return {
    id: block.id,
    index: block.blockIndex,
    blockIndex: block.blockIndex,
    timestamp: block.anchoredAt,
    anchoredAt: block.anchoredAt,
    entityType: block.entityType,
    entityId: block.entityId,
    action: block.action,
    dataHash: block.payloadHash,
    payloadHash: block.payloadHash,
    metadataHash: block.metadataHash || null,
    previousBlockHash: block.previousHash,
    previousHash: block.previousHash,
    blockHash: block.blockHash,
    signer: block.signer || null,
    metadata: block.metadata ?? null,
  };
}

function verifySingleBlockRecord(block, expectedPreviousHash = null) {
  if (!block) {
    return {
      valid: false,
      block: null,
      reason: "Ledger block not found.",
      expectedHash: null,
      actualHash: null,
    };
  }

  if (expectedPreviousHash !== null && block.previousHash !== expectedPreviousHash) {
    return {
      valid: false,
      block: sanitizeBlock(block),
      reason: `Previous block hash mismatch at block #${block.blockIndex}.`,
      expectedHash: expectedPreviousHash,
      actualHash: block.previousHash,
    };
  }

  if (block.metadataHash) {
    const recomputedMetaHash = computeMetadataHash(block.metadata);
    if (block.metadataHash !== recomputedMetaHash) {
      return {
        valid: false,
        block: sanitizeBlock(block),
        reason: `Metadata hash mismatch at block #${block.blockIndex}.`,
        expectedHash: recomputedMetaHash,
        actualHash: block.metadataHash,
      };
    }
  }

  const expectedBlockHash = computeBlockHash({
    blockIndex: block.blockIndex,
    entityType: block.entityType,
    entityId: block.entityId,
    action: block.action,
    payloadHash: block.payloadHash,
    metadataHash: block.metadataHash ?? undefined,
    previousHash: block.previousHash,
    anchoredAt: block.anchoredAt,
    signer: block.signer ?? undefined,
  });

  if (block.blockHash !== expectedBlockHash) {
    return {
      valid: false,
      block: sanitizeBlock(block),
      reason: `Block hash mismatch at block #${block.blockIndex} (ledger record altered).`,
      expectedHash: expectedBlockHash,
      actualHash: block.blockHash,
    };
  }

  return {
    valid: true,
    block: sanitizeBlock(block),
    reason: null,
    expectedHash: expectedBlockHash,
    actualHash: block.blockHash,
  };
}

class PostgresLedger extends LedgerService {
  constructor({ db = defaultPrisma } = {}) {
    super();
    this.db = db;
  }

  /**
   * Append a new LedgerBlock inside a serialized transaction.
   * Accepts `{ entityType, entityId, action, dataHash|payloadHash, metadata, signer, anchoredAt }`.
   */
  async anchor(payload, options = {}) {
    const db = options.db || this.db;
    const entityType = payload.entityType;
    const entityId = payload.entityId;
    const action = payload.action;
    const dataHash = payload.dataHash || payload.payloadHash;
    const metadata = payload.metadata ?? null;
    const signer = payload.signer || payload.signerId || "SYSTEM";

    if (!entityType || !entityId || !action || !dataHash) {
      throw new Error("Ledger anchor requires entityType, entityId, action, and dataHash/payloadHash.");
    }

    const appendInTx = async (tx) => {
      if (typeof tx.$executeRawUnsafe === "function") {
        await tx.$executeRawUnsafe(
          `SELECT pg_advisory_xact_lock(${LEDGER_ADVISORY_LOCK_KEY})`
        );
      }

      const latest = await tx.ledgerBlock.findFirst({
        orderBy: { blockIndex: "desc" },
        select: { blockIndex: true, blockHash: true },
      });

      const blockIndex = (latest?.blockIndex || 0) + 1;
      const previousHash = latest?.blockHash || GENESIS_HASH;
      const anchoredAt = payload.anchoredAt ? new Date(payload.anchoredAt) : new Date();
      const metadataHash = payload.metadataHash || computeMetadataHash(metadata);

      const blockHash = computeBlockHash({
        blockIndex,
        entityType,
        entityId,
        action,
        payloadHash: dataHash,
        metadataHash,
        previousHash,
        anchoredAt,
        signer,
      });

      const created = await tx.ledgerBlock.create({
        data: {
          blockIndex,
          entityType,
          entityId,
          action,
          payloadHash: dataHash,
          metadataHash,
          previousHash,
          blockHash,
          signer,
          metadata: metadata ?? undefined,
          anchoredAt,
        },
      });

      return sanitizeBlock(created);
    };

    if (options.tx) {
      if (typeof options.tx.$executeRawUnsafe === "function") {
        return appendInTx(options.tx);
      }
      return withLedgerMutex(() => appendInTx(options.tx));
    }

    if (typeof db.$transaction === "function") {
      const runTx = () => db.$transaction(appendInTx);
      return typeof db.$executeRawUnsafe === "function" ? runTx() : withLedgerMutex(runTx);
    }

    return withLedgerMutex(() => appendInTx(db));
  }

  /**
   * Verify a single LedgerBlock by id (UUID) or blockHash.
   */
  async verify(blockId) {
    let block = await this.db.ledgerBlock.findUnique({ where: { id: blockId } });
    if (!block) {
      block = await this.db.ledgerBlock.findUnique({ where: { blockHash: blockId } });
    }
    if (!block) {
      return {
        valid: false,
        block: null,
        reason: "Ledger block not found.",
        expectedHash: null,
        actualHash: null,
      };
    }

    let expectedPreviousHash = GENESIS_HASH;
    if (block.blockIndex > 1) {
      const prevBlock = await this.db.ledgerBlock.findUnique({
        where: { blockIndex: block.blockIndex - 1 },
        select: { blockHash: true },
      });
      if (!prevBlock) {
        return {
          valid: false,
          block: sanitizeBlock(block),
          reason: `Missing preceding block #${block.blockIndex - 1} in ledger chain.`,
          expectedHash: null,
          actualHash: block.previousHash,
        };
      }
      expectedPreviousHash = prevBlock.blockHash;
    }

    return verifySingleBlockRecord(block, expectedPreviousHash);
  }

  /**
   * Verify every block in `ledger_blocks` from genesis (#1) to latest.
   */
  async verifyChain() {
    const blocks = await this.db.ledgerBlock.findMany({
      orderBy: { blockIndex: "asc" },
    });

    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const expectedPrev = i === 0 ? GENESIS_HASH : blocks[i - 1].blockHash;
      const expectedIndex = i + 1;

      if (block.blockIndex !== expectedIndex) {
        return {
          valid: false,
          totalBlocks: blocks.length,
          verifiedCount: i,
          brokenAtIndex: i,
          brokenBlockId: block.id,
          brokenBlockIndex: block.blockIndex,
          reason: `Block index gap: expected #${expectedIndex}, found #${block.blockIndex}.`,
          expectedHash: expectedPrev,
          actualHash: block.previousHash,
        };
      }

      const check = verifySingleBlockRecord(block, expectedPrev);
      if (!check.valid) {
        return {
          valid: false,
          totalBlocks: blocks.length,
          verifiedCount: i,
          brokenAtIndex: i,
          brokenBlockId: block.id,
          brokenBlockIndex: block.blockIndex,
          reason: check.reason,
          expectedHash: check.expectedHash,
          actualHash: check.actualHash,
        };
      }
    }

    return {
      valid: true,
      totalBlocks: blocks.length,
      verifiedCount: blocks.length,
      brokenAtIndex: null,
      brokenBlockId: null,
      brokenBlockIndex: null,
      reason: null,
      expectedHash: null,
      actualHash: null,
    };
  }

  /**
   * Return all LedgerBlocks anchored for a given entityType + entityId.
   */
  async getByEntity(entityType, entityId) {
    const blocks = await this.db.ledgerBlock.findMany({
      where: { entityType, entityId },
      orderBy: { blockIndex: "asc" },
    });
    return blocks.map(sanitizeBlock);
  }

  /**
   * Paginated block listing for Ledger Explorer.
   */
  async listBlocks({
    page = 1,
    limit = 20,
    entityType = null,
    entityId = null,
    action = null,
    q = null,
  } = {}) {
    const filters = [];
    if (entityType) filters.push({ entityType });
    if (entityId) filters.push({ entityId });
    if (action) filters.push({ action: { contains: action, mode: "insensitive" } });
    if (q) {
      filters.push({
        OR: [
          { entityId: { contains: q, mode: "insensitive" } },
          { action: { contains: q, mode: "insensitive" } },
          { blockHash: { contains: q, mode: "insensitive" } },
          { payloadHash: { contains: q, mode: "insensitive" } },
          { signer: { contains: q, mode: "insensitive" } },
        ],
      });
    }

    const where = filters.length > 0 ? { AND: filters } : {};
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.db.ledgerBlock.findMany({
        where,
        orderBy: { blockIndex: "desc" },
        skip,
        take: limit,
      }),
      this.db.ledgerBlock.count({ where }),
    ]);

    return {
      items: items.map(sanitizeBlock),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }
}

module.exports = {
  PostgresLedger,
  LEDGER_ADVISORY_LOCK_KEY,
  computeMetadataHash,
  sanitizeBlock,
  verifySingleBlockRecord,
};
