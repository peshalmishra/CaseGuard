/**
 * app.js — Express Application Factory
 *
 * Creates and configures the Express app.
 * Separated from index.js (server startup) to make testing easier.
 */

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const compression = require("compression");
const cookieParser = require("cookie-parser");

const env = require("./config/env");
const responseFormatter = require("./middleware/responseFormatter");
const errorHandler = require("./middleware/errorHandler");
const apiRoutes = require("./routes/index");

const app = express();

// ── Security & Utility Middleware ─────────────────────────────────────────────
app.use(helmet());                         // Security headers
app.use(compression());                    // Gzip responses
app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: "10mb" })); // Parse JSON bodies
app.use(express.urlencoded({ extended: true }));
app.use(morgan(env.NODE_ENV === "development" ? "dev" : "combined"));

// ── Response Helpers ──────────────────────────────────────────────────────────
app.use(responseFormatter);

// ── Health Check ──────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.success({
    status: "ok",
    service: "caseguard-backend",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.use("/api", apiRoutes);

// ── 404 Handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.fail(`Route not found: ${req.method} ${req.path}`, 404);
});

// ── Global Error Handler (must be last) ──────────────────────────────────────
app.use(errorHandler);

module.exports = app;
