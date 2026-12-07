/**
 * middleware/auth.js — Real JWT Authentication, RBAC & Case Access Middleware
 *
 * Reads access tokens from httpOnly cookies (cg_access_token) first,
 * falling back to Authorization: Bearer <token> for programmatic API clients.
 */

const jwt = require("jsonwebtoken");
const env = require("../config/env");
const prisma = require("../config/database");
const { getPermissionsForRole, hasPermission } = require("../config/permissions");
const { ACCESS_COOKIE_NAME } = require("../utils/cookies");

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  badgeNumber: true,
  department: true,
  isActive: true,
  mfaEnabled: true,
  publicKey: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
};

/**
 * Strip sensitive credential fields and derive safe UI fields.
 * @param {object|null} user
 * @returns {object|null}
 */
function sanitizeUser(user) {
  if (!user) return null;
  const initials = (user.name || user.email || "CG")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    badgeNumber: user.badgeNumber || null,
    department: user.department || null,
    isActive: user.isActive,
    mfaEnabled: Boolean(user.mfaEnabled),
    publicKey: user.publicKey || null,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    avatarInitials: initials || "CG",
  };
}

/**
 * Sign a short-lived HS256 JWT access token.
 * @param {object} user
 * @param {string} [sessionId]
 * @returns {string}
 */
function signAccessToken(user, sessionId) {
  const payload = {
    sub: user.id,
    role: user.role,
    ...(sessionId ? { sid: sessionId } : {}),
  };

  return jwt.sign(payload, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  });
}

/**
 * Sign a short-lived MFA challenge token (5m) before full login completion.
 * @param {object} user
 * @returns {string}
 */
function signMfaChallengeToken(user) {
  return jwt.sign(
    { sub: user.id, purpose: "mfa_challenge" },
    env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "5m" }
  );
}

/**
 * Verify an MFA challenge token and return decoded claims.
 * @param {string} token
 * @returns {object}
 */
function verifyMfaChallengeToken(token) {
  const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
  if (decoded.purpose !== "mfa_challenge" || !decoded.sub) {
    throw new Error("Invalid MFA challenge token.");
  }
  return decoded;
}

function extractAccessToken(req) {
  const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
  if (cookieToken && typeof cookieToken === "string") {
    return cookieToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

/**
 * Factory for authenticate middleware (supports injecting a mock DB in unit tests).
 */
function createAuthenticate(db = prisma) {
  return async function authenticate(req, res, next) {
    try {
      const token = extractAccessToken(req);
      if (!token) {
        return res.fail("Authentication required.", 401);
      }

      let decoded;
      try {
        decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
      } catch (err) {
        if (err.name === "TokenExpiredError") {
          return res.fail("Access token expired.", 401);
        }
        return res.fail("Invalid authentication token.", 401);
      }

      if (decoded.purpose === "mfa_challenge") {
        return res.fail("MFA verification required before accessing resources.", 401);
      }

      const user = await db.user.findUnique({
        where: { id: decoded.sub },
        select: SAFE_USER_SELECT,
      });

      if (!user || !user.isActive) {
        return res.fail("Account not found or inactive.", 401);
      }

      if (decoded.sid && db.refreshToken) {
        const session = await db.refreshToken.findUnique({
          where: { id: decoded.sid },
          select: { id: true, userId: true, revokedAt: true, expiresAt: true },
        });

        if (
          !session ||
          session.userId !== user.id ||
          session.revokedAt !== null ||
          new Date(session.expiresAt) <= new Date()
        ) {
          return res.fail("Session has been revoked or expired.", 401);
        }
      }

      req.user = {
        ...sanitizeUser(user),
        permissions: getPermissionsForRole(user.role),
        sessionId: decoded.sid || null,
      };

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const authenticate = createAuthenticate(prisma);

/**
 * requireRole — role-based access control guard.
 * @param {...string} roles - Allowed UserRole values
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.fail("Authentication required.", 401);
    }
    if (!roles.includes(req.user.role)) {
      return res.fail("You do not have permission to perform this action.", 403);
    }
    return next();
  };
}

/**
 * authorize — alias of requireRole for backwards compatibility.
 */
const authorize = requireRole;

/**
 * requirePermission — permission-matrix guard.
 * @param {string} permission
 */
function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.fail("Authentication required.", 401);
    }
    if (!hasPermission(req.user.role, permission)) {
      return res.fail(`You do not have permission to perform this action (${permission}).`, 403);
    }
    return next();
  };
}

/**
 * Factory for requireCaseAccess middleware using CaseAssignment.
 */
function createRequireCaseAccess(db = prisma, options = {}) {
  const { allowAdmin = true, allowAuditorRead = true, allowCreator = true } = options;

  return async function requireCaseAccess(req, res, next) {
    try {
      if (!req.user) {
        return res.fail("Authentication required.", 401);
      }

      const caseId =
        req.params?.caseId ||
        req.params?.id ||
        req.body?.caseId ||
        req.query?.caseId;

      if (!caseId || typeof caseId !== "string") {
        return res.fail("Case ID is required.", 400);
      }

      const targetCase = await db.case.findUnique({
        where: { id: caseId },
        select: { id: true, createdById: true },
      });

      if (!targetCase) {
        return res.fail("Case not found.", 404);
      }

      if (allowAdmin && req.user.role === "ADMIN") {
        req.caseRecord = targetCase;
        return next();
      }

      const isReadMethod = ["GET", "HEAD"].includes(req.method.toUpperCase());
      if (allowAuditorRead && req.user.role === "AUDITOR" && isReadMethod) {
        req.caseRecord = targetCase;
        return next();
      }

      if (allowCreator && targetCase.createdById === req.user.id) {
        req.caseRecord = targetCase;
        return next();
      }

      const assignment = await db.caseAssignment.findFirst({
        where: {
          caseId,
          userId: req.user.id,
          removedAt: null,
        },
        select: { id: true, roleOnCase: true },
      });

      if (!assignment) {
        return res.fail("You do not have access to this case.", 403);
      }

      req.caseRecord = targetCase;
      req.caseAssignment = assignment;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const requireCaseAccess = createRequireCaseAccess(prisma);

module.exports = {
  SAFE_USER_SELECT,
  sanitizeUser,
  signAccessToken,
  signMfaChallengeToken,
  verifyMfaChallengeToken,
  createAuthenticate,
  authenticate,
  requireRole,
  authorize,
  requirePermission,
  createRequireCaseAccess,
  requireCaseAccess,
};
