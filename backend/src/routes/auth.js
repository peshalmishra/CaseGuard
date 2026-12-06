/**
 * routes/auth.js — Real Authentication Routes
 *
 * Endpoints:
 *   POST /api/auth/login          — Validate credentials, enforce lockout/rate limit, issue JWT + refresh token
 *   POST /api/auth/refresh        — Rotate refresh token and issue a fresh short-lived access token
 *   POST /api/auth/logout         — Revoke current session/refresh token and record audit log
 *   GET  /api/auth/me             — Return current authenticated user profile & permissions
 *   GET  /api/auth/login-history  — Return recent login history for current user (or all for ADMIN/AUDITOR)
 */

const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");

const env = require("../config/env");
const prisma = require("../config/database");
const { getPermissionsForRole } = require("../config/permissions");
const {
  authenticate,
  createAuthenticate,
  requireRole,
  sanitizeUser,
  signAccessToken,
} = require("../middleware/auth");
const { sha256 } = require("../utils/hash");
const { AuditService } = require("../services/auditService");

const loginSchema = z.object({
  email: z.string().trim().email("Valid email address is required."),
  password: z.string().min(1, "Password is required."),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required."),
});

const logoutSchema = z
  .object({
    refreshToken: z.string().min(1).optional(),
  })
  .optional();

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || null;
}

function createLoginRateLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? env.LOGIN_RATE_LIMIT_WINDOW_MS,
    max: options.max ?? env.LOGIN_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      return res.fail("Too many login attempts. Please try again later.", 429);
    },
  });
}

