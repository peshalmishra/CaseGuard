/**
 * routes/documents.js — Secure Document Management Routes
 *
 * Endpoints:
 *   GET    /api/documents                              — List accessible documents (filtered, paginated)
 *   GET    /api/documents/:id                          — Get document metadata + versions
 *   PUT    /api/documents/:id                          — Update document metadata
 *   POST   /api/documents/:id/versions                 — Upload a new immutable DocumentVersion
 *   GET    /api/documents/:id/versions                 — List version history & signatures
 *   POST   /api/documents/:id/versions/:v/sign         — Sign version SHA-256 hash with ECDSA P-256
 *   GET    /api/documents/:id/versions/:v/verify-signature — Re-verify ECDSA P-256 signatures
 *   GET    /api/documents/:id/download                 — Decrypt & stream file (verifies integrity first)
 *   POST   /api/documents/:id/verify                   — Re-hash stored file & verify signatures (MATCH / MISMATCH)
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
  sanitizeDocument,
  sanitizeVersion,
  assertCaseAccessForDocument,
  appendDocumentVersion,
  signDocumentVersion,
  verifyVersionSignaturesAction,
  verifyDocumentIntegrity,
} = require("../services/documentService");
const { sha256 } = require("../utils/hash");
const { recordAuditLog } = require("../utils/audit");

const DOCUMENT_TYPES = [
  "REPORT",
  "WARRANT",
  "AFFIDAVIT",
  "FORENSIC_LAB",
  "COURT_FILING",
  "PHOTO",
  "OTHER",
];

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  caseId: z.string().uuid("Invalid caseId UUID.").optional(),
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  q: z.string().trim().optional(),
});

const updateDocSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(4000).optional().nullable(),
  summary: z.string().trim().max(4000).optional().nullable(),
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  isConfidential: z.boolean().optional(),
});

const newVersionBodySchema = z.object({
  reason: z.string().trim().min(3, "Revision reason must be at least 3 characters.").max(500),
});

const shareDocSchema = z.object({
  recipientEmail: z.string().trim().email("Valid recipient email is required."),
  purpose: z.string().trim().min(2, "Sharing purpose is required.").max(300),
});

const verifyBodySchema = z
  .object({
    versionNumber: z.coerce.number().int().min(1).optional(),
  })
  .optional();

const uuidParamSchema = z.string().uuid("Invalid document ID UUID.");
const versionParamSchema = z.coerce.number().int().min(1, "Invalid version number.");

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function buildDocumentScopeWhere(user) {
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

function createDocumentsRouter({
  db = prisma,
  storage = new LocalEncryptedStorage(),
  authMiddleware = authenticate,
  uploadMiddleware = createUploadMiddleware(),
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  // ── GET /api/documents ──────────────────────────────────────────────────────
  router.get("/", requirePermission("document:view"), async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const { page, limit, caseId, documentType, q } = parsed.data;
      const filters = [];
      const scopeWhere = buildDocumentScopeWhere(req.user);
      if (Object.keys(scopeWhere).length > 0) filters.push(scopeWhere);
      if (caseId) filters.push({ caseId });
      if (documentType) filters.push({ documentType });
      if (q) {
        filters.push({
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { summary: { contains: q, mode: "insensitive" } },
          ],
        });
      }

      const where = filters.length > 0 ? { AND: filters } : {};
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        db.document.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
          include: {
            uploadedBy: { select: SAFE_ACTOR_SELECT },
            case: { select: { id: true, caseNumber: true, title: true } },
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
        }),
        db.document.count({ where }),
      ]);

      return res.success({
        items: items.map(sanitizeDocument),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/documents/:id ──────────────────────────────────────────────────
  router.get("/:id", requirePermission("document:view"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const doc = await db.document.findUnique({
        where: { id: req.params.id },
        include: {
          uploadedBy: { select: SAFE_ACTOR_SELECT },
          case: { select: { id: true, caseNumber: true, title: true } },
          versions: {
            orderBy: { versionNumber: "desc" },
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

      if (!doc) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      await recordAuditLog(db, {
        action: "DOCUMENT_VIEWED",
        entityType: "DOCUMENT",
        entityId: doc.id,
        userId: req.user.id,
        caseId: doc.caseId,
        metadata: { title: doc.title },
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success({ document: sanitizeDocument(doc) });
    } catch (err) {
      return next(err);
    }
  });

  // ── PUT /api/documents/:id ──────────────────────────────────────────────────
  router.put("/:id", requirePermission("document:modify"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = updateDocSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.document.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, existing.caseId);
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      const updated = await db.$transaction(async (tx) => {
        const doc = await tx.document.update({
          where: { id: existing.id },
          data: parsed.data,
          include: {
            uploadedBy: { select: SAFE_ACTOR_SELECT },
            case: { select: { id: true, caseNumber: true, title: true } },
          },
        });

        await recordAuditLog(tx, {
          action: "DOCUMENT_METADATA_UPDATED",
          entityType: "DOCUMENT",
          entityId: doc.id,
          userId: req.user.id,
          caseId: doc.caseId,
          metadata: { updatedFields: Object.keys(parsed.data) },
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return doc;
      });

      return res.success({ document: sanitizeDocument(updated) });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/documents/:id/versions ────────────────────────────────────────
  router.post(
    "/:id/versions",
    requirePermission("document:upload"),
    uploadMiddleware,
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

        if (!req.file) {
          return res.fail("File upload is required.", 400);
        }

        const parsed = newVersionBodySchema.safeParse(req.body);
        if (!parsed.success) {
          return res.fail(formatZodError(parsed.error), 400);
        }

        const existing = await db.document.findUnique({ where: { id: req.params.id } });
        if (!existing) return res.fail("Document not found.", 404);

        const allowed = await assertCaseAccessForDocument(db, req.user, existing.caseId);
        if (!allowed) {
          return res.fail("You do not have access to this document's case.", 403);
        }

        const result = await appendDocumentVersion({
          db,
          storage,
          document: existing,
          user: req.user,
          file: req.file,
          reason: parsed.data.reason,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(result, 201);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/documents/:id/versions ─────────────────────────────────────────
  router.get("/:id/versions", requirePermission("document:view"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.document.findUnique({
        where: { id: req.params.id },
        select: { id: true, caseId: true, title: true, currentVersion: true },
      });
      if (!existing) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, existing.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      const versions = await db.documentVersion.findMany({
        where: { documentId: existing.id },
        orderBy: { versionNumber: "desc" },
        include: {
          author: { select: SAFE_ACTOR_SELECT },
          signatures: {
            include: { signer: { select: SAFE_SIGNER_SELECT } },
            orderBy: { signedAt: "asc" },
          },
        },
      });

      await recordAuditLog(db, {
        action: "DOCUMENT_VERSIONS_VIEWED",
        entityType: "DOCUMENT",
        entityId: existing.id,
        userId: req.user.id,
        caseId: existing.caseId,
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success({
        documentId: existing.id,
        title: existing.title,
        currentVersion: existing.currentVersion,
        versions: versions.map(sanitizeVersion),
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/documents/:id/versions/:v/sign ────────────────────────────────
  router.post(
    "/:id/versions/:v/sign",
    requirePermission("document:sign"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        const verCheck = versionParamSchema.safeParse(req.params.v);
        if (!idCheck.success || !verCheck.success) {
          const msg = !idCheck.success
            ? formatZodError(idCheck.error)
            : formatZodError(verCheck.error);
          return res.fail(msg, 400);
        }

        const doc = await db.document.findUnique({ where: { id: idCheck.data } });
        if (!doc) return res.fail("Document not found.", 404);

        const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId);
        if (!allowed) {
          return res.fail("You do not have access to this document's case.", 403);
        }

        const version = await db.documentVersion.findFirst({
          where: { documentId: doc.id, versionNumber: verCheck.data },
        });
        if (!version) return res.fail("Requested document version not found.", 404);

        const result = await signDocumentVersion({
          db,
          document: doc,
          version,
          user: req.user,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(result, 201);
      } catch (err) {
        if (err.statusCode) {
          return res.fail(err.message, err.statusCode);
        }
        return next(err);
      }
    }
  );

  // ── GET /api/documents/:id/versions/:v/verify-signature ─────────────────────
  router.get(
    "/:id/versions/:v/verify-signature",
    requirePermission("document:view"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        const verCheck = versionParamSchema.safeParse(req.params.v);
        if (!idCheck.success || !verCheck.success) {
          const msg = !idCheck.success
            ? formatZodError(idCheck.error)
            : formatZodError(verCheck.error);
          return res.fail(msg, 400);
        }

        const doc = await db.document.findUnique({ where: { id: idCheck.data } });
        if (!doc) return res.fail("Document not found.", 404);

        const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId, {
          isAuditorAllowed: true,
        });
        if (!allowed) {
          return res.fail("You do not have access to this document's case.", 403);
        }

        const version = await db.documentVersion.findFirst({
          where: { documentId: doc.id, versionNumber: verCheck.data },
        });
        if (!version) return res.fail("Requested document version not found.", 404);

        const result = await verifyVersionSignaturesAction({
          db,
          document: doc,
          version,
          user: req.user,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/documents/:id/download ─────────────────────────────────────────
  router.get("/:id/download", requirePermission("document:view"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const doc = await db.document.findUnique({ where: { id: req.params.id } });
      if (!doc) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      const targetVersion = req.query.version
        ? parseInt(String(req.query.version), 10)
        : doc.currentVersion;

      if (Number.isNaN(targetVersion) || targetVersion < 1) {
        return res.fail("Invalid version query parameter.", 400);
      }

      const version = await db.documentVersion.findFirst({
        where: { documentId: doc.id, versionNumber: targetVersion },
      });
      if (!version) return res.fail("Requested document version not found.", 404);

      let plaintext;
      try {
        plaintext = await storage.get(version.storagePath, {
          iv: version.iv,
          authTag: version.authTag,
        });
      } catch {
        return res.fail(
          "Document integrity check failed; stored file is missing or tampered.",
          422
        );
      }

      if (sha256(plaintext) !== version.sha256) {
        return res.fail(
          "Document integrity check failed; hash mismatch detected.",
          422
        );
      }

      await recordAuditLog(db, {
        action: "DOCUMENT_DOWNLOADED",
        entityType: "DOCUMENT",
        entityId: doc.id,
        userId: req.user.id,
        caseId: doc.caseId,
        metadata: { versionNumber: version.versionNumber },
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      const filename = (version.originalFilename || `${doc.title}-v${version.versionNumber}`)
        .replace(/["\r\n]/g, "_");

      res.setHeader("Content-Type", version.mimeType || "application/octet-stream");
      res.setHeader("Content-Length", String(plaintext.length));
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(plaintext);
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/documents/:id/verify ──────────────────────────────────────────
  router.post("/:id/verify", requirePermission("document:verify"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = verifyBodySchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const doc = await db.document.findUnique({ where: { id: req.params.id } });
      if (!doc) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId, {
        isAuditorAllowed: true,
      });
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      const requestedVersion =
        parsed.data?.versionNumber ??
        (req.query.version ? parseInt(String(req.query.version), 10) : null);

      const verification = await verifyDocumentIntegrity({
        db,
        storage,
        document: doc,
        versionNumber: requestedVersion,
        user: req.user,
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success(verification);
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/documents/:id/share ───────────────────────────────────────────
  router.post("/:id/share", requirePermission("document:share"), async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = shareDocSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const doc = await db.document.findUnique({ where: { id: req.params.id } });
      if (!doc) return res.fail("Document not found.", 404);

      const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId);
      if (!allowed) {
        return res.fail("You do not have access to this document's case.", 403);
      }

      await recordAuditLog(db, {
        action: "DOCUMENT_SHARED",
        entityType: "DOCUMENT",
        entityId: doc.id,
        userId: req.user.id,
        caseId: doc.caseId,
        metadata: {
          recipientEmail: parsed.data.recipientEmail,
          purpose: parsed.data.purpose,
        },
        ipAddress: req.ip || null,
        userAgent: req.headers["user-agent"] || null,
      });

      return res.success({
        shared: true,
        documentId: doc.id,
        recipientEmail: parsed.data.recipientEmail,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createDocumentsRouter();
router.createDocumentsRouter = createDocumentsRouter;

module.exports = router;
