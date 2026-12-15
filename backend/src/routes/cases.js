/**
 * routes/cases.js — Case Management Routes
 *
 * Endpoints:
 *   GET    /api/cases                          — List accessible cases (filtered, paginated)
 *   GET    /api/cases/assignable-users         — List active users eligible for case assignment
 *   POST   /api/cases                          — Create a new case + initial lead assignment
 *   GET    /api/cases/:id                      — Get full case detail (documents, evidence, participants)
 *   PUT    /api/cases/:id                      — Update case metadata (and optional valid status transition)
 *   PATCH  /api/cases/:id/status               — Transition case status through lifecycle rules
 *   DELETE /api/cases/:id                      — Archive case (ADMIN / INVESTIGATING_OFFICER)
 *   GET    /api/cases/:id/participants         — List active participants on a case
 *   POST   /api/cases/:id/assignments          — Assign an officer/user to a case
 *   DELETE /api/cases/:id/assignments/:userId  — Unassign a participant from a case
 *   GET    /api/cases/:id/timeline             — Derived chronological case activity timeline
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const {
  authenticate,
  requireRole,
  requirePermission,
  createRequireCaseAccess,
} = require("../middleware/auth");
const { recordAuditLog } = require("../utils/audit");
const { sha256, canonicalJson } = require("../utils/hash");
const { PostgresLedger } = require("../services/ledger/PostgresLedger");
const { createUploadMiddleware } = require("../middleware/upload");
const { LocalEncryptedStorage } = require("../services/storage/LocalEncryptedStorage");
const {
  SAFE_SIGNER_SELECT,
  createDocumentWithV1,
  sanitizeDocument,
} = require("../services/documentService");
const {
  registerEvidence,
  sanitizeEvidence,
} = require("../services/evidenceService");

const CASE_STATUSES = [
  "OPEN",
  "UNDER_INVESTIGATION",
  "EVIDENCE_REVIEW",
  "PROSECUTION_READY",
  "IN_COURT",
  "CLOSED",
  "ARCHIVED",
];

const CASE_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

const ALLOWED_STATUS_TRANSITIONS = {
  OPEN: ["UNDER_INVESTIGATION", "EVIDENCE_REVIEW", "CLOSED", "ARCHIVED"],
  UNDER_INVESTIGATION: ["EVIDENCE_REVIEW", "PROSECUTION_READY", "CLOSED", "ARCHIVED"],
  EVIDENCE_REVIEW: ["UNDER_INVESTIGATION", "PROSECUTION_READY", "IN_COURT", "CLOSED", "ARCHIVED"],
  PROSECUTION_READY: ["EVIDENCE_REVIEW", "IN_COURT", "CLOSED", "ARCHIVED"],
  IN_COURT: ["PROSECUTION_READY", "CLOSED", "ARCHIVED"],
  CLOSED: ["UNDER_INVESTIGATION", "ARCHIVED"],
  ARCHIVED: [],
};

const CASE_STATUS_LABELS = {
  OPEN: "Registered",
  UNDER_INVESTIGATION: "Investigation",
  EVIDENCE_REVIEW: "Evidence Review",
  PROSECUTION_READY: "Chargesheet",
  IN_COURT: "Trial",
  CLOSED: "Closed",
  ARCHIVED: "Archived",
};

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  badgeNumber: true,
  department: true,
};

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(CASE_STATUSES).optional(),
  priority: z.enum(CASE_PRIORITIES).optional(),
  crimeType: z.string().trim().min(1).optional(),
  q: z.string().trim().optional(),
  sort: z.enum(["createdAt", "updatedAt", "caseNumber", "priority"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

const createCaseSchema = z.object({
  caseNumber: z
    .string()
    .trim()
    .min(3, "Case number must be at least 3 characters.")
    .max(40)
    .optional(),
  title: z.string().trim().min(3, "Title must be at least 3 characters.").max(200),
  crimeType: z.string().trim().min(2, "Crime type is required.").max(100),
  description: z.string().trim().max(4000).optional().nullable(),
  priority: z.enum(CASE_PRIORITIES).default("MEDIUM"),
  incidentDate: z.string().trim().optional().nullable(),
  location: z.string().trim().max(300).optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
});

const updateCaseSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  crimeType: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(4000).optional().nullable(),
  priority: z.enum(CASE_PRIORITIES).optional(),
  status: z.enum(CASE_STATUSES).optional(),
  incidentDate: z.string().trim().optional().nullable(),
  location: z.string().trim().max(300).optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

const transitionStatusSchema = z.object({
  status: z.enum(CASE_STATUSES),
  reason: z.string().trim().max(500).optional(),
});

const assignmentSchema = z.object({
  userId: z.string().uuid("Valid userId UUID is required."),
  roleOnCase: z.string().trim().min(2, "Role on case is required.").max(80),
});

const uploadDocMetaSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(4000).optional().nullable(),
  summary: z.string().trim().max(4000).optional().nullable(),
  documentType: z
    .enum(["REPORT", "WARRANT", "AFFIDAVIT", "FORENSIC_LAB", "COURT_FILING", "PHOTO", "OTHER"])
    .default("OTHER"),
  isConfidential: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => v === true || v === "true")
    .default(false),
  reason: z.string().trim().max(500).optional(),
});

const createCaseEvidenceSchema = z.object({
  evidenceNumber: z.string().trim().min(2).max(60).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(3, "Description is required.").max(4000),
  type: z.enum([
    "PHYSICAL",
    "DIGITAL",
    "BIOLOGICAL",
    "DOCUMENTARY",
    "TESTIMONIAL",
    "WEAPON",
    "CONTRABAND",
  ]),
  status: z
    .enum(["COLLECTED", "SECURED", "IN_LAB_ANALYSIS", "IN_COURT", "RETURNED", "DISPOSED"])
    .optional(),
  collectionDate: z.string().trim().optional(),
  collectionLocation: z.string().trim().max(300).optional().nullable(),
  storageLocation: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

function maybeMultipartUpload(uploadMiddleware) {
  return (req, res, next) => {
    const ct = req.headers["content-type"] || "";
    if (ct.includes("multipart/form-data")) {
      return uploadMiddleware(req, res, next);
    }
    return next();
  };
}

const uuidParamSchema = z.string().uuid("Invalid UUID format.");

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function getAllowedTransitions(currentStatus) {
  return ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];
}

function isValidStatusTransition(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  return getAllowedTransitions(fromStatus).includes(toStatus);
}

function buildCaseScopeWhere(user) {
  if (user.role === "ADMIN" || user.role === "AUDITOR") {
    return {};
  }
  return {
    OR: [
      { createdById: user.id },
      { assignments: { some: { userId: user.id, removedAt: null } } },
    ],
  };
}

function generateCaseNumber() {
  const year = new Date().getUTCFullYear();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `CR-${year}-${rand}`;
}

function createCasesRouter({
  db = prisma,
  authMiddleware = authenticate,
  storage = new LocalEncryptedStorage(),
  uploadMiddleware = createUploadMiddleware(),
} = {}) {
  const router = express.Router();
  const requireCaseAccess = createRequireCaseAccess(db);

  router.use(authMiddleware);

  // ── GET /api/cases ──────────────────────────────────────────────────────────
  router.get("/", requirePermission("case:view"), async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const { page, limit, status, priority, crimeType, q, sort, order } = parsed.data;
      const scopeWhere = buildCaseScopeWhere(req.user);

      const filters = [];
      if (Object.keys(scopeWhere).length > 0) filters.push(scopeWhere);
      if (status) filters.push({ status });
      if (priority) filters.push({ priority });
      if (crimeType) {
        filters.push({ crimeType: { contains: crimeType, mode: "insensitive" } });
      }
      if (q) {
        filters.push({
          OR: [
            { caseNumber: { contains: q, mode: "insensitive" } },
            { title: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { crimeType: { contains: q, mode: "insensitive" } },
            { location: { contains: q, mode: "insensitive" } },
          ],
        });
      }

      const where = filters.length > 0 ? { AND: filters } : {};
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        db.case.findMany({
          where,
          orderBy: { [sort]: order },
          skip,
          take: limit,
          include: {
            createdBy: { select: SAFE_ACTOR_SELECT },
            assignments: {
              where: { removedAt: null },
              include: { user: { select: SAFE_ACTOR_SELECT } },
            },
            _count: {
              select: { documents: true, evidence: true },
            },
          },
        }),
        db.case.count({ where }),
      ]);

      return res.success({
        items: items.map((c) => ({
          ...c,
          statusLabel: CASE_STATUS_LABELS[c.status] || c.status,
          allowedTransitions: getAllowedTransitions(c.status),
        })),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/cases/assignable-users ─────────────────────────────────────────
  router.get("/assignable-users", requirePermission("case:assign"), async (req, res, next) => {
    try {
      const users = await db.user.findMany({
        where: { isActive: true },
        select: SAFE_ACTOR_SELECT,
        orderBy: [{ role: "asc" }, { name: "asc" }],
      });
      return res.success({ users });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/cases ─────────────────────────────────────────────────────────
  router.post("/", requirePermission("case:create"), async (req, res, next) => {
    try {
      const parsed = createCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const {
        caseNumber,
        title,
        crimeType,
        description,
        priority,
        incidentDate,
        location,
        tags,
      } = parsed.data;

      let parsedIncidentDate = null;
      if (incidentDate) {
        const dt = new Date(incidentDate);
        if (Number.isNaN(dt.getTime())) {
          return res.fail("Invalid incidentDate format.", 400);
        }
        parsedIncidentDate = dt;
      }

      const finalCaseNumber = caseNumber || generateCaseNumber();

      const created = await db.$transaction(async (tx) => {
        const newCase = await tx.case.create({
          data: {
            caseNumber: finalCaseNumber,
            title,
            crimeType,
            description: description || null,
            status: "OPEN",
            priority,
            incidentDate: parsedIncidentDate,
            location: location || null,
            tags,
            createdById: req.user.id,
          },
          include: {
            createdBy: { select: SAFE_ACTOR_SELECT },
          },
        });

        await tx.caseAssignment.create({
          data: {
            caseId: newCase.id,
            userId: req.user.id,
            roleOnCase:
              req.user.role === "INVESTIGATING_OFFICER"
                ? "LEAD_INVESTIGATOR"
                : "CASE_CREATOR",
          },
        });

        if (tx.ledgerBlock) {
          const ledger = new PostgresLedger({ db });
          await ledger.anchor(
            {
              entityType: "CASE",
              entityId: newCase.id,
              action: "CASE_CREATED",
              dataHash: sha256(
                canonicalJson({
                  caseId: newCase.id,
                  caseNumber: newCase.caseNumber,
                  title: newCase.title,
                  crimeType: newCase.crimeType,
                  createdById: newCase.createdById,
                })
              ),
              metadata: {
                caseNumber: newCase.caseNumber,
                title: newCase.title,
                status: newCase.status,
              },
              signer: req.user.id,
            },
            { tx }
          );
        }

        await recordAuditLog(tx, {
          action: "CASE_CREATED",
          entityType: "CASE",
          entityId: newCase.id,
          userId: req.user.id,
          caseId: newCase.id,
          metadata: { caseNumber: newCase.caseNumber, title: newCase.title, status: newCase.status },
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return newCase;
      });

      return res.success(
        {
          case: {
            ...created,
            statusLabel: CASE_STATUS_LABELS[created.status] || created.status,
            allowedTransitions: getAllowedTransitions(created.status),
          },
        },
        201
      );
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/cases/:id ──────────────────────────────────────────────────────
  router.get("/:id", requirePermission("case:view"), requireCaseAccess, async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const found = await db.case.findUnique({
        where: { id: req.params.id },
        include: {
          createdBy: { select: SAFE_ACTOR_SELECT },
          assignments: {
            where: { removedAt: null },
            include: { user: { select: SAFE_ACTOR_SELECT } },
            orderBy: { assignedAt: "asc" },
          },
          documents: {
            orderBy: { createdAt: "desc" },
            include: {
              uploadedBy: { select: SAFE_ACTOR_SELECT },
              versions: {
                orderBy: { versionNumber: "desc" },
                take: 1,
                select: {
                  id: true,
                  versionNumber: true,
                  sha256: true,
                  size: true,
                  mimeType: true,
                  createdAt: true,
                  signatures: {
                    include: { signer: { select: SAFE_SIGNER_SELECT } },
                    orderBy: { signedAt: "asc" },
                  },
                },
              },
            },
          },
          evidence: {
            orderBy: { createdAt: "desc" },
            include: {
              collectedBy: { select: SAFE_ACTOR_SELECT },
              currentCustodian: { select: SAFE_ACTOR_SELECT },
              _count: { select: { transfers: true } },
            },
          },
        },
      });

      if (!found) {
        return res.fail("Case not found.", 404);
      }

      await recordAuditLog(db, {
        action: "CASE_VIEWED",
        entityType: "CASE",
        entityId: found.id,
        userId: req.user.id,
        caseId: found.id,
        metadata: { caseNumber: found.caseNumber },
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success({
        case: {
          ...found,
          ...(Array.isArray(found.documents)
            ? { documents: found.documents.map(sanitizeDocument) }
            : {}),
          statusLabel: CASE_STATUS_LABELS[found.status] || found.status,
          allowedTransitions: getAllowedTransitions(found.status),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── PUT /api/cases/:id ──────────────────────────────────────────────────────
  router.put("/:id", requirePermission("case:modify"), requireCaseAccess, async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = updateCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const existing = await db.case.findUnique({ where: { id: req.params.id } });
      if (!existing) {
        return res.fail("Case not found.", 404);
      }

      const data = { ...parsed.data };
      if (data.status && !isValidStatusTransition(existing.status, data.status)) {
        return res.fail(
          `Invalid status transition from ${existing.status} to ${data.status}. Allowed: ${
            getAllowedTransitions(existing.status).join(", ") || "none"
          }.`,
          422
        );
      }

      if (data.incidentDate !== undefined) {
        if (data.incidentDate === null || data.incidentDate === "") {
          data.incidentDate = null;
        } else {
          const dt = new Date(data.incidentDate);
          if (Number.isNaN(dt.getTime())) {
            return res.fail("Invalid incidentDate format.", 400);
          }
          data.incidentDate = dt;
        }
      }

      if (data.status && data.status !== existing.status) {
        if (data.status === "CLOSED") data.closedAt = new Date();
        else if (existing.status === "CLOSED") data.closedAt = null;
      }

      const updated = await db.$transaction(async (tx) => {
        const record = await tx.case.update({
          where: { id: existing.id },
          data,
          include: {
            createdBy: { select: SAFE_ACTOR_SELECT },
          },
        });

        await recordAuditLog(tx, {
          action:
            data.status && data.status !== existing.status
              ? "CASE_STATUS_CHANGED"
              : "CASE_UPDATED",
          entityType: "CASE",
          entityId: record.id,
          userId: req.user.id,
          caseId: record.id,
          metadata: {
            ...(data.status && data.status !== existing.status
              ? { fromStatus: existing.status, toStatus: data.status }
              : {}),
            updatedFields: Object.keys(parsed.data),
          },
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return record;
      });

      return res.success({
        case: {
          ...updated,
          statusLabel: CASE_STATUS_LABELS[updated.status] || updated.status,
          allowedTransitions: getAllowedTransitions(updated.status),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── PATCH /api/cases/:id/status ─────────────────────────────────────────────
  router.patch(
    "/:id/status",
    requirePermission("case:modify"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const parsed = transitionStatusSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.fail(formatZodError(parsed.error), 400);
        }

        const existing = await db.case.findUnique({ where: { id: req.params.id } });
        if (!existing) {
          return res.fail("Case not found.", 404);
        }

        const { status: nextStatus, reason } = parsed.data;
        if (existing.status === nextStatus) {
          return res.fail(`Case is already in status ${nextStatus}.`, 422);
        }

        if (!isValidStatusTransition(existing.status, nextStatus)) {
          return res.fail(
            `Invalid status transition from ${existing.status} to ${nextStatus}. Allowed: ${
              getAllowedTransitions(existing.status).join(", ") || "none"
            }.`,
            422
          );
        }

        const closedAt =
          nextStatus === "CLOSED"
            ? new Date()
            : existing.status === "CLOSED"
            ? null
            : existing.closedAt;

        const updated = await db.$transaction(async (tx) => {
          const record = await tx.case.update({
            where: { id: existing.id },
            data: { status: nextStatus, closedAt },
            include: { createdBy: { select: SAFE_ACTOR_SELECT } },
          });

          await recordAuditLog(tx, {
            action: "CASE_STATUS_CHANGED",
            entityType: "CASE",
            entityId: record.id,
            userId: req.user.id,
            caseId: record.id,
            metadata: {
              fromStatus: existing.status,
              toStatus: nextStatus,
              reason: reason || null,
            },
            ipAddress: req.ip || null,
            userAgent: req.headers["user-agent"] || null,
          });

          return record;
        });

        return res.success({
          case: {
            ...updated,
            statusLabel: CASE_STATUS_LABELS[updated.status] || updated.status,
            allowedTransitions: getAllowedTransitions(updated.status),
          },
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── DELETE /api/cases/:id (Archive) ─────────────────────────────────────────
  router.delete(
    "/:id",
    requireRole("ADMIN", "INVESTIGATING_OFFICER"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const existing = await db.case.findUnique({ where: { id: req.params.id } });
        if (!existing) {
          return res.fail("Case not found.", 404);
        }

        if (existing.status === "ARCHIVED") {
          return res.fail("Case is already archived.", 422);
        }

        const archived = await db.$transaction(async (tx) => {
          const record = await tx.case.update({
            where: { id: existing.id },
            data: { status: "ARCHIVED", closedAt: existing.closedAt || new Date() },
          });

          await recordAuditLog(tx, {
            action: "CASE_ARCHIVED",
            entityType: "CASE",
            entityId: record.id,
            userId: req.user.id,
            caseId: record.id,
            metadata: { previousStatus: existing.status },
            ipAddress: req.ip || null,
            userAgent: req.headers["user-agent"] || null,
          });

          return record;
        });

        return res.success({
          case: {
            ...archived,
            statusLabel: CASE_STATUS_LABELS[archived.status],
            allowedTransitions: [],
          },
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/cases/:id/participants ─────────────────────────────────────────
  router.get(
    "/:id/participants",
    requirePermission("case:view"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const assignments = await db.caseAssignment.findMany({
          where: { caseId: req.params.id, removedAt: null },
          include: { user: { select: SAFE_ACTOR_SELECT } },
          orderBy: { assignedAt: "asc" },
        });

        return res.success({ participants: assignments });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── POST /api/cases/:id/assignments ─────────────────────────────────────────
  router.post(
    "/:id/assignments",
    requirePermission("case:assign"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const parsed = assignmentSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.fail(formatZodError(parsed.error), 400);
        }

        const { userId, roleOnCase } = parsed.data;
        const targetUser = await db.user.findUnique({
          where: { id: userId },
          select: { ...SAFE_ACTOR_SELECT, isActive: true },
        });

        if (!targetUser || !targetUser.isActive) {
          return res.fail("Target user not found or inactive.", 404);
        }

        const assignment = await db.$transaction(async (tx) => {
          const record = await tx.caseAssignment.upsert({
            where: { caseId_userId: { caseId: req.params.id, userId } },
            update: { roleOnCase, removedAt: null, assignedAt: new Date() },
            create: { caseId: req.params.id, userId, roleOnCase },
            include: { user: { select: SAFE_ACTOR_SELECT } },
          });

          await recordAuditLog(tx, {
            action: "CASE_PARTICIPANT_ASSIGNED",
            entityType: "CASE",
            entityId: req.params.id,
            userId: req.user.id,
            caseId: req.params.id,
            metadata: { assignedUserId: userId, roleOnCase },
            ipAddress: req.ip || null,
            userAgent: req.headers["user-agent"] || null,
          });

          return record;
        });

        return res.success({ assignment }, 201);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── DELETE /api/cases/:id/assignments/:userId ───────────────────────────────
  router.delete(
    "/:id/assignments/:userId",
    requirePermission("case:assign"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        const userIdCheck = uuidParamSchema.safeParse(req.params.userId);
        if (!idCheck.success || !userIdCheck.success) {
          return res.fail("Valid case ID and user ID UUIDs are required.", 400);
        }

        const existing = await db.caseAssignment.findFirst({
          where: {
            caseId: req.params.id,
            userId: req.params.userId,
            removedAt: null,
          },
        });

        if (!existing) {
          return res.fail("Active case assignment not found.", 404);
        }

        const removed = await db.$transaction(async (tx) => {
          const updated = await tx.caseAssignment.update({
            where: { id: existing.id },
            data: { removedAt: new Date() },
          });

          await recordAuditLog(tx, {
            action: "CASE_PARTICIPANT_UNASSIGNED",
            entityType: "CASE",
            entityId: req.params.id,
            userId: req.user.id,
            caseId: req.params.id,
            metadata: { unassignedUserId: req.params.userId, roleOnCase: existing.roleOnCase },
            ipAddress: req.ip || null,
            userAgent: req.headers["user-agent"] || null,
          });

          return updated;
        });

        return res.success({ assignment: removed });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/cases/:id/timeline ─────────────────────────────────────────────
  router.get(
    "/:id/timeline",
    requirePermission("case:view"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const caseId = req.params.id;
        const [auditLogs, documents, evidenceList] = await Promise.all([
          db.auditLog.findMany({
            where: { caseId },
            include: { user: { select: SAFE_ACTOR_SELECT } },
            orderBy: { createdAt: "desc" },
          }),
          db.document.findMany({
            where: { caseId },
            include: {
              uploadedBy: { select: SAFE_ACTOR_SELECT },
              versions: {
                include: { author: { select: SAFE_ACTOR_SELECT } },
                orderBy: { versionNumber: "asc" },
              },
            },
          }),
          db.evidence.findMany({
            where: { caseId },
            include: {
              collectedBy: { select: SAFE_ACTOR_SELECT },
              transfers: {
                include: {
                  fromUser: { select: SAFE_ACTOR_SELECT },
                  toUser: { select: SAFE_ACTOR_SELECT },
                },
              },
            },
          }),
        ]);

        const events = [];

        for (const log of auditLogs) {
          events.push({
            id: `audit-${log.id}`,
            timestamp: log.createdAt,
            category: "audit",
            eventType: log.action,
            title: log.action.replace(/_/g, " "),
            description: formatAuditDescription(log),
            actor: log.user || null,
            metadata: log.metadata || null,
          });
        }

        for (const doc of documents) {
          for (const ver of doc.versions) {
            events.push({
              id: `docver-${ver.id}`,
              timestamp: ver.createdAt,
              category: "document",
              eventType: "DOCUMENT_VERSION_UPLOADED",
              title: `${doc.title} (v${ver.versionNumber})`,
              description: ver.reason || `Uploaded ${ver.mimeType} (${ver.size} bytes)`,
              actor: ver.author || doc.uploadedBy || null,
              metadata: { documentId: doc.id, versionNumber: ver.versionNumber, sha256: ver.sha256 },
            });
          }
        }

        for (const ev of evidenceList) {
          events.push({
            id: `evidence-${ev.id}`,
            timestamp: ev.collectionDate || ev.createdAt,
            category: "evidence",
            eventType: "EVIDENCE_COLLECTED",
            title: `Collected ${ev.evidenceNumber}: ${ev.title}`,
            description: ev.collectionLocation
              ? `Collected at ${ev.collectionLocation}`
              : ev.description,
            actor: ev.collectedBy || null,
            metadata: { evidenceId: ev.id, evidenceNumber: ev.evidenceNumber, status: ev.status },
          });

          for (const tr of ev.transfers) {
            events.push({
              id: `transfer-${tr.id}`,
              timestamp: tr.transferredAt,
              category: "custody",
              eventType: "EVIDENCE_TRANSFERRED",
              title: `Custody transfer: ${ev.evidenceNumber}`,
              description: `${tr.fromUser?.name || "Officer"} → ${tr.toUser?.name || "Custodian"}: ${tr.reason}`,
              actor: tr.fromUser || null,
              metadata: {
                evidenceId: ev.id,
                fromLocation: tr.fromLocation,
                toLocation: tr.toLocation,
                entryHash: tr.entryHash,
              },
            });
          }
        }

        events.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        return res.success({ timeline: events });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/cases/:id/documents ────────────────────────────────────────────
  router.get(
    "/:id/documents",
    requirePermission("document:view"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const docs = await db.document.findMany({
          where: { caseId: req.params.id },
          orderBy: { createdAt: "desc" },
          include: {
            uploadedBy: { select: SAFE_ACTOR_SELECT },
            versions: {
              orderBy: { versionNumber: "desc" },
              take: 1,
              include: {
                author: { select: SAFE_ACTOR_SELECT },
                signatures: {
                  include: { signer: { select: SAFE_SIGNER_SELECT } },
                  orderBy: { signedAt: "asc" },
                },
              },
            },
          },
        });

        return res.success({ documents: docs.map(sanitizeDocument) });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── POST /api/cases/:id/documents ───────────────────────────────────────────
  router.post(
    "/:id/documents",
    requirePermission("document:upload"),
    requireCaseAccess,
    uploadMiddleware,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        if (!req.file) {
          return res.fail("File upload is required.", 400);
        }

        const parsed = uploadDocMetaSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.fail(formatZodError(parsed.error), 400);
        }

        const result = await createDocumentWithV1({
          db,
          storage,
          caseId: req.params.id,
          user: req.user,
          file: req.file,
          meta: parsed.data,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(result, 201);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/cases/:id/evidence ─────────────────────────────────────────────
  router.get(
    "/:id/evidence",
    requirePermission("evidence:view"),
    requireCaseAccess,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const list = await db.evidence.findMany({
          where: { caseId: req.params.id },
          orderBy: { createdAt: "desc" },
          include: {
            case: { select: { id: true, caseNumber: true, title: true } },
            collectedBy: { select: SAFE_ACTOR_SELECT },
            currentCustodian: { select: SAFE_ACTOR_SELECT },
            _count: { select: { transfers: true } },
          },
        });

        return res.success({ evidence: list.map(sanitizeEvidence) });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── POST /api/cases/:id/evidence ────────────────────────────────────────────
  router.post(
    "/:id/evidence",
    requirePermission("evidence:upload"),
    requireCaseAccess,
    maybeMultipartUpload(uploadMiddleware),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const parsed = createCaseEvidenceSchema.safeParse(req.body);
        if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

        if (parsed.data.collectionDate) {
          const dt = new Date(parsed.data.collectionDate);
          if (Number.isNaN(dt.getTime())) {
            return res.fail("Invalid collectionDate format.", 400);
          }
        }

        const evidence = await registerEvidence({
          db,
          storage,
          user: req.user,
          input: { ...parsed.data, caseId: req.params.id },
          file: req.file || null,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success({ evidence }, 201);
      } catch (err) {
        if (err.statusCode) return res.fail(err.message, err.statusCode);
        return next(err);
      }
    }
  );

  return router;
}

function formatAuditDescription(log) {
  const m = log.metadata || {};
  switch (log.action) {
    case "CASE_CREATED":
      return `Registered case ${m.caseNumber || ""} (${m.title || ""})`.trim();
    case "CASE_STATUS_CHANGED":
      return `Status changed from ${CASE_STATUS_LABELS[m.fromStatus] || m.fromStatus} to ${
        CASE_STATUS_LABELS[m.toStatus] || m.toStatus
      }${m.reason ? ` — ${m.reason}` : ""}`;
    case "CASE_PARTICIPANT_ASSIGNED":
      return `Assigned participant with role ${m.roleOnCase || "MEMBER"}`;
    case "CASE_PARTICIPANT_UNASSIGNED":
      return `Removed participant (${m.roleOnCase || "MEMBER"}) from case`;
    case "CASE_ARCHIVED":
      return `Case archived from ${m.previousStatus || "active"} state`;
    case "DOCUMENT_SIGNED":
      return `Digitally signed v${m.versionNumber || "?"} (${m.algorithm || "ECDSA-P256"})`;
    case "DOCUMENT_SIGNATURE_VERIFIED":
      return `Verified signatures on v${m.versionNumber || "?"} (${m.status || "VALID"})`;
    case "DOCUMENT_SIGNATURE_INVALID":
      return `Detected invalid signature on v${m.versionNumber || "?"}`;
    default:
      return `${log.entityType} ${log.action.toLowerCase().replace(/_/g, " ")}`;
  }
}

const router = createCasesRouter();
router.createCasesRouter = createCasesRouter;
router.ALLOWED_STATUS_TRANSITIONS = ALLOWED_STATUS_TRANSITIONS;
router.CASE_STATUS_LABELS = CASE_STATUS_LABELS;
router.isValidStatusTransition = isValidStatusTransition;
router.getAllowedTransitions = getAllowedTransitions;

module.exports = router;
