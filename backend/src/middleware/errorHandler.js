/**
 * errorHandler.js — Global Error Handling Middleware
 *
 * Must be registered LAST in app.js (after all routes).
 * Catches any error passed to next(err) and returns a consistent JSON response.
 *
 * Response shape:
 *   { success: false, data: null, error: string }
 */

const env = require("../config/env");

/**
 * Global error handler
 * @param {Error} err
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
function errorHandler(err, req, res, next) {
  // Log the full error server-side
  console.error(`[ERROR] ${req.method} ${req.path}:`, err);

  // Prisma-specific error handling
  if (err.code) {
    switch (err.code) {
      case "P2002":
        return res.status(409).json({
          success: false,
          data: null,
          error: `A record with this ${err.meta?.target?.join(", ")} already exists.`,
        });
      case "P2025":
        return res.status(404).json({
          success: false,
          data: null,
          error: "Record not found.",
        });
      default:
        break;
    }
  }

  // HTTP status from error object (e.g. err.status = 403)
  const statusCode = err.status || err.statusCode || 500;

  // In production, hide internal error details for 5xx errors
  const message =
    statusCode >= 500 && env.NODE_ENV === "production"
      ? "Internal server error."
      : err.message || "An unexpected error occurred.";

  return res.status(statusCode).json({
    success: false,
    data: null,
    error: message,
    // Include stack trace in development only
    ...(env.NODE_ENV === "development" && { stack: err.stack }),
  });
}

module.exports = errorHandler;
