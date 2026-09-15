/**
 * index.js — Server Entry Point
 *
 * Starts the HTTP server. Keep this file minimal —
 * all app configuration lives in app.js.
 */

const app = require("./app");
const env = require("./config/env");
const prisma = require("./config/database");

async function startServer() {
  // Verify database connectivity before accepting traffic
  try {
    await prisma.$connect();
    console.log("✅ Database connected successfully.");
  } catch (err) {
    console.error("❌ Database connection failed:", err.message);
    console.warn("⚠️  Server starting without database — some endpoints will fail.");
  }

  const server = app.listen(env.PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════╗
║  ⚖️  CaseGuard — Case Management API            ║
╠══════════════════════════════════════════════════╣
║  Environment : ${env.NODE_ENV.padEnd(32)}║
║  Port        : ${String(env.PORT).padEnd(32)}║
║  Health      : http://localhost:${String(env.PORT).padEnd(17)}║
╚══════════════════════════════════════════════════╝
    `);
  });

  // Graceful shutdown
  const shutdown = async (signal) => {
    console.log(`\n${signal} received. Shutting down gracefully...`);
    server.close(async () => {
      await prisma.$disconnect();
      console.log("Server closed. Goodbye.");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer();
