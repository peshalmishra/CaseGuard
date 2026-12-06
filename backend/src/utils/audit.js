/**
 * utils/audit.js — Append-only hash-chained AuditLog helper
 */

const { GENESIS_HASH, computeAuditEntryHash } = require("./hash");

/**
 * Append a hash-chained AuditLog row inside an existing Prisma transaction
 * (or start one if a root PrismaClient is passed).
 *
 * @param {import("@prisma/client").PrismaClient} db
 * @param {object} entry
 * @returns {Promise<object>}
 */
async function recordAuditLog(db, entry) {
  const write = async (tx) => {
    const latest = await tx.auditLog.findFirst({
      orderBy: { sequence: "desc" },
      select: { entryHash: true },
    });

    const prevHash = latest?.entryHash || GENESIS_HASH;
    const createdAt = entry.createdAt ? new Date(entry.createdAt) : new Date();

    const entryHash = computeAuditEntryHash({
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      userId: entry.userId || null,
      caseId: entry.caseId || null,
      metadata: entry.metadata || null,
      prevHash,
      createdAt,
    });

    return tx.auditLog.create({
      data: {
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        userId: entry.userId || null,
        caseId: entry.caseId || null,
        metadata: entry.metadata || undefined,
        ipAddress: entry.ipAddress || null,
        userAgent: entry.userAgent || null,
        prevHash,
        entryHash,
        createdAt,
      },
    });
  };

  if (typeof db.$transaction === "function") {
    return db.$transaction(write);
  }
  return write(db);
}

module.exports = { recordAuditLog };
