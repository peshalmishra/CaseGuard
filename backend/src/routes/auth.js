/**
 * routes/auth.js — Authentication Routes
 *
 * 🔑 OWNER: Dev 1 — Auth Module
 *
 * Planned endpoints:
 *   POST   /api/auth/login       — Log in with credentials, receive JWT
 *   POST   /api/auth/logout      — Invalidate session / revoke token
 *   POST   /api/auth/refresh     — Refresh access token using refresh token
 *   GET    /api/auth/me          — Get current authenticated user profile [protected]
 *   PUT    /api/auth/me/password — Change current user's password [protected]
 *
 * TODO: Implement real JWT sign/verify, bcrypt password hashing, and user lookup.
 */

const express = require("express");
const router = express.Router();
const { authenticate } = require("../middleware/auth");

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
// Returns the currently authenticated user (uses stub middleware for now)
router.get("/me", authenticate, (req, res) => {
  res.success({
    message: "Auth route placeholder — implement real login in auth.js",
    user: req.user,
  });
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
// TODO: Validate credentials, sign JWT, return token
router.post("/login", (req, res) => {
  res.success({
    message: "Login endpoint placeholder",
    token: "stub-jwt-token-replace-me",
  });
});

module.exports = router;
