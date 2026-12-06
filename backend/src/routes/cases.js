/**
 * routes/cases.js — Case Management Routes
 *
 * 🔑 OWNER: Dev 2 — Cases Module
 *
 * Planned endpoints:
 *   GET    /api/cases            — List all cases (paginated, filtered)
 *   POST   /api/cases            — Create a new case
 *   GET    /api/cases/:id        — Get a single case by ID
 *   PUT    /api/cases/:id        — Update a case
 *   DELETE /api/cases/:id        — Archive/delete a case [admin only]
 *   GET    /api/cases/:id/timeline — Get case activity timeline
 *
 * All routes require authentication. Admin-only routes need authorize("admin").
 */

const express = require("express");
const router = express.Router();
const { authenticate, requireRole, requirePermission, requireCaseAccess } = require("../middleware/auth");

// All case routes require authentication
router.use(authenticate);

// ── GET /api/cases ────────────────────────────────────────────────────────────
// TODO: Query database, support pagination (?page=1&limit=20) and filters
router.get("/", requirePermission("case:view"), (req, res) => {
  res.success({
    message: "Cases route placeholder — implement CRUD in cases.js",
    cases: [],
    total: 0,
    page: 1,
  });
});

// ── POST /api/cases ───────────────────────────────────────────────────────────
// TODO: Validate body, create Case record, log to AuditLog
router.post("/", requirePermission("case:create"), (req, res) => {
  res.success({ message: "Create case placeholder" }, 201);
});

// ── GET /api/cases/:id ────────────────────────────────────────────────────────
// TODO: Fetch case by ID, 404 if not found
router.get("/:id", requirePermission("case:view"), requireCaseAccess, (req, res) => {
  res.success({ message: `Get case ${req.params.id} placeholder`, case: null });
});

// ── PUT /api/cases/:id ────────────────────────────────────────────────────────
// TODO: Validate body, update Case, log to AuditLog
router.put("/:id", requirePermission("case:modify"), requireCaseAccess, (req, res) => {
  res.success({ message: `Update case ${req.params.id} placeholder` });
});

// ── DELETE /api/cases/:id ─────────────────────────────────────────────────────
// TODO: Soft-delete or archive case, restrict to admin
router.delete("/:id", requireRole("ADMIN", "INVESTIGATING_OFFICER"), requireCaseAccess, (req, res) => {
  res.success({ message: `Delete case ${req.params.id} placeholder` });
});

module.exports = router;
