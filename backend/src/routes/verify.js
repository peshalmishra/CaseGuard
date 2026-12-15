/**
 * routes/verify.js — Joint Cryptographic Integrity Verification Endpoints
 *
 * Endpoints:
 *   GET /api/verify/document/:id — Joint document integrity report
 *   GET /api/verify/evidence/:id — Joint evidence & custody integrity report
 *   GET /api/verify/case/:id     — Joint full-case integrity report + score
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const { authenticate, requirePermission } = require("../middleware/auth");
const { LocalEncryptedStorage } = require("../services/storage/LocalEncryptedStorage");
const { PostgresLedger } = require("../services/ledger/PostgresLedger");
const { IntegrityService } = require("../services/integrityService");
const { assertCaseAccessForDocument } = require("../services/documentService");
const { assertCaseAccessForEvidence } = require("../services/evidenceService");

const uuidParamSchema = z.string().uuid("Invalid entity ID UUID.");

function createVerifyRouter({
  db = prisma,
  storage = new LocalEncryptedStorage(),
  ledger = null,
  authMiddleware = authenticate,
} = {}) {
  const router = express.Router();
  const activeLedger = ledger || new PostgresLedger({ db });

  router.use(authMiddleware);

  // ── GET /api/verify/document/:id ────────────────────────────────────────────
  router.get(
    "/document/:id",
    requirePermission("document:verify"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail("Invalid document ID UUID.", 400);

        const doc = await db.document.findUnique({
          where: { id: idCheck.data },
          select: { id: true, caseId: true },
        });
        if (!doc) return res.fail("Document not found.", 404);

        const allowed = await assertCaseAccessForDocument(db, req.user, doc.caseId, {
          isAuditorAllowed: true,
        });
        if (!allowed) {
          return res.fail("You do not have access to this document's case.", 403);
        }

        const report = await IntegrityService.verifyDocument(doc.id, {
          db,
          storage,
          ledger: activeLedger,
          user: req.user,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(report);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/verify/evidence/:id ────────────────────────────────────────────
  router.get(
    "/evidence/:id",
    requirePermission("evidence:verify"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail("Invalid evidence ID UUID.", 400);

        const ev = await db.evidence.findUnique({
          where: { id: idCheck.data },
          select: { id: true, caseId: true, collectedById: true, currentCustodianId: true },
        });
        if (!ev) return res.fail("Evidence item not found.", 404);

        const allowed = await assertCaseAccessForEvidence(db, req.user, ev.caseId, {
          isAuditorAllowed: true,
          evidence: ev,
        });
        if (!allowed) {
          return res.fail("You do not have access to this evidence item's case.", 403);
        }

        const report = await IntegrityService.verifyEvidence(ev.id, {
          db,
          storage,
          ledger: activeLedger,
          user: req.user,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(report);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/verify/case/:id ────────────────────────────────────────────────
  router.get(
    "/case/:id",
    requirePermission("case:view"),
    async (req, res, next) => {
      try {
        const idCheck = uuidParamSchema.safeParse(req.params.id);
        if (!idCheck.success) return res.fail("Invalid case ID UUID.", 400);

        const foundCase = await db.case.findUnique({
          where: { id: idCheck.data },
          select: { id: true, createdById: true },
        });
        if (!foundCase) return res.fail("Case not found.", 404);

        const allowed = await assertCaseAccessForDocument(db, req.user, foundCase.id, {
          isAuditorAllowed: true,
        });
        if (!allowed) {
          return res.fail("You do not have access to this case.", 403);
        }

        const report = await IntegrityService.verifyCase(foundCase.id, {
          db,
          storage,
          ledger: activeLedger,
          user: req.user,
          ipAddress: req.ip || null,
          userAgent: req.headers["user-agent"] || null,
        });

        return res.success(report);
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}

const router = createVerifyRouter();
router.createVerifyRouter = createVerifyRouter;

module.exports = router;
