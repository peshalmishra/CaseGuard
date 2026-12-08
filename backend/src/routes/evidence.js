/**
 * routes/evidence.js — Evidence & Hash-Chained Custody Routes
 *
 * Endpoints:
 *   GET    /api/evidence                    — List accessible evidence items (filtered, paginated)
 *   GET    /api/evidence/custodians         — List active users eligible to receive custody
 *   POST   /api/evidence                    — Register new evidence (JSON or multipart with encrypted file)
 *   GET    /api/evidence/:id                — Get evidence details & custody history
 *   PUT    /api/evidence/:id                — Update evidence metadata / storage status
 *   DELETE /api/evidence/:id                — Mark evidence DISPOSED (requires evidence:delete)
 *   POST   /api/evidence/:id/chain-of-custody — Append hash-chained custody transfer
 *   GET    /api/evidence/:id/chain-of-custody — Get custody chain + verification status
 *   POST   /api/evidence/:id/verify         — Verify digital file SHA-256 + custody hash chain
 *   GET    /api/evidence/:id/download       — Decrypt & download attached digital evidence
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const { authenticate, requirePermission } = require("../middleware/auth");
const { createUploadMiddleware } = require("../middleware/upload");
const { LocalEncryptedStorage } = require("../services/storage/LocalEncryptedStorage");
const {
  SAFE_ACTOR_SELECT,
  sanitizeEvidence,
  assertCaseAccessForEvidence,
  registerEvidence,
  transferEvidenceCustody,
  verifyEvidenceIntegrity,
} = require("../services/evidenceService");
const { GENESIS_HASH, sha256, computeTransferEntryHash, verifyHashChain } = require("../utils/hash");
const { AuditService } = require("../services/auditService");

const EVIDENCE_TYPES = [
  "PHYSICAL",
  "DIGITAL",
  "BIOLOGICAL",
  "DOCUMENTARY",
  "TESTIMONIAL",
  "WEAPON",
  "CONTRABAND",
];

const EVIDENCE_STATUSES = [
  "COLLECTED",
  "SECURED",
  "IN_LAB_ANALYSIS",
  "IN_COURT",
  "RETURNED",
  "DISPOSED",
];

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  caseId: z.string().uuid("Invalid caseId UUID.").optional(),
  type: z.enum(EVIDENCE_TYPES).optional(),
  status: z.enum(EVIDENCE_STATUSES).optional(),
  q: z.string().trim().optional(),
});

const createEvidenceSchema = z.object({
  caseId: z.string().uuid("Valid caseId UUID is required."),
  evidenceNumber: z.string().trim().min(3).max(60).optional(),
  title: z.string().trim().min(3, "Title must be at least 3 characters.").max(200),
  description: z.string().trim().min(3, "Description is required.").max(4000),
  type: z.enum(EVIDENCE_TYPES),
  collectionDate: z.string().trim().optional(),
  collectionLocation: z.string().trim().max(300).optional().nullable(),
  storageLocation: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const updateEvidenceSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(3).max(4000).optional(),
  status: z.enum(EVIDENCE_STATUSES).optional(),
  storageLocation: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const transferSchema = z.object({
  toUserId: z.string().uuid("Valid recipient userId UUID is required."),
  toLocation: z.string().trim().max(300).optional().nullable(),
  reason: z.string().trim().min(3, "Transfer reason is required.").max(500),
  conditionNotes: z.string().trim().max(500).optional().nullable(),
  newStatus: z.enum(EVIDENCE_STATUSES).optional(),
});

const uuidParamSchema = z.string().uuid("Invalid evidence ID UUID.");

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function buildEvidenceScopeWhere(user) {
  if (user.role === "ADMIN" || user.role === "AUDITOR") {
    return {};
  }
  return {
    case: {
      OR: [
        { createdById: user.id },
        { assignments: { some: { userId: user.id, removedAt: null } } },
      ],
    },
  };
}

function maybeMultipartUpload(uploadMiddleware) {
  return (req, res, next) => {
    const ct = req.headers["content-type"] || "";
    if (ct.includes("multipart/form-data")) {
      return uploadMiddleware(req, res, next);
    }
    return next();
  };
}

function createEvidenceRouter({
  db = prisma,
  storage = new LocalEncryptedStorage(),
  authMiddleware = authenticate,
  uploadMiddleware = createUploadMiddleware(),
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  // ── GET /api/evidence ───────────────────────────────────────────────────────
  router.get("/", requirePermission("evidence:view"), async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const { page, limit, caseId, type, status, q } = parsed.data;
      const filters = [];
      const scopeWhere = buildEvidenceScopeWhere(req.user);
      if (Object.keys(scopeWhere).length > 0) filters.push(scopeWhere);
      if (caseId) filters.push({ caseId });
      if (type) filters.push({ type });
      if (status) filters.push({ status });
      if (q) {
        filters.push({
          OR: [
            { evidenceNumber: { contains: q, mode: "insensitive" } },
            { title: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { storageLocation: { contains: q, mode: "insensitive" } },
          ],
        });
      }

      const where = filters.length > 0 ? { AND: filters } : {};
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        db.evidence.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
          include: {
            case: { select: { id: true, caseNumber: true, title: true } },
            collectedBy: { select: SAFE_ACTOR_SELECT },
            currentCustodian: { select: SAFE_ACTOR_SELECT },
            _count: { select: { transfers: true } },
          },
        }),
        db.evidence.count({ where }),
      ]);

      return res.success({
        items: items.map(sanitizeEvidence),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/evidence/custodians ────────────────────────────────────────────
  router.get("/custodians", requirePermission("evidence:transfer"), async (req, res, next) => {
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

  // ── POST /api/evidence ──────────────────────────────────────────────────────
  router.post(
    "/",
    requirePermission("evidence:upload"),
    maybeMultipartUpload(uploadMiddleware),
    async (req, res, next) => {
      try {
        const parsed = createEvidenceSchema.safeParse(req.body);
        if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

        if (parsed.data.collectionDate) {
          const dt = new Date(parsed.data.collectionDate);
          if (Number.isNaN(dt.getTime())) {
            return res.fail("Invalid collectionDate format.", 400);
          }
        }

        const allowed = await assertCaseAccessForEvidence(db, req.user, parsed.data.caseId);
        if (!allowed) {
          return res.fail("Case not found or access denied.", 403);
        }

        const evidence = await registerEvidence({
          db,
          storage,
          user: req.user,
          input: parsed.data,
          file: req.file || null,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success({ evidence }, 201);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/evidence/:id ───────────────────────────────────────────────────
  router.get("/:id", requirePermission("evidence:view"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const ev = await db.evidence.findUnique({
        where: { id: req.params.id },
        include: {
          case: { select: { id: true, caseNumber: true, title: true } },
          collectedBy: { select: SAFE_ACTOR_SELECT },
          currentCustodian: { select: SAFE_ACTOR_SELECT },
          transfers: {
            orderBy: { transferredAt: "asc" },
            include: {
              fromUser: { select: SAFE_ACTOR_SELECT },
              toUser: { select: SAFE_ACTOR_SELECT },
            },
          },
        },
      });

      if (!ev) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, ev.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      await AuditService.log(
        "EVIDENCE_VIEWED",
        req.user,
        { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
        { evidenceNumber: ev.evidenceNumber },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      return res.success({ evidence: sanitizeEvidence(ev) });
    } catch (err) {
      return next(err);
    }
  });

  // ── PUT /api/evidence/:id ───────────────────────────────────────────────────
  router.put("/:id", requirePermission("evidence:modify"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = updateEvidenceSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId);
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      const updated = await db.$transaction(async (tx) => {
        const ev = await tx.evidence.update({
          where: { id: existing.id },
          data: parsed.data,
          include: {
            case: { select: { id: true, caseNumber: true, title: true } },
            collectedBy: { select: SAFE_ACTOR_SELECT },
            currentCustodian: { select: SAFE_ACTOR_SELECT },
          },
        });

        await AuditService.log(
          "EVIDENCE_MODIFIED",
          req.user,
          { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
          { updatedFields: Object.keys(parsed.data) },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );

        return ev;
      });

      return res.success({ evidence: sanitizeEvidence(updated) });
    } catch (err) {
      return next(err);
    }
  });

  // ── DELETE /api/evidence/:id (Mark DISPOSED) ────────────────────────────────
  router.delete("/:id", requirePermission("evidence:delete"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId);
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      const disposed = await db.$transaction(async (tx) => {
        const ev = await tx.evidence.update({
          where: { id: existing.id },
          data: { status: "DISPOSED" },
        });

        await AuditService.log(
          "EVIDENCE_DELETED",
          req.user,
          { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
          { evidenceNumber: ev.evidenceNumber, previousStatus: existing.status },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );

        return ev;
      });

      return res.success({ evidence: sanitizeEvidence(disposed) });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/evidence/:id/chain-of-custody ─────────────────────────────────
  router.post(
    "/:id/chain-of-custody",
    requirePermission("evidence:transfer"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const parsed = transferSchema.safeParse(req.body);
        if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

        const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
        if (!existing) return res.fail("Evidence item not found.", 404);

        const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId);
        if (!allowed) {
          return res.fail("You do not have access to this evidence item's case.", 403);
        }

        const recipient = await db.user.findUnique({
          where: { id: parsed.data.toUserId },
          select: { ...SAFE_ACTOR_SELECT, isActive: true },
        });
        if (!recipient || !recipient.isActive) {
          return res.fail("Recipient custodian user not found or inactive.", 404);
        }

        const result = await transferEvidenceCustody({
          db,
          evidence: existing,
          user: req.user,
          toUser: recipient,
          input: parsed.data,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(result, 201);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/evidence/:id/chain-of-custody ──────────────────────────────────
  router.get(
    "/:id/chain-of-custody",
    requirePermission("evidence:view"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const existing = await db.evidence.findUnique({
          where: { id: req.params.id },
          select: { id: true, evidenceNumber: true, caseId: true },
        });
        if (!existing) return res.fail("Evidence item not found.", 404);

        const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
          isAuditorAllowed: true,
        });
        if (!allowed) {
          return res.fail("You do not have access to this evidence item's case.", 403);
        }

        const chain = await db.evidenceTransfer.findMany({
          where: { evidenceId: existing.id },
          orderBy: { transferredAt: "asc" },
          include: {
            fromUser: { select: SAFE_ACTOR_SELECT },
            toUser: { select: SAFE_ACTOR_SELECT },
          },
        });

        const verification = verifyHashChain(chain, computeTransferEntryHash, {
          prevField: "prevHash",
          hashField: "entryHash",
          genesisPrev: GENESIS_HASH,
        });

        return res.success({
          evidenceId: existing.id,
          evidenceNumber: existing.evidenceNumber,
          chain,
          chainValid: verification.valid,
          brokenAtIndex: verification.brokenAtIndex,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── POST /api/evidence/:id/verify ───────────────────────────────────────────
  router.post("/:id/verify", requirePermission("evidence:verify"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      const result = await verifyEvidenceIntegrity({
        db,
        storage,
        evidence: existing,
        user: req.user,
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success(result);
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/evidence/:id/download ──────────────────────────────────────────
  router.get("/:id/download", requirePermission("evidence:view"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      if (!existing.storagePath) {
        return res.fail("This evidence item has no digital file attachment.", 404);
      }

      let plaintext;
      try {
        plaintext = await storage.get(existing.storagePath, {
          iv: existing.iv,
          authTag: existing.authTag,
        });
      } catch {
        return res.fail("Digital evidence integrity check failed; file missing or tampered.", 422);
      }

      if (sha256(plaintext) !== existing.sha256Hash) {
        return res.fail("Digital evidence integrity check failed; SHA-256 mismatch.", 422);
      }

      await AuditService.log(
        "EVIDENCE_DOWNLOADED",
        req.user,
        { type: "EVIDENCE", id: existing.id, caseId: existing.caseId },
        { evidenceNumber: existing.evidenceNumber },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      const safeName = existing.evidenceNumber.replace(/[^a-zA-Z0-9._-]/g, "_");
      res.setHeader("Content-Type", existing.mimeType || "application/octet-stream");
      res.setHeader("Content-Length", String(plaintext.length));
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      return res.send(plaintext);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createEvidenceRouter();
router.createEvidenceRouter = createEvidenceRouter;

module.exports = router;
