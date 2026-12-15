/**
 * routes/index.js — Route Aggregator
 *
 * Mounts all feature routers under their respective API prefixes.
 * To add a new router: import it and call router.use() below.
 */

const express = require("express");
const router = express.Router();

const authRoutes = require("./auth");
const casesRoutes = require("./cases");
const documentsRoutes = require("./documents");
const evidenceRoutes = require("./evidence");
const searchRoutes = require("./search");
const dashboardRoutes = require("./dashboard");
const auditRoutes = require("./audit");
const usersRoutes = require("./users");
const verifyRoutes = require("./verify");
const ledgerRoutes = require("./ledger");

// ── API Routes ────────────────────────────────────────────────────────────────
router.use("/auth", authRoutes);
router.use("/cases", casesRoutes);
router.use("/documents", documentsRoutes);
router.use("/evidence", evidenceRoutes);
router.use("/search", searchRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/audit", auditRoutes);
router.use("/users", usersRoutes);
router.use("/verify", verifyRoutes);
router.use("/ledger", ledgerRoutes);

module.exports = router;
