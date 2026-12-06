/**
 * routes/evidence.js — Evidence Management Routes
 *
 * 🔑 OWNER: Dev 4 — Evidence Module
 *
 * Planned endpoints:
 *   GET    /api/evidence                   — List evidence items (filter by caseId)
 *   POST   /api/evidence                   — Register new evidence item
 *   GET    /api/evidence/:id               — Get evidence details
 *   PUT    /api/evidence/:id               — Update evidence metadata
 *   DELETE /api/evidence/:id               — Remove evidence [admin only]
 *   POST   /api/evidence/:id/chain-of-custody — Add a chain-of-custody entry
 *   GET    /api/evidence/:id/chain-of-custody — Get custody history
 *
 * NOTE: Evidence integrity hashing (SHA-256 + blockchain anchoring) will be
 *       implemented here. The AI service will also be called from this module
 *       for automated evidence classification.
 */

const express = require("express");
const router = express.Router();
const { authenticate, requirePermission } = require("../middleware/auth");
const { auditHook } = require("../middleware/auditHook");

router.use(authenticate);

// ── GET /api/evidence ─────────────────────────────────────────────────────────
// TODO: Filter by ?caseId=, support pagination and type filters
router.get("/", requirePermission("evidence:view"), (req, res) => {
  res.success({
    message: "Evidence route placeholder — implement in evidence.js",
    evidence: [],
    total: 0,
  });
});

// ── POST /api/evidence ────────────────────────────────────────────────────────
// TODO: Validate, compute hash, register on blockchain, create Evidence record
router.post("/", requirePermission("evidence:upload"), auditHook("EVIDENCE_UPLOADED", (req) => ({ type: "EVIDENCE", id: req.body?.evidenceNumber || "NEW", caseId: req.body?.caseId || null })), (req, res) => {
  res.success({ message: "Register evidence placeholder" }, 201);
});

// ── GET /api/evidence/:id ─────────────────────────────────────────────────────
router.get("/:id", requirePermission("evidence:view"), auditHook("EVIDENCE_VIEWED", (req) => ({ type: "EVIDENCE", id: req.params.id })), (req, res) => {
  res.success({ message: `Get evidence ${req.params.id} placeholder`, evidence: null });
});

// ── PUT /api/evidence/:id ─────────────────────────────────────────────────────
router.put("/:id", requirePermission("evidence:modify"), auditHook("EVIDENCE_MODIFIED", (req) => ({ type: "EVIDENCE", id: req.params.id })), (req, res) => {
  res.success({ message: `Update evidence ${req.params.id} placeholder` });
});

// ── DELETE /api/evidence/:id ──────────────────────────────────────────────────
router.delete("/:id", requirePermission("evidence:delete"), auditHook("EVIDENCE_DELETED", (req) => ({ type: "EVIDENCE", id: req.params.id })), (req, res) => {
  res.success({ message: `Delete evidence ${req.params.id} placeholder` });
});

// ── POST /api/evidence/:id/chain-of-custody ───────────────────────────────────
// TODO: Append a custody transfer entry and anchor to blockchain
router.post("/:id/chain-of-custody", requirePermission("evidence:transfer"), auditHook("EVIDENCE_TRANSFERRED", (req) => ({ type: "EVIDENCE", id: req.params.id })), (req, res) => {
  res.success({ message: `Add custody entry for evidence ${req.params.id} placeholder` }, 201);
});

// ── GET /api/evidence/:id/chain-of-custody ────────────────────────────────────
router.get("/:id/chain-of-custody", requirePermission("evidence:view"), (req, res) => {
  res.success({ message: `Get custody chain for evidence ${req.params.id} placeholder`, chain: [] });
});

module.exports = router;
