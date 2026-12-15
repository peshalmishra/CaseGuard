/**
 * routes/ledger.js — Blockchain / Ledger Explorer & Chain Verification Routes
 *
 * Endpoints:
 *   GET  /api/ledger/verify-chain      — Verify full LedgerBlock hash chain
 *   GET  /api/ledger/blocks            — Paginated, filterable ledger block explorer
 *   GET  /api/ledger/blocks/:id/verify — Verify single ledger block by UUID or blockHash
 *   GET  /api/ledger/entity/:type/:id  — List blocks anchored for an entity
 *   POST /api/ledger/checkpoint        — Anchor an explicit audit-chain checkpoint block
 */

const express = require("express");
const { z } = require("zod");
const prisma = require("../config/database");
const { authenticate, requirePermission } = require("../middleware/auth");
const { PostgresLedger } = require("../services/ledger/PostgresLedger");
const { AuditService } = require("../services/auditService");

const LEDGER_ENTITY_TYPES = [
  "CASE",
  "DOCUMENT_VERSION",
  "EVIDENCE",
  "EVIDENCE_TRANSFER",
  "DIGITAL_SIGNATURE",
  "AUDIT_LOG",
];

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  entityType: z.enum(LEDGER_ENTITY_TYPES).optional(),
  entityId: z.string().trim().min(1).optional(),
  action: z.string().trim().min(1).optional(),
  q: z.string().trim().optional(),
});

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function createLedgerRouter({
  db = prisma,
  ledger = null,
  authMiddleware = authenticate,
} = {}) {
  const router = express.Router();
  const activeLedger = ledger || new PostgresLedger({ db });

  router.use(authMiddleware);

  // ── GET /api/ledger/verify-chain ────────────────────────────────────────────
  router.get("/verify-chain", requirePermission("ledger:verify"), async (req, res, next) => {
    try {
      const result = await activeLedger.verifyChain();

      await AuditService.log(
        result.valid ? "LEDGER_CHAIN_VERIFIED" : "LEDGER_CHAIN_BROKEN",
        req.user,
        { type: "LEDGER", id: "LEDGER_CHAIN" },
        {
          valid: result.valid,
          totalBlocks: result.totalBlocks,
          verifiedCount: result.verifiedCount,
          brokenBlockIndex: result.brokenBlockIndex,
        },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      return res.success(result);
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/ledger/blocks ──────────────────────────────────────────────────
  router.get("/blocks", requirePermission("ledger:verify"), async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const data = await activeLedger.listBlocks(parsed.data);
      return res.success(data);
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/ledger/blocks/:id/verify ───────────────────────────────────────
  router.get(
    "/blocks/:id/verify",
    requirePermission("ledger:verify"),
    async (req, res, next) => {
      try {
        const result = await activeLedger.verify(req.params.id);
        if (!result.block) {
          return res.fail("Ledger block not found.", 404);
        }
        return res.success(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── GET /api/ledger/entity/:type/:id ────────────────────────────────────────
  router.get(
    "/entity/:type/:id",
    requirePermission("ledger:verify"),
    async (req, res, next) => {
      try {
        const typeCheck = z.enum(LEDGER_ENTITY_TYPES).safeParse(req.params.type);
        if (!typeCheck.success) return res.fail("Invalid LedgerEntityType.", 400);

        const blocks = await activeLedger.getByEntity(typeCheck.data, req.params.id);
        return res.success({ blocks });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ── POST /api/ledger/checkpoint ─────────────────────────────────────────────
  router.post("/checkpoint", requirePermission("ledger:verify"), async (req, res, next) => {
    try {
      const block = await AuditService.anchorCheckpoint({
        db,
        ledger: activeLedger,
        signer: req.user.id,
      });

      await AuditService.log(
        "AUDIT_CHECKPOINT_ANCHORED",
        req.user,
        { type: "LEDGER", id: block.id },
        { blockIndex: block.blockIndex, blockHash: block.blockHash },
        req.ip || null,
        req.headers["user-agent"] || null,
        { db }
      );

      return res.success({ block }, 201);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createLedgerRouter();
router.createLedgerRouter = createLedgerRouter;

module.exports = router;
