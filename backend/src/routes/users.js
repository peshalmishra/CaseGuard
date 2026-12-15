/**
 * routes/users.js — Admin User Management Routes (ADMIN Only)
 *
 * Endpoints:
 *   GET    /api/users                    — List users (filtered, paginated, safe fields only)
 *   POST   /api/users                    — Create user with bcrypt hash + ECDSA P-256 keypair
 *   GET    /api/users/:id                — Get single user (safe fields only)
 *   PUT    /api/users/:id                — Edit user profile, role, or active status
 *   PATCH  /api/users/:id/status         — Activate or deactivate user (revokes sessions on deactivate)
 *   DELETE /api/users/:id                — Soft-deactivate user
 *   POST   /api/users/:id/reset-password — Admin-initiated password reset
 */

const express = require("express");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const prisma = require("../config/database");
const {
  SAFE_USER_SELECT,
  authenticate,
  createAuthenticate,
  requireRole,
  sanitizeUser,
} = require("../middleware/auth");
const { generateEncryptedKeyPair } = require("../utils/keys");
const { AuditService } = require("../services/auditService");

const USER_ROLES = [
  "ADMIN",
  "INVESTIGATING_OFFICER",
  "POLICE_OFFICER",
  "EVIDENCE_CUSTODIAN",
  "FORENSIC_OFFICER",
  "PROSECUTOR",
  "COURT_OFFICER",
  "AUDITOR",
];

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(USER_ROLES).optional(),
  isActive: z.enum(["true", "false"]).optional(),
  q: z.string().trim().optional(),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(120),
  email: z.string().trim().email("Valid email address is required."),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
  role: z.enum(USER_ROLES),
  badgeNumber: z.string().trim().max(40).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional(),
  role: z.enum(USER_ROLES).optional(),
  badgeNumber: z.string().trim().max(40).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  isActive: z.boolean().optional(),
});

const statusSchema = z.object({
  isActive: z.boolean(),
});

const adminResetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
});

const uuidParamSchema = z.string().uuid("Invalid user ID UUID.");

function formatZodError(error) {
  return error.issues.map((issue) => issue.message).join(" ");
}

