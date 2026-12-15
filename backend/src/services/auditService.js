/**
 * services/auditService.js — Tamper-Evident Hash-Chained Audit Log Service
 *
 * Writes append-only audit entries inside a transaction with advisory locking
 * (pg_advisory_xact_lock in PostgreSQL + in-process mutex fallback) so concurrent
 * writers can never chain to the same prevHash.
 */

const { GENESIS_HASH, computeAuditEntryHash } = require("../utils/hash");
const defaultPrisma = require("../config/database");
const { PostgresLedger } = require("./ledger/PostgresLedger");

const AUDIT_ADVISORY_LOCK_KEY = 8421001;
const DEFAULT_AUDIT_CHECKPOINT_INTERVAL = 5;

const SENSITIVE_KEY_PATTERN =
  /^(password|passwordhash|mfasecret|encryptedprivatekey|privatekey|secret|token|accesstoken|refreshtoken|authorization)$/i;

// In-process async queue to serialize writes when using non-Postgres mock DBs in tests
let inProcessLockChain = Promise.resolve();

function withInProcessMutex(fn) {
  const run = inProcessLockChain.then(fn, fn);
  inProcessLockChain = run.catch(() => {});
  return run;
}

/**
 * Recursively redact any sensitive keys from audit metadata before persisting.
 * @param {*} value
 * @returns {*}
 */
function sanitizeAuditMetadata(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(sanitizeAuditMetadata);
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        continue;
      }
      out[k] = sanitizeAuditMetadata(v);
    }
    return out;
  }
  return value;
}

class AuditService {
  /**
   * Append a hash-chained audit entry inside a transaction.
   *
   * @param {string} action
   * @param {object|string|null} user - User object ({ id }) or userId string or null
   * @param {{ type?: string, entityType?: string, id?: string, entityId?: string, caseId?: string|null }|null} entity
   * @param {object|null} [metadata=null]
   * @param {string|null} [ip=null]
   * @param {string|null} [userAgent=null]
   * @param {object} [options]
   * @param {object} [options.tx] - Existing Prisma transaction client
   * @param {object} [options.db] - PrismaClient instance (defaults to singleton)
   * @param {Date|string} [options.createdAt]
   * @returns {Promise<object>}
   */
  static async log(
    action,
    user = null,
    entity = null,
    metadata = null,
    ip = null,
    userAgent = null,
    options = {}
  ) {
    const db = options.db || defaultPrisma;
    const userId = typeof user === "string" ? user : user?.id || null;
    const entityType = entity?.entityType || entity?.type || "SYSTEM";
    const entityId = entity?.entityId || entity?.id || userId || "SYSTEM";
    const caseId = entity?.caseId || (entityType === "CASE" ? entityId : null);
    const cleanMetadata = metadata ? sanitizeAuditMetadata(metadata) : null;

    const appendInsideTx = async (tx) => {
      if (typeof tx.$executeRawUnsafe === "function") {
        await tx.$executeRawUnsafe(
          `SELECT pg_advisory_xact_lock(${AUDIT_ADVISORY_LOCK_KEY})`
        );
      }

      const latest = await tx.auditLog.findFirst({
        orderBy: { sequence: "desc" },
        select: { entryHash: true },
      });

      const prevHash = latest?.entryHash || GENESIS_HASH;
      const createdAt = options.createdAt ? new Date(options.createdAt) : new Date();

      const entryHash = computeAuditEntryHash({
        action,
        entityType,
        entityId,
        userId,
        caseId,
        metadata: cleanMetadata,
        prevHash,
        createdAt,
      });

      const created = await tx.auditLog.create({
        data: {
          action,
          entityType,
          entityId,
          userId,
          caseId,
          metadata: cleanMetadata || undefined,
          ipAddress: ip || null,
          userAgent: userAgent || null,
          prevHash,
          entryHash,
          createdAt,
        },
      });

      const interval =
        options.checkpointInterval ??
        (parseInt(process.env.AUDIT_CHECKPOINT_INTERVAL || "", 10) ||
          DEFAULT_AUDIT_CHECKPOINT_INTERVAL);

      if (
        tx.ledgerBlock &&
        interval > 0 &&
        created.sequence &&
        created.sequence % interval === 0
      ) {
        const ledger = options.ledger || new PostgresLedger({ db });
        await ledger.anchor(
          {
            entityType: "AUDIT_LOG",
            entityId: created.id,
            action: "AUDIT_CHAIN_CHECKPOINT",
            dataHash: created.entryHash,
            metadata: {
              sequence: created.sequence,
              auditAction: created.action,
              auditedEntityType: created.entityType,
              auditedEntityId: created.entityId,
              caseId: created.caseId || null,
            },
            signer: userId || "SYSTEM",
          },
          { tx }
        );
      }

      return created;
    };

    if (options.tx) {
      if (typeof options.tx.$executeRawUnsafe === "function") {
        return appendInsideTx(options.tx);
      }
      return withInProcessMutex(() => appendInsideTx(options.tx));
    }

    if (typeof db.$transaction === "function") {
      // If db has $executeRawUnsafe (real Postgres), pg_advisory_xact_lock serializes across connections.
      // For mock DBs without $executeRawUnsafe, in-process mutex prevents parallel forks in tests.
      const runTx = () => db.$transaction(appendInsideTx);
      return typeof db.$executeRawUnsafe === "function"
        ? runTx()
        : withInProcessMutex(runTx);
    }

    return withInProcessMutex(() => appendInsideTx(db));
  }

