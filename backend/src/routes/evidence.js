/**
 * routes/evidence.js — Evidence Management & Append-Only Chain-of-Custody Routes
 *
 * Endpoints:
 *   GET    /api/evidence                                — List accessible evidence items
 *   GET    /api/evidence/custodians                     — List active users eligible to receive custody
 *   POST   /api/evidence                                — Register evidence (auto E-001 per case + optional encrypted file)
 *   GET    /api/evidence/:id                            — Get evidence details & custody history
 *   PUT    /api/evidence/:id                            — Update evidence metadata / storage status
 *   DELETE /api/evidence/:id                            — Mark evidence DISPOSED (requires evidence:delete)
 *   POST   /api/evidence/:id/transfer                   — Current custodian (or ADMIN) initiates signed transfer (PENDING)
 *   POST   /api/evidence/:id/transfer/accept            — Designated receiver accepts & co-signs active PENDING transfer
 *   POST   /api/evidence/:id/transfers/:transferId/accept — Designated receiver accepts & co-signs specific transfer
 *   POST   /api/evidence/:id/transfer/reject            — Reject/cancel active PENDING transfer
 *   POST   /api/evidence/:id/transfers/:transferId/reject — Reject/cancel specific PENDING transfer
 *   GET    /api/evidence/:id/custody                    — Get custody timeline + verification status
 *   GET    /api/evidence/:id/custody/verify             — Verify chain continuity, gaps, hash links & signatures
 *   POST   /api/evidence/:id/chain-of-custody           — Alias of POST /transfer
 *   GET    /api/evidence/:id/chain-of-custody            — Alias of GET /custody
 *   POST   /api/evidence/:id/verify                     — Full integrity check (digital file + custody chain + alerts)
 *   GET    /api/evidence/:id/download                   — Decrypt & download attached digital evidence
 *
 * Note: EvidenceTransfer records are strictly append-only; no edit or delete endpoints exist.
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const { authenticate, requirePermission } = require("../middleware/auth");
const { createUploadMiddleware } = require("../middleware/upload");
const { LocalEncryptedStorage } = require("../services/storage/LocalEncryptedStorage");
const {
  SAFE_ACTOR_SELECT,
  SAFE_SIGNER_SELECT,
  sanitizeTransfer,
  sanitizeEvidence,
  assertCaseAccessForEvidence,
  registerEvidence,
  initiateEvidenceTransfer,
  acceptEvidenceTransfer,
  rejectEvidenceTransfer,
  verifyCustodyAndChain,
  verifyEvidenceIntegrity,
} = require("../services/evidenceService");
const { sha256 } = require("../utils/hash");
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
  evidenceNumber: z.string().trim().min(2).max(60).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(3, "Description is required.").max(4000),
  type: z.enum(EVIDENCE_TYPES),
  status: z.enum(EVIDENCE_STATUSES).optional(),
  collectionDate: z.string().trim().optional(),
  collectionLocation: z.string().trim().max(300).optional().nullable(),
  storageLocation: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const updateEvidenceSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(3).max(4000).optional(),
  type: z.enum(EVIDENCE_TYPES).optional(),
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

const acceptTransferSchema = z
  .object({
    transferId: z.string().uuid("Invalid transferId UUID.").optional(),
    conditionNotes: z.string().trim().max(500).optional().nullable(),
  })
  .optional();

const rejectTransferSchema = z
  .object({
    transferId: z.string().uuid("Invalid transferId UUID.").optional(),
    reason: z.string().trim().max(500).optional().nullable(),
  })
  .optional();

const uuidParamSchema = z.string().uuid("Invalid evidence ID UUID.");
const transferIdParamSchema = z.string().uuid("Invalid transfer ID UUID.");

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function buildEvidenceScopeWhere(user) {
  if (user.role === "ADMIN" || user.role === "AUDITOR") {
    return {};
  }
  return {
    OR: [
      { currentCustodianId: user.id },
      { collectedById: user.id },
      { transfers: { some: { toUserId: user.id, status: "PENDING" } } },
      {
        case: {
          OR: [
            { createdById: user.id },
            { assignments: { some: { userId: user.id, removedAt: null } } },
          ],
        },
      },
    ],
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
            transfers: {
              orderBy: { transferredAt: "desc" },
              take: 5,
              include: {
                fromUser: { select: SAFE_ACTOR_SELECT },
                toUser: { select: SAFE_ACTOR_SELECT },
                initiatedBy: { select: SAFE_ACTOR_SELECT },
              },
            },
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
        if (err.statusCode) return res.fail(err.message, err.statusCode);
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
              fromUser: { select: SAFE_SIGNER_SELECT },
              toUser: { select: SAFE_SIGNER_SELECT },
              initiatedBy: { select: SAFE_SIGNER_SELECT },
            },
          },
        },
      });

      if (!ev) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, ev.caseId, {
        isAuditorAllowed: true,
        evidence: ev,
      });
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      const custodyVerification = verifyCustodyAndChain(ev, ev.transfers || []);

      await AuditService.log(
        "EVIDENCE_VIEWED",
        req.user,
        { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
        { evidenceNumber: ev.evidenceNumber },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      return res.success({
        evidence: sanitizeEvidence(ev),
        custodyVerification,
      });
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

  // ── Initiate Signed Custody Transfer (POST /transfer & /chain-of-custody) ────
  async function handleInitiateTransfer(req, res, next) {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = transferSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
        evidence: existing,
      });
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

      const result = await initiateEvidenceTransfer({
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
      if (err.statusCode) return res.fail(err.message, err.statusCode);
      return next(err);
    }
  }

  router.post("/:id/transfer", requirePermission("evidence:transfer"), handleInitiateTransfer);
  router.post(
    "/:id/chain-of-custody",
    requirePermission("evidence:transfer"),
    handleInitiateTransfer
  );

  // ── Receiver Accepts & Co-Signs Custody Transfer ────────────────────────────
  async function handleAcceptTransfer(req, res, next) {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      if (req.params.transferId) {
        const tidCheck = transferIdParamSchema.safeParse(req.params.transferId);
        if (!tidCheck.success) return res.fail(formatZodError(tidCheck.error), 400);
      }

      const parsed = acceptTransferSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const result = await acceptEvidenceTransfer({
        db,
        evidence: existing,
        transferId: req.params.transferId || parsed.data?.transferId || null,
        user: req.user,
        conditionNotes: parsed.data?.conditionNotes || null,
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success(result);
    } catch (err) {
      if (err.statusCode) return res.fail(err.message, err.statusCode);
      return next(err);
    }
  }

  router.post("/:id/transfer/accept", requirePermission("evidence:view"), handleAcceptTransfer);
  router.post(
    "/:id/transfers/:transferId/accept",
    requirePermission("evidence:view"),
    handleAcceptTransfer
  );

  // ── Reject / Cancel Pending Custody Transfer ────────────────────────────────
  async function handleRejectTransfer(req, res, next) {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      if (req.params.transferId) {
        const tidCheck = transferIdParamSchema.safeParse(req.params.transferId);
        if (!tidCheck.success) return res.fail(formatZodError(tidCheck.error), 400);
      }

      const parsed = rejectTransferSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const result = await rejectEvidenceTransfer({
        db,
        evidence: existing,
        transferId: req.params.transferId || parsed.data?.transferId || null,
        user: req.user,
        reason: parsed.data?.reason || null,
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success(result);
    } catch (err) {
      if (err.statusCode) return res.fail(err.message, err.statusCode);
      return next(err);
    }
  }

  router.post("/:id/transfer/reject", requirePermission("evidence:view"), handleRejectTransfer);
  router.post(
    "/:id/transfers/:transferId/reject",
    requirePermission("evidence:view"),
    handleRejectTransfer
  );

  // ── Custody Timeline (GET /custody & GET /chain-of-custody) ─────────────────
  async function handleGetCustody(req, res, next) {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.evidence.findUnique({
        where: { id: req.params.id },
        include: {
          collectedBy: { select: SAFE_ACTOR_SELECT },
          currentCustodian: { select: SAFE_ACTOR_SELECT },
        },
      });
      if (!existing) return res.fail("Evidence item not found.", 404);

      const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
        isAuditorAllowed: true,
        evidence: existing,
      });
      if (!allowed) {
        return res.fail("You do not have access to this evidence item's case.", 403);
      }

      const rawTransfers = await db.evidenceTransfer.findMany({
        where: { evidenceId: existing.id },
        orderBy: { transferredAt: "asc" },
        include: {
          fromUser: { select: SAFE_SIGNER_SELECT },
          toUser: { select: SAFE_SIGNER_SELECT },
          initiatedBy: { select: SAFE_SIGNER_SELECT },
        },
      });

      const verification = verifyCustodyAndChain(existing, rawTransfers);
      const transfers = rawTransfers.map(sanitizeTransfer);
      const pendingTransfer = transfers.find((t) => t.status === "PENDING") || null;

      await AuditService.log(
        "EVIDENCE_CUSTODY_VIEWED",
        req.user,
        { type: "EVIDENCE", id: existing.id, caseId: existing.caseId },
        { evidenceNumber: existing.evidenceNumber, transferCount: transfers.length },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      return res.success({
        evidenceId: existing.id,
        evidenceNumber: existing.evidenceNumber,
        collectedBy: existing.collectedBy || null,
        collectionDate: existing.collectionDate,
        collectionLocation: existing.collectionLocation || null,
        currentCustodian: existing.currentCustodian || null,
        storageLocation: existing.storageLocation || null,
        pendingTransfer,
        chain: transfers,
        timeline: transfers,
        chainValid: verification.valid,
        continuityValid: verification.continuityValid,
        signaturesValid: verification.signaturesValid,
        brokenAtIndex: verification.brokenAtIndex,
        gapAtIndex: verification.gapAtIndex,
        anomalies: verification.anomalies,
        verification,
      });
    } catch (err) {
      return next(err);
    }
  }

  router.get("/:id/custody", requirePermission("evidence:view"), handleGetCustody);
  router.get("/:id/chain-of-custody", requirePermission("evidence:view"), handleGetCustody);

  // ── GET /api/evidence/:id/custody/verify ────────────────────────────────────
  router.get(
    "/:id/custody/verify",
    requirePermission("evidence:view"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        const existing = await db.evidence.findUnique({ where: { id: req.params.id } });
        if (!existing) return res.fail("Evidence item not found.", 404);

        const allowed = await assertCaseAccessForEvidence(db, req.user, existing.caseId, {
          isAuditorAllowed: true,
          evidence: existing,
        });
        if (!allowed) {
          return res.fail("You do not have access to this evidence item's case.", 403);
        }

        const rawTransfers = await db.evidenceTransfer.findMany({
          where: { evidenceId: existing.id },
          orderBy: { transferredAt: "asc" },
          include: {
            fromUser: { select: SAFE_SIGNER_SELECT },
            toUser: { select: SAFE_SIGNER_SELECT },
            initiatedBy: { select: SAFE_SIGNER_SELECT },
          },
        });

        const result = verifyCustodyAndChain(existing, rawTransfers);

        await AuditService.log(
          result.valid ? "EVIDENCE_CUSTODY_VERIFIED" : "EVIDENCE_CUSTODY_INVALID",
          req.user,
          { type: "EVIDENCE", id: existing.id, caseId: existing.caseId },
          {
            evidenceNumber: existing.evidenceNumber,
            valid: result.valid,
            chainValid: result.chainValid,
            continuityValid: result.continuityValid,
            signaturesValid: result.signaturesValid,
            anomalies: result.anomalies,
          },
          req.ip || null,
          req.headers["user-agent"] || null,
          { db }
        );

        return res.success({
          evidenceId: existing.id,
          evidenceNumber: existing.evidenceNumber,
          ...result,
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