function createUsersRouter({ db = prisma, authMiddleware = null } = {}) {
  const router = express.Router();
  const effectiveAuth =
    authMiddleware || (db === prisma ? authenticate : createAuthenticate(db));

  router.use(effectiveAuth);
  router.use(requireRole("ADMIN"));

  // ── GET /api/users ──────────────────────────────────────────────────────────
  router.get("/", async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const { page, limit, role, isActive, q } = parsed.data;
      const filters = [];
      if (role) filters.push({ role });
      if (isActive !== undefined) filters.push({ isActive: isActive === "true" });
      if (q) {
        filters.push({
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { badgeNumber: { contains: q, mode: "insensitive" } },
            { department: { contains: q, mode: "insensitive" } },
          ],
        });
      }

      const where = filters.length > 0 ? { AND: filters } : {};
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        db.user.findMany({
          where,
          select: SAFE_USER_SELECT,
          orderBy: [{ createdAt: "desc" }],
          skip,
          take: limit,
        }),
        db.user.count({ where }),
      ]);

      return res.success({
        items: items.map(sanitizeUser),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/users ─────────────────────────────────────────────────────────
  router.post("/", async (req, res, next) => {
    try {
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const email = parsed.data.email.toLowerCase();
      const existingEmail = await db.user.findUnique({ where: { email } });
      if (existingEmail) {
        return res.fail("A user with this email already exists.", 409);
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      const { publicKey, encryptedPrivateKey } = generateEncryptedKeyPair();

      const created = await db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: parsed.data.name,
            email,
            passwordHash,
            role: parsed.data.role,
            badgeNumber: parsed.data.badgeNumber || null,
            department: parsed.data.department || null,
            isActive: parsed.data.isActive,
            mfaEnabled: false,
            publicKey,
            encryptedPrivateKey,
          },
          select: SAFE_USER_SELECT,
        });

        await AuditService.log(
          "USER_CREATED",
          req.user,
          { type: "USER", id: user.id },
          { role: user.role, email: user.email },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );

        return user;
      });

      return res.success({ user: sanitizeUser(created) }, 201);
    } catch (err) {
      return next(err);
    }
  });

  // ── GET /api/users/:id ──────────────────────────────────────────────────────
  router.get("/:id", async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const user = await db.user.findUnique({
        where: { id: req.params.id },
        select: SAFE_USER_SELECT,
      });

      if (!user) return res.fail("User not found.", 404);
      return res.success({ user: sanitizeUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  // ── PUT /api/users/:id ──────────────────────────────────────────────────────
  router.put("/:id", async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = updateUserSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.user.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("User not found.", 404);

      if (existing.id === req.user.id) {
        if (parsed.data.isActive === false) {
          return res.fail("Administrators cannot deactivate their own account.", 422);
        }
        if (parsed.data.role && parsed.data.role !== "ADMIN") {
          return res.fail("Administrators cannot remove their own ADMIN role.", 422);
        }
      }

      const data = { ...parsed.data };
      if (data.email) data.email = data.email.toLowerCase();

      const updated = await db.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: existing.id },
          data,
          select: SAFE_USER_SELECT,
        });

        if (data.isActive === false) {
          await tx.refreshToken.updateMany({
            where: { userId: existing.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        if (data.role && data.role !== existing.role) {
          await AuditService.log(
            "PERMISSION_CHANGED",
            req.user,
            { type: "USER", id: existing.id },
            { targetUserId: existing.id, previousRole: existing.role, newRole: data.role },
            req.ip || null,
            req.headers["user-agent"] || null,
            { tx }
          );
        } else {
          await AuditService.log(
            "USER_UPDATED",
            req.user,
            { type: "USER", id: existing.id },
            { updatedFields: Object.keys(parsed.data) },
            req.ip || null,
            req.headers["user-agent"] || null,
            { tx }
          );
        }

        return user;
      });

      return res.success({ user: sanitizeUser(updated) });
    } catch (err) {
      return next(err);
    }
  });

  // ── PATCH /api/users/:id/status ─────────────────────────────────────────────
  router.patch("/:id/status", async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = statusSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.user.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("User not found.", 404);

      if (existing.id === req.user.id && parsed.data.isActive === false) {
        return res.fail("Administrators cannot deactivate their own account.", 422);
      }

      const updated = await db.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: existing.id },
          data: { isActive: parsed.data.isActive },
          select: SAFE_USER_SELECT,
        });

        if (!parsed.data.isActive) {
          await tx.refreshToken.updateMany({
            where: { userId: existing.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        await AuditService.log(
          parsed.data.isActive ? "USER_REACTIVATED" : "USER_DEACTIVATED",
          req.user,
          { type: "USER", id: existing.id },
          { targetUserId: existing.id, isActive: parsed.data.isActive },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );

        return user;
      });

      return res.success({ user: sanitizeUser(updated) });
    } catch (err) {
      return next(err);
    }
  });

  // ── DELETE /api/users/:id (Soft deactivate) ─────────────────────────────────
  router.delete("/:id", async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const existing = await db.user.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("User not found.", 404);

      if (existing.id === req.user.id) {
        return res.fail("Administrators cannot deactivate their own account.", 422);
      }

      const updated = await db.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: existing.id },
          data: { isActive: false },
          select: SAFE_USER_SELECT,
        });

        await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        await AuditService.log(
          "USER_DEACTIVATED",
          req.user,
          { type: "USER", id: existing.id },
          { targetUserId: existing.id },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );

        return user;
      });

      return res.success({ user: sanitizeUser(updated) });
    } catch (err) {
      return next(err);
    }
  });

  // ── POST /api/users/:id/reset-password ──────────────────────────────────────
  router.post("/:id/reset-password", async (req, res, next) => {
    try {
      const idCheck = uuidParamSchema.safeParse(req.params.id);
      if (!idCheck.success) return res.fail(formatZodError(idCheck.error), 400);

      const parsed = adminResetPasswordSchema.safeParse(req.body);
      if (!parsed.success) return res.fail(formatZodError(parsed.error), 400);

      const existing = await db.user.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.fail("User not found.", 404);

      const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });

        await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        await AuditService.log(
          "PASSWORD_RESET_BY_ADMIN",
          req.user,
          { type: "USER", id: existing.id },
          { targetUserId: existing.id },
          req.ip || null,
          req.headers["user-agent"] || null,
          { tx }
        );
      });

      return res.success({ message: "User password reset and sessions revoked." });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

const router = createUsersRouter();
router.createUsersRouter = createUsersRouter;

module.exports = router;
