/**
 * routes/audit.js — Tamper-Evident Audit Log Routes (Auditor / Admin Only)
 *
 * Endpoints:
 *   GET /api/audit              — Filtered, paginated audit log entries
 *   GET /api/audit/verify-chain — Walk entire hash chain and report first broken link
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const { authenticate, requireRole } = require("../middleware/auth");
const { AuditService } = require("../services/auditService");

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  badgeNumber: true,
};

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  action: z.string().trim().min(1).optional(),
  entityType: z.string().trim().min(1).optional(),
  entityId: z.string().trim().min(1).optional(),
  userId: z.string().uuid("Invalid userId UUID.").optional(),
  caseId: z.string().uuid("Invalid caseId UUID.").optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  q: z.string().trim().optional(),
});

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function createAuditRouter({ db = prisma, authMiddleware = authenticate } = {}) {
  const router = express.Router();

  router.use(authMiddleware);
  router.use(requireRole("AUDITOR", "ADMIN"));

  // ── GET /api/audit ──────────────────────────────────────────────────────────
  router.get("/", async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const { page, limit, action, entityType, entityId, userId, caseId, from, to, q } =
        parsed.data;

      const filters = [];
      if (action) filters.push({ action: { contains: action, mode: "insensitive" } });
      if (entityType) filters.push({ entityType: { equals: entityType, mode: "insensitive" } });
      if (entityId) filters.push({ entityId });
      if (userId) filters.push({ userId });
      if (caseId) filters.push({ caseId });

      if (from) {
        const fromDate = new Date(from);
        if (Number.isNaN(fromDate.getTime())) {
          return res.fail("Invalid 'from' date parameter.", 400);
        }
        filters.push({ createdAt: { gte: fromDate } });
      }
      if (to) {
        const toDate = new Date(to);
        if (Number.isNaN(toDate.getTime())) {
          return res.fail("Invalid 'to' date parameter.", 400);
        }
        filters.push({ createdAt: { lte: toDate } });
      }

      if (q) {
        filters.push({
          OR: [
            { action: { contains: q, mode: "insensitive" } },
            { entityType: { contains: q, mode: "insensitive" } },
            { entityId: { contains: q, mode: "insensitive" } },
            { ipAddress: { contains: q, mode: "insensitive" } },
          ],
        });
      }

      const where = filters.length > 0 ? { AND: filters } : {};
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        db.auditLog.findMany({
          where,
          orderBy: { sequence: "desc" },
          skip,
          take: limit,
          include: {
            user: { select: SAFE_ACTOR_SELECT },
            case: { select: { id: true, caseNumber: true, title: true } },
          },
        }),
        db.auditLog.count({ where }),
      ]);

      return res.success({
        items,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/audit/verify-chain ─────────────────────────────────────────────
  router.get("/verify-chain", async (req, res, next) => {
    try {
      const result = await AuditService.verifyChain(db);
      return res.success(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createAuditRouter();
router.createAuditRouter = createAuditRouter;

module.exports = router;