function createAuthRouter({ db = prisma, rateLimiter = createLoginRateLimiter() } = {}) {
  const router = express.Router();
  const authMiddleware = db === prisma ? authenticate : createAuthenticate(db);

  // ── POST /api/auth/login ────────────────────────────────────────────────────
  router.post("/login", rateLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const email = parsed.data.email.toLowerCase();
      const { password } = parsed.data;
      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"] || null;

      const user = await db.user.findUnique({
        where: { email },
      });

      if (!user) {
        await db.$transaction(async (tx) => {
          await tx.loginHistory.create({
            data: {
              userId: null,
              email,
              success: false,
              failureReason: "USER_NOT_FOUND",
              ipAddress,
              userAgent,
            },
          });
          await AuditService.log(
            "USER_LOGIN_FAILED",
            null,
            { type: "USER", id: email },
            { email, reason: "USER_NOT_FOUND" },
            ipAddress,
            userAgent,
            { tx }
          );
        });
        return res.fail("Invalid email or password.", 401);
      }

      if (!user.isActive) {
        await db.$transaction(async (tx) => {
          await tx.loginHistory.create({
            data: {
              userId: user.id,
              email,
              success: false,
              failureReason: "ACCOUNT_DISABLED",
              ipAddress,
              userAgent,
            },
          });
          await AuditService.log(
            "USER_LOGIN_FAILED",
            user,
            { type: "USER", id: user.id },
            { email, reason: "ACCOUNT_DISABLED" },
            ipAddress,
            userAgent,
            { tx }
          );
        });
        return res.fail("Account is disabled. Contact an administrator.", 403);
      }

      const now = new Date();
      if (user.lockedUntil && new Date(user.lockedUntil) > now) {
        await db.$transaction(async (tx) => {
          await tx.loginHistory.create({
            data: {
              userId: user.id,
              email,
              success: false,
              failureReason: "ACCOUNT_LOCKED",
              ipAddress,
              userAgent,
            },
          });
          await AuditService.log(
            "USER_LOGIN_FAILED",
            user,
            { type: "USER", id: user.id },
            { email, reason: "ACCOUNT_LOCKED" },
            ipAddress,
            userAgent,
            { tx }
          );
        });
        return res.fail(
          "Account is temporarily locked due to too many failed login attempts. Try again later.",
          423
        );
      }

      const effectiveFailedAttempts =
        user.lockedUntil && new Date(user.lockedUntil) <= now
          ? 0
          : user.failedLoginAttempts || 0;

      const passwordMatches = await bcrypt.compare(password, user.passwordHash);
      if (!passwordMatches) {
        const nextFailed = effectiveFailedAttempts + 1;
        const shouldLock = nextFailed >= env.AUTH_MAX_FAILED_ATTEMPTS;
        const lockedUntil = shouldLock
          ? new Date(now.getTime() + env.AUTH_LOCKOUT_MINUTES * 60 * 1000)
          : null;

        await db.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: user.id },
            data: {
              failedLoginAttempts: nextFailed,
              lockedUntil,
            },
          });

          await tx.loginHistory.create({
            data: {
              userId: user.id,
              email,
              success: false,
              failureReason: shouldLock ? "ACCOUNT_LOCKED" : "INVALID_CREDENTIALS",
              ipAddress,
              userAgent,
            },
          });

          if (shouldLock) {
            await AuditService.log(
              "USER_LOCKED",
              user,
              { type: "USER", id: user.id },
              { failedAttempts: nextFailed, lockedUntil: lockedUntil.toISOString() },
              ipAddress,
              userAgent,
              { tx }
            );
          } else {
            await AuditService.log(
              "USER_LOGIN_FAILED",
              user,
              { type: "USER", id: user.id },
              { email, failedAttempts: nextFailed, reason: "INVALID_CREDENTIALS" },
              ipAddress,
              userAgent,
              { tx }
            );
          }
        });

        if (shouldLock) {
          return res.fail(
            `Account locked after ${env.AUTH_MAX_FAILED_ATTEMPTS} failed login attempts. Try again in ${env.AUTH_LOCKOUT_MINUTES} minutes.`,
            423
          );
        }

        return res.fail("Invalid email or password.", 401);
      }

      const rawRefreshToken = crypto.randomBytes(48).toString("hex");
      const tokenHash = sha256(rawRefreshToken);
      const refreshExpiresAt = new Date(
        now.getTime() + env.JWT_REFRESH_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000
      );

      const { updatedUser, session } = await db.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: 0,
            lockedUntil: null,
            lastLoginAt: now,
          },
        });

        const createdSession = await tx.refreshToken.create({
          data: {
            tokenHash,
            userId: user.id,
            expiresAt: refreshExpiresAt,
            ipAddress,
            userAgent,
          },
        });

        await tx.loginHistory.create({
          data: {
            userId: user.id,
            email,
            success: true,
            ipAddress,
            userAgent,
          },
        });

        await AuditService.log(
          "USER_LOGIN",
          user,
          { type: "USER", id: user.id },
          { role: user.role },
          ipAddress,
          userAgent,
          { tx }
        );

        return { updatedUser: updated, session: createdSession };
      });

      const accessToken = signAccessToken(updatedUser, session.id);

      return res.success({
        accessToken,
        refreshToken: rawRefreshToken,
        expiresIn: env.JWT_ACCESS_EXPIRES_IN,
        user: sanitizeUser(updatedUser),
        permissions: getPermissionsForRole(updatedUser.role),
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/refresh ──────────────────────────────────────────────────
  router.post("/refresh", async (req, res, next) => {
    try {
      const parsed = refreshSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const tokenHash = sha256(parsed.data.refreshToken);
      const existing = await db.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !existing ||
        existing.revokedAt !== null ||
        new Date(existing.expiresAt) <= new Date() ||
        !existing.user ||
        !existing.user.isActive
      ) {
        return res.fail("Invalid or expired refresh token.", 401);
      }

      const now = new Date();
      const newRawRefreshToken = crypto.randomBytes(48).toString("hex");
      const newTokenHash = sha256(newRawRefreshToken);
      const newExpiresAt = new Date(
        now.getTime() + env.JWT_REFRESH_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000
      );

      const newSession = await db.$transaction(async (tx) => {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now },
        });

        return tx.refreshToken.create({
          data: {
            tokenHash: newTokenHash,
            userId: existing.user.id,
            expiresAt: newExpiresAt,
            ipAddress: getClientIp(req),
            userAgent: req.headers["user-agent"] || null,
          },
        });
      });

      const accessToken = signAccessToken(existing.user, newSession.id);

      return res.success({
        accessToken,
        refreshToken: newRawRefreshToken,
        expiresIn: env.JWT_ACCESS_EXPIRES_IN,
        user: sanitizeUser(existing.user),
        permissions: getPermissionsForRole(existing.user.role),
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/logout ───────────────────────────────────────────────────
  router.post("/logout", authMiddleware, async (req, res, next) => {
    try {
      const parsed = logoutSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      const now = new Date();
      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"] || null;

      await db.$transaction(async (tx) => {
        if (req.user.sessionId) {
          await tx.refreshToken.updateMany({
            where: {
              id: req.user.sessionId,
              userId: req.user.id,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
        }

        if (parsed.data?.refreshToken) {
          await tx.refreshToken.updateMany({
            where: {
              tokenHash: sha256(parsed.data.refreshToken),
              userId: req.user.id,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
        }

        await AuditService.log(
          "USER_LOGOUT",
          req.user,
          { type: "USER", id: req.user.id },
          null,
          ipAddress,
          userAgent,
          { tx }
        );
      });

      return res.success({ message: "Signed out successfully." });
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/auth/me ────────────────────────────────────────────────────────
  router.get("/me", authMiddleware, (req, res) => {
    return res.success({
      user: sanitizeUser(req.user),
      permissions: req.user.permissions,
    });
  });

  // ── GET /api/auth/login-history ─────────────────────────────────────────────
  router.get("/login-history", authMiddleware, async (req, res, next) => {
    try {
      const canViewAll = req.user.role === "ADMIN" || req.user.role === "AUDITOR";
      const where = canViewAll ? {} : { userId: req.user.id };

      const history = await db.loginHistory.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 50,
      });

      return res.success({ history });
    } catch (err) {
      return next(err);
    }
  });

  // ── PATCH /api/auth/users/:id/role ──────────────────────────────────────────
  const roleChangeSchema = z.object({
    role: z.enum([
      "ADMIN",
      "INVESTIGATING_OFFICER",
      "POLICE_OFFICER",
      "EVIDENCE_CUSTODIAN",
      "FORENSIC_OFFICER",
      "PROSECUTOR",
      "COURT_OFFICER",
      "AUDITOR",
    ]),
  });

  router.patch(
    "/users/:id/role",
    authMiddleware,
    requireRole("ADMIN"),
    async (req, res, next) => {
      try {
        const parsed = roleChangeSchema.safeParse(req.body);
        if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

        const existing = await db.user.findUnique({ where: { id: req.params.id } });
        if (!existing) return res.fail("User not found.", 404);

        const updated = await db.$transaction(async (tx) => {
          const user = await tx.user.update({
            where: { id: existing.id },
            data: { role: parsed.data.role },
          });

          await AuditService.log(
            "PERMISSION_CHANGED",
            req.user,
            { type: "USER", id: existing.id },
            {
              targetUserId: existing.id,
              previousRole: existing.role,
              newRole: parsed.data.role,
            },
            getClientIp(req),
            req.headers["user-agent"] || null,
            { tx }
          );

          return user;
        });

        return res.success({ user: sanitizeUser(updated) });
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}

const router = createAuthRouter();
router.createAuthRouter = createAuthRouter;
router.createLoginRateLimiter = createLoginRateLimiter;

module.exports = router;
