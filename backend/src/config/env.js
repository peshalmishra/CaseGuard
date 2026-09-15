/**
 * env.js — Typed environment variable loader
 * All config consumed by the app comes from here — never access process.env directly.
 */

require("dotenv").config();

const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: parseInt(process.env.PORT || "5000", 10),
  DATABASE_URL: process.env.DATABASE_URL || "",
  JWT_SECRET: process.env.JWT_SECRET || "dev_secret_CHANGE_ME",
  CORS_ORIGINS: (process.env.CORS_ORIGINS || "http://localhost:3000").split(","),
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
}

module.exports = env;
