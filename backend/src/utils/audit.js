/**
 * utils/audit.js — Compatibility wrapper delegating to AuditService
 */

const { AuditService } = require("../services/auditService");

/**
 * Append a hash-chained AuditLog row inside an existing Prisma transaction
 * (or start one if a root PrismaClient is passed).
 *
 * @param {import("@prisma/client").PrismaClient} db
 * @param {object} entry
 * @returns {Promise<object>}
 */
async function recordAuditLog(db, entry) {
  const isRootClient = typeof db?.$transaction === "function";
  const options = isRootClient
    ? { db, createdAt: entry.createdAt }
    : { tx: db, createdAt: entry.createdAt };

  return AuditService.log(
    entry.action,
    entry.userId ? { id: entry.userId } : null,
    {
      type: entry.entityType,
      id: entry.entityId,
      caseId: entry.caseId || null,
    },
    entry.metadata || null,
    entry.ipAddress || null,
    entry.userAgent || null,
    options
  );
}

module.exports = { recordAuditLog };