  /**
   * Walk the entire AuditLog table ordered by sequence and verify every link & hash.
   *
   * @param {object} [db=defaultPrisma]
   * @returns {Promise<{
   *   valid: boolean,
   *   totalEntries: number,
   *   verifiedCount: number,
   *   brokenAtIndex: number|null,
   *   brokenEntryId: string|null,
   *   brokenSequence: number|null,
   *   reason: string|null,
   *   expectedHash: string|null,
   *   actualHash: string|null
   * }>}
   */
  static async verifyChain(db = defaultPrisma) {
    const entries = await db.auditLog.findMany({
      orderBy: { sequence: "asc" },
    });

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const expectedPrev = i === 0 ? GENESIS_HASH : entries[i - 1].entryHash;
      const actualPrev = entry.prevHash || null;

      if (actualPrev !== expectedPrev) {
        return {
          valid: false,
          totalEntries: entries.length,
          verifiedCount: i,
          brokenAtIndex: i,
          brokenEntryId: entry.id,
          brokenSequence: entry.sequence ?? i + 1,
          reason: `Previous hash mismatch at sequence ${entry.sequence ?? i + 1}`,
          expectedHash: expectedPrev,
          actualHash: actualPrev,
        };
      }

      const expectedHash = computeAuditEntryHash({
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        userId: entry.userId || null,
        caseId: entry.caseId || null,
        metadata: entry.metadata ?? null,
        prevHash: entry.prevHash,
        createdAt: entry.createdAt,
      });

      if (entry.entryHash !== expectedHash) {
        return {
          valid: false,
          totalEntries: entries.length,
          verifiedCount: i,
          brokenAtIndex: i,
          brokenEntryId: entry.id,
          brokenSequence: entry.sequence ?? i + 1,
          reason: `Entry hash mismatch at sequence ${entry.sequence ?? i + 1} (record contents altered)`,
          expectedHash,
          actualHash: entry.entryHash,
        };
      }
    }

    return {
      valid: true,
      totalEntries: entries.length,
      verifiedCount: entries.length,
      brokenAtIndex: null,
      brokenEntryId: null,
      brokenSequence: null,
      reason: null,
      expectedHash: null,
      actualHash: null,
    };
  }

  /**
   * Explicitly anchor an audit-chain checkpoint to the ledger on demand.
   */
  static async anchorCheckpoint({
    db = defaultPrisma,
    ledger = null,
    signer = "SYSTEM",
  } = {}) {
    const latest = await db.auditLog.findFirst({
      orderBy: { sequence: "desc" },
    });
    if (!latest) {
      throw new Error("Cannot anchor audit checkpoint: no audit entries exist.");
    }
    const targetLedger = ledger || new PostgresLedger({ db });
    return targetLedger.anchor({
      entityType: "AUDIT_LOG",
      entityId: latest.id,
      action: "AUDIT_CHAIN_CHECKPOINT",
      dataHash: latest.entryHash,
      metadata: {
        sequence: latest.sequence,
        auditAction: latest.action,
        auditedEntityType: latest.entityType,
        auditedEntityId: latest.entityId,
        caseId: latest.caseId || null,
      },
      signer,
    });
  }
}

module.exports = {
  AuditService,
  sanitizeAuditMetadata,
  AUDIT_ADVISORY_LOCK_KEY,
  DEFAULT_AUDIT_CHECKPOINT_INTERVAL,
};
