/**
 * database.js — Prisma Client singleton
 *
 * Exports a single PrismaClient instance so connections are shared across
 * the app rather than re-created on every import.
 */

const { PrismaClient } = require("@prisma/client");
const env = require("./env");

const prisma = new PrismaClient({
  log: env.NODE_ENV === "development" ? ["query", "info", "warn", "error"] : ["error"],
});

// Graceful shutdown: disconnect Prisma when the process exits
process.on("beforeExit", async () => {
  await prisma.$disconnect();
});

module.exports = prisma;
