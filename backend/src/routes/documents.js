/**
 * routes/documents.js — Document Management Routes
 *
 * 🔑 OWNER: Dev 3 — Documents Module
 *
 * Planned endpoints:
 *   GET    /api/documents              — List documents (filter by caseId)
 *   POST   /api/documents              — Upload a new document (multipart/form-data)
 *   GET    /api/documents/:id          — Get document metadata
 *   GET    /api/documents/:id/download — Download document file
 *   PUT    /api/documents/:id          — Update document metadata
 *   DELETE /api/documents/:id          — Delete document [admin only]
 *
 * NOTE: File upload will require multer (not yet installed).
 *       Add it: npm install multer
 */

const express = require("express");
const router = express.Router();
const { authenticate } = require("../middleware/auth");

router.use(authenticate);

// ── GET /api/documents ────────────────────────────────────────────────────────
// TODO: Filter by ?caseId=, support pagination
router.get("/", (req, res) => {
  res.success({
    message: "Documents route placeholder — implement in documents.js",
    documents: [],
    total: 0,
  });
});

// ── POST /api/documents ───────────────────────────────────────────────────────
// TODO: Handle multipart upload, store file, create Document record
router.post("/", (req, res) => {
  res.success({ message: "Upload document placeholder" }, 201);
});

// ── GET /api/documents/:id ────────────────────────────────────────────────────
router.get("/:id", (req, res) => {
  res.success({ message: `Get document ${req.params.id} placeholder`, document: null });
});

// ── PUT /api/documents/:id ────────────────────────────────────────────────────
router.put("/:id", (req, res) => {
  res.success({ message: `Update document ${req.params.id} placeholder` });
});

// ── DELETE /api/documents/:id ─────────────────────────────────────────────────
router.delete("/:id", (req, res) => {
  res.success({ message: `Delete document ${req.params.id} placeholder` });
});

module.exports = router;
