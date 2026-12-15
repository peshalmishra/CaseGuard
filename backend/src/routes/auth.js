/**
 * routes/auth.js — Authentication, HttpOnly Cookie Sessions, Password Management & TOTP MFA
 *
 * Endpoints:
 *   POST /api/auth/login            — Validate credentials; issue httpOnly cookies or MFA challenge
 *   POST /api/auth/mfa/verify       — Complete login with 6-digit TOTP code + mfaToken
 *   POST /api/auth/mfa/setup        — Generate encrypted TOTP secret + otpauth URI
 *   POST /api/auth/mfa/enable       — Verify initial TOTP code and enable MFA
 *   POST /api/auth/mfa/disable      — Verify password + TOTP code and disable MFA
 *   POST /api/auth/refresh          — Rotate httpOnly refresh cookie and issue fresh access cookie
 *   POST /api/auth/logout           — Revoke session & clear httpOnly cookies
 *   GET  /api/auth/me               — Current authenticated user profile & permissions
 *   PUT  /api/auth/me/password      — Change own password
 *   POST /api/auth/forgot-password  — Generate one-time password reset token
 *   POST /api/auth/reset-password   — Consume password reset token & update password
 *   GET  /api/auth/login-history    — Recent login history
 *   PATCH /api/auth/users/:id/role  — Update user role (ADMIN only)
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
  signMfaChallengeToken,
  verifyMfaChallengeToken,
} = require("../middleware/auth");
const {
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  clearAuthCookies,
} = require("../utils/cookies");
const {
  generateTotpSecret,
  verifyTotpCode,
  buildOtpAuthUri,
  encryptMfaSecret,
  decryptMfaSecret,
} = require("../utils/totp");
const { sha256 } = require("../utils/hash");
const { generateEncryptedKeyPair, isEcdsaP256KeyPair } = require("../utils/keys");
const { AuditService } = require("../services/auditService");

const loginSchema = z.object({
  email: z.string().trim().email("Valid email address is required."),
  password: z.string().min(1, "Password is required."),
});

const mfaVerifySchema = z.object({
  mfaToken: z.string().min(1, "MFA challenge token is required."),
  code: z.string().trim().regex(/^\d{6}$/, "A 6-digit verification code is required."),
});

const mfaCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "A 6-digit verification code is required."),
});

const mfaDisableSchema = z.object({
  password: z.string().min(1, "Current password is required."),
  code: z.string().trim().regex(/^\d{6}$/, "A 6-digit verification code is required."),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email address is required."),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(10, "Valid reset token is required."),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
});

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
      return res.fail("Too many attempts. Please try again later.", 429);
    },
  });
}

async function issueAuthenticatedSession({
  db,
  res,
  user,
  ipAddress,
  userAgent,
  mfaVerified = false,
}) {
  const now = new Date();
  const rawRefreshToken = crypto.randomBytes(48).toString("hex");
  const tokenHash = sha256(rawRefreshToken);
  const refreshExpiresAt = new Date(
    now.getTime() + env.JWT_REFRESH_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000
  );

  const needsKeyPair = !isEcdsaP256KeyPair(user.publicKey, user.encryptedPrivateKey);
  const provisionedKeys = needsKeyPair ? generateEncryptedKeyPair() : null;

  const { updatedUser, session } = await db.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
        ...(provisionedKeys
          ? {
              publicKey: provisionedKeys.publicKey,
              encryptedPrivateKey: provisionedKeys.encryptedPrivateKey,
            }
          : {}),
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
        email: user.email,
        success: true,
        ipAddress,
        userAgent,
      },
    });

    await AuditService.log(
      "USER_LOGIN",
      user,
      { type: "USER", id: user.id },
      { role: user.role, mfaVerified },
      ipAddress,
      userAgent,
      { tx }
    );

    return { updatedUser: updated, session: createdSession };
  });

  const accessToken = signAccessToken(updatedUser, session.id);
  setAuthCookies(res, accessToken, rawRefreshToken);

  return res.success({
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    user: sanitizeUser(updatedUser),
    permissions: getPermissionsForRole(updatedUser.role),
  });
}

async function recordFailedLoginAttempt({
  db,
  user,
  email,
  ipAddress,
  userAgent,
  reason = "INVALID_CREDENTIALS",
}) {
  const now = new Date();
  const effectiveFailedAttempts =
    user.lockedUntil && new Date(user.lockedUntil) <= now
      ? 0
      : user.failedLoginAttempts || 0;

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
        failureReason: shouldLock ? "ACCOUNT_LOCKED" : reason,
        ipAddress,
        userAgent,
      },
    });

    await AuditService.log(
      shouldLock ? "USER_LOCKED" : "USER_LOGIN_FAILED",
      user,
      { type: "USER", id: user.id },
      {
        email,
        failedAttempts: nextFailed,
        reason: shouldLock ? "ACCOUNT_LOCKED" : reason,
        ...(lockedUntil ? { lockedUntil: lockedUntil.toISOString() } : {}),
      },
      ipAddress,
      userAgent,
      { tx }
    );
  });

  return { shouldLock };
}

function createAuthRouter({
  db = prisma,
  rateLimiter = createLoginRateLimiter(),
  onResetToken = null,
} = {}) {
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

      const user = await db.user.findUnique({ where: { email } });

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

      const passwordMatches = await bcrypt.compare(password, user.passwordHash);
      if (!passwordMatches) {
        const { shouldLock } = await recordFailedLoginAttempt({
          db,
          user,
          email,
          ipAddress,
          userAgent,
          reason: "INVALID_CREDENTIALS",
        });

        if (shouldLock) {
          return res.fail(
            `Account locked after ${env.AUTH_MAX_FAILED_ATTEMPTS} failed login attempts. Try again in ${env.AUTH_LOCKOUT_MINUTES} minutes.`,
            423
          );
        }
        return res.fail("Invalid email or password.", 401);
      }

      if (user.mfaEnabled && user.mfaSecret) {
        const mfaToken = signMfaChallengeToken(user);
        return res.success({
          mfaRequired: true,
          mfaToken,
        });
      }

      return issueAuthenticatedSession({
        db,
        res,
        user,
        ipAddress,
        userAgent,
        mfaVerified: false,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/mfa/verify ───────────────────────────────────────────────
  router.post("/mfa/verify", rateLimiter, async (req, res, next) => {
    try {
      const parsed = mfaVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.fail(formatZodError(parsed.error), 400);
      }

      let decoded;
      try {
        decoded = verifyMfaChallengeToken(parsed.data.mfaToken);
      } catch {
        return res.fail("Invalid or expired MFA verification session.", 401);
      }

      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"] || null;
      const user = await db.user.findUnique({ where: { id: decoded.sub } });

      if (!user || !user.isActive || !user.mfaEnabled || !user.mfaSecret) {
        return res.fail("MFA verification unavailable for this account.", 401);
      }

      const now = new Date();
      if (user.lockedUntil && new Date(user.lockedUntil) > now) {
        return res.fail(
          "Account is temporarily locked due to too many failed attempts. Try again later.",
          423
        );
      }

      let secret;
      try {
        secret = decryptMfaSecret(user.mfaSecret);
      } catch {
        return res.fail("Unable to verify MFA configuration.", 500);
      }

      if (!verifyTotpCode(secret, parsed.data.code)) {
        const { shouldLock } = await recordFailedLoginAttempt({
          db,
          user,
          email: user.email,
          ipAddress,
          userAgent,
          reason: "MFA_INVALID",
        });

        if (shouldLock) {
          return res.fail(
            `Account locked after ${env.AUTH_MAX_FAILED_ATTEMPTS} failed verification attempts.`,
            423
          );
        }
        return res.fail("Invalid 6-digit verification code.", 401);
      }

      return issueAuthenticatedSession({
        db,
        res,
        user,
        ipAddress,
        userAgent,
        mfaVerified: true,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/mfa/setup ────────────────────────────────────────────────
  router.post("/mfa/setup", authMiddleware, async (req, res, next) => {
    try {
      const user = await db.user.findUnique({ where: { id: req.user.id } });
      if (!user || !user.isActive) {
        return res.fail("Account not found.", 404);
      }
      if (user.mfaEnabled) {
        return res.fail("MFA is already enabled on this account.", 409);
      }

      const secret = generateTotpSecret();
      const encrypted = encryptMfaSecret(secret);
      const otpauthUri = buildOtpAuthUri({ email: user.email, secret });

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { mfaSecret: encrypted, mfaEnabled: false },
        });
        await AuditService.log(
          "MFA_SETUP_INITIATED",
          req.user,
          { type: "USER", id: req.user.id },
          null,
          getClientIp(req),
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({
        otpauthUri,
        manualEntryKey: secret,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/mfa/enable ───────────────────────────────────────────────
  router.post("/mfa/enable", authMiddleware, async (req, res, next) => {
    try {
      const parsed = mfaCodeSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const user = await db.user.findUnique({ where: { id: req.user.id } });
      if (!user || !user.mfaSecret) {
        return res.fail("Initiate MFA setup before enabling.", 400);
      }
      if (user.mfaEnabled) {
        return res.fail("MFA is already enabled.", 409);
      }

      const secret = decryptMfaSecret(user.mfaSecret);
      if (!verifyTotpCode(secret, parsed.data.code)) {
        return res.fail("Invalid 6-digit verification code.", 400);
      }

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { mfaEnabled: true },
        });
        await AuditService.log(
          "MFA_ENABLED",
          req.user,
          { type: "USER", id: req.user.id },
          null,
          getClientIp(req),
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({ mfaEnabled: true });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/mfa/disable ──────────────────────────────────────────────
  router.post("/mfa/disable", authMiddleware, async (req, res, next) => {
    try {
      const parsed = mfaDisableSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const user = await db.user.findUnique({ where: { id: req.user.id } });
      if (!user || !user.mfaEnabled || !user.mfaSecret) {
        return res.fail("MFA is not currently enabled.", 400);
      }

      const validPw = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!validPw) {
        return res.fail("Current password is incorrect.", 401);
      }

      const secret = decryptMfaSecret(user.mfaSecret);
      if (!verifyTotpCode(secret, parsed.data.code)) {
        return res.fail("Invalid 6-digit verification code.", 401);
      }

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { mfaEnabled: false, mfaSecret: null },
        });
        await AuditService.log(
          "MFA_DISABLED",
          req.user,
          { type: "USER", id: req.user.id },
          null,
          getClientIp(req),
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({ mfaEnabled: false });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/refresh ──────────────────────────────────────────────────
  router.post("/refresh", async (req, res, next) => {
    try {
      const rawRefreshToken =
        req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken || "";
      if (!rawRefreshToken || typeof rawRefreshToken !== "string") {
        clearAuthCookies(res);
        return res.fail("Refresh token is required.", 401);
      }

      const tokenHash = sha256(rawRefreshToken);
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
        clearAuthCookies(res);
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
      setAuthCookies(res, accessToken, newRawRefreshToken);

      return res.success({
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
      const now = new Date();
      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"] || null;
      const cookieRefresh = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;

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

        if (cookieRefresh && typeof cookieRefresh === "string") {
          await tx.refreshToken.updateMany({
            where: {
              tokenHash: sha256(cookieRefresh),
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

      clearAuthCookies(res);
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

  // ── PUT /api/auth/me/password ───────────────────────────────────────────────
  router.put("/me/password", authMiddleware, async (req, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const { currentPassword, newPassword } = parsed.data;
      if (currentPassword === newPassword) {
        return res.fail("New password must differ from current password.", 400);
      }

      const user = await db.user.findUnique({ where: { id: req.user.id } });
      if (!user || !user.isActive) {
        return res.fail("Account not found.", 404);
      }

      const matches = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!matches) {
        return res.fail("Current password is incorrect.", 401);
      }

      const newHash = await bcrypt.hash(newPassword, 10);
      const now = new Date();

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { passwordHash: newHash },
        });

        await tx.refreshToken.updateMany({
          where: {
            userId: user.id,
            revokedAt: null,
            ...(req.user.sessionId ? { id: { not: req.user.sessionId } } : {}),
          },
          data: { revokedAt: now },
        });

        await AuditService.log(
          "PASSWORD_CHANGED",
          req.user,
          { type: "USER", id: req.user.id },
          null,
          getClientIp(req),
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({ message: "Password updated successfully." });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/forgot-password ──────────────────────────────────────────
  router.post("/forgot-password", rateLimiter, async (req, res, next) => {
    try {
      const parsed = forgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const email = parsed.data.email.toLowerCase();
      const user = await db.user.findUnique({ where: { email } });

      if (user && user.isActive) {
        const rawResetToken = crypto.randomBytes(32).toString("hex");
        const tokenHash = sha256(rawResetToken);
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

        await db.$transaction(async (tx) => {
          await tx.passwordResetToken.create({
            data: {
              tokenHash,
              userId: user.id,
              expiresAt,
            },
          });

          await AuditService.log(
            "PASSWORD_RESET_REQUESTED",
            user,
            { type: "USER", id: user.id },
            { email },
            getClientIp(req),
            req.headers["user-agent"] || null,
            { tx }
          );
        });

        if (typeof onResetToken === "function") {
          await onResetToken({ email, resetToken: rawResetToken, expiresAt });
        }
      }

      return res.success({
        message:
          "If an account with that email exists, password reset instructions have been generated.",
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/auth/reset-password ───────────────────────────────────────────
  router.post("/reset-password", rateLimiter, async (req, res, next) => {
    try {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const tokenHash = sha256(parsed.data.token);
      const resetRecord = await db.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      const now = new Date();
      if (
        !resetRecord ||
        resetRecord.usedAt !== null ||
        new Date(resetRecord.expiresAt) <= now ||
        !resetRecord.user ||
        !resetRecord.user.isActive
      ) {
        return res.fail("Invalid or expired password reset token.", 400);
      }

      const newHash = await bcrypt.hash(parsed.data.newPassword, 10);

      await db.$transaction(async (tx) => {
        await tx.passwordResetToken.update({
          where: { id: resetRecord.id },
          data: { usedAt: now },
        });

        await tx.user.update({
          where: { id: resetRecord.user.id },
          data: {
            passwordHash: newHash,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });

        await tx.refreshToken.updateMany({
          where: { userId: resetRecord.user.id, revokedAt: null },
          data: { revokedAt: now },
        });

        await AuditService.log(
          "PASSWORD_RESET",
          resetRecord.user,
          { type: "USER", id: resetRecord.user.id },
          null,
          getClientIp(req),
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({ message: "Password has been reset successfully." });
    } catch (err) {
      return next(err);
    }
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
