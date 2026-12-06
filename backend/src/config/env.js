/**
 * env.js — Typed environment variable loader
 * All config consumed by the app comes from here — never access process.env directly.
 */

const path = require("path");
require("dotenv").config();

const DEFAULT_ALLOWED_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "application/json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: parseInt(process.env.PORT || "5000", 10),
  DATABASE_URL: process.env.DATABASE_URL || "",
  JWT_SECRET: process.env.JWT_SECRET || "dev_secret_CHANGE_ME",
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
  JWT_REFRESH_EXPIRES_IN_DAYS: parseInt(process.env.JWT_REFRESH_EXPIRES_IN_DAYS || "7", 10),
  AUTH_MAX_FAILED_ATTEMPTS: parseInt(process.env.AUTH_MAX_FAILED_ATTEMPTS || "5", 10),
  AUTH_LOCKOUT_MINUTES: parseInt(process.env.AUTH_LOCKOUT_MINUTES || "15", 10),
  LOGIN_RATE_LIMIT_MAX: parseInt(process.env.LOGIN_RATE_LIMIT_MAX || "15", 10),
  LOGIN_RATE_LIMIT_WINDOW_MS: parseInt(process.env.LOGIN_RATE_LIMIT_WINDOW_MS || "900000", 10),
  CORS_ORIGINS: (process.env.CORS_ORIGINS || "http://localhost:3000").split(","),
  STORAGE_LOCAL_DIR:
    process.env.STORAGE_LOCAL_DIR || path.resolve(__dirname, "../../storage"),
  FILE_ENCRYPTION_KEY:
    process.env.FILE_ENCRYPTION_KEY || "dev_file_encryption_key_CHANGE_ME",
  MAX_UPLOAD_SIZE_MB: parseInt(process.env.MAX_UPLOAD_SIZE_MB || "25", 10),
  ALLOWED_UPLOAD_MIMES: process.env.ALLOWED_UPLOAD_MIMES
    ? process.env.ALLOWED_UPLOAD_MIMES.split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_MIMES,
};

// Warn on missing critical vars in non-test environments
if (env.NODE_ENV !== "test") {
  if (!env.DATABASE_URL) {
    console.warn("⚠️  DATABASE_URL is not set. Database connections will fail.");
  }
  if (env.JWT_SECRET === "dev_secret_CHANGE_ME" && env.NODE_ENV === "production") {
    console.error("🚨 JWT_SECRET must be set to a secure value in production!");
    process.exit(1);
  }
  if (
    env.FILE_ENCRYPTION_KEY === "dev_file_encryption_key_CHANGE_ME" &&
    env.NODE_ENV === "production"
  ) {
    console.error("🚨 FILE_ENCRYPTION_KEY must be set to a secure 32-byte key in production!");
    process.exit(1);
  }
}

module.exports = env;
