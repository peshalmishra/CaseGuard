/**
 * routes/dashboard.js — Live Dashboard Metrics & Activity Feed
 *
 * Endpoint:
 *   GET /api/dashboard/stats — Real counts (activeCases, documents, evidence, auditEvents24h) + recent activity
 */

const express = require("express");
const prisma = require("../config/database");
const { authenticate } = require("../middleware/auth");

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  role: true,
  badgeNumber: true,
};

function createDashboardRouter({ db = prisma, authMiddleware = authenticate } = {}) {
  const router = express.Router();
  router.use(authMiddleware);

  router.get("/stats", async (req, res, next) => {
    try {
      const isGlobalRole = req.user.role === "ADMIN" || req.user.role === "AUDITOR";
      const caseScope = isGlobalRole
        ? {}
        : {
            OR: [
              { createdById: req.user.id },
              { assignments: { some: { userId: req.user.id, removedAt: null } } },
            ],
          };

      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const accessibleCases = await db.case.findMany({
        where: caseScope,
        select: { id: true, status: true },
      });
      const caseIds = accessibleCases.map((c) => c.id);

      const activeCases = accessibleCases.filter(
        (c) => c.status !== "CLOSED" && c.status !== "ARCHIVED"
      ).length;

      const docWhere = isGlobalRole ? {} : { caseId: { in: caseIds } };
      const evidenceWhere = isGlobalRole ? {} : { caseId: { in: caseIds } };
      const auditScopeWhere = isGlobalRole
        ? {}
        : { OR: [{ caseId: { in: caseIds } }, { userId: req.user.id }] };

      const [documents, evidence, auditEvents24h, recentAuditLogs, openAlerts] = await Promise.all([
        db.document.count({ where: docWhere }),
        db.evidence.count({ where: evidenceWhere }),
        db.auditLog.count({
          where: {
            ...auditScopeWhere,
            createdAt: { gte: since24h },
          },
        }),
        db.auditLog.findMany({
          where: auditScopeWhere,
          orderBy: { createdAt: "desc" },
          take: 8,
          include: {
            user: { select: SAFE_ACTOR_SELECT },
            case: { select: { id: true, caseNumber: true, title: true } },
          },
        }),
        db.alert.count({ where: { status: "OPEN" } }),
      ]);

      const casesByStatus = accessibleCases.reduce((acc, c) => {
        acc[c.status] = (acc[c.status] || 0) + 1;
        return acc;
      }, {});

      return res.success({
        counts: {
          activeCases,
          totalCases: accessibleCases.length,
          documents,
          evidence,
          auditEvents24h,
          openAlerts,
        },
        casesByStatus,
        recentActivity: recentAuditLogs.map((log) => ({
          id: log.id,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          caseNumber: log.case?.caseNumber || null,
          caseTitle: log.case?.title || null,
          actor: log.user || null,
          createdAt: log.createdAt,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createDashboardRouter();
router.createDashboardRouter = createDashboardRouter;

module.exports = router;
