const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_unit_tests_only";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthRouter, createLoginRateLimiter } = require("../src/routes/auth");
const {
  createAuthenticate,
  requireRole,
  requirePermission,
  createRequireCaseAccess,
} = require("../src/middleware/auth");
const { hasPermission } = require("../src/config/permissions");
const { generateTotpCode } = require("../src/utils/totp");

function createMockDb(initialUsers = [], initialCases = [], initialAssignments = []) {
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const refreshTokens = new Map();
  const passwordResetTokens = new Map();
  const loginHistory = [];
  const auditLogs = [];
  const cases = new Map(initialCases.map((c) => [c.id, { ...c }]));
  const assignments = [...initialAssignments];
  let seq = 1;
  let idCounter = 1;

  const db = {
    user: {
      findUnique: async ({ where, select }) => {
        let found = null;
        if (where.id) found = users.get(where.id) || null;
        else if (where.email) {
          for (const u of users.values()) {
            if (u.email === where.email) {
              found = u;
              break;
            }
          }
        }
        if (!found) return null;
        if (!select) return { ...found };
        const picked = {};
        for (const k of Object.keys(select)) {
          if (select[k]) picked[k] = found[k];
        }
        return picked;
      },
      update: async ({ where, data }) => {
        const u = users.get(where.id);
        if (!u) throw new Error("User not found");
        Object.assign(u, data, { updatedAt: new Date() });
        return { ...u };
      },
    },
    refreshToken: {
      create: async ({ data }) => {
        const record = { id: `sess-${idCounter++}`, revokedAt: null, createdAt: new Date(), ...data };
        refreshTokens.set(record.id, record);
        return { ...record };
      },
      findUnique: async ({ where, select, include }) => {
        let found = null;
        if (where.id) found = refreshTokens.get(where.id) || null;
        else if (where.tokenHash) {
          for (const rt of refreshTokens.values()) {
            if (rt.tokenHash === where.tokenHash) {
              found = rt;
              break;
            }
          }
        }
        if (!found) return null;
        const result = select
          ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, found[k]]))
          : { ...found };
        if (include?.user) {
          result.user = { ...(users.get(found.userId) || {}) };
        }
        return result;
      },
      update: async ({ where, data }) => {
        const rt = refreshTokens.get(where.id);
        Object.assign(rt, data);
        return { ...rt };
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const rt of refreshTokens.values()) {
          const matchId = where.id?.not ? rt.id !== where.id.not : where.id ? rt.id === where.id : true;
          const matchHash = where.tokenHash ? rt.tokenHash === where.tokenHash : true;
          const matchUser = where.userId ? rt.userId === where.userId : true;
          const matchRevoked = where.revokedAt === null ? rt.revokedAt === null : true;
          if (matchId && matchHash && matchUser && matchRevoked) {
            Object.assign(rt, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    passwordResetToken: {
      create: async ({ data }) => {
        const rec = { id: `prt-${idCounter++}`, usedAt: null, createdAt: new Date(), ...data };
        passwordResetTokens.set(rec.tokenHash, rec);
        return { ...rec };
      },
      findUnique: async ({ where, include }) => {
        const found = passwordResetTokens.get(where.tokenHash) || null;
        if (!found) return null;
        const out = { ...found };
        if (include?.user) out.user = { ...(users.get(found.userId) || {}) };
        return out;
      },
      update: async ({ where, data }) => {
        for (const rec of passwordResetTokens.values()) {
          if (rec.id === where.id) {
            Object.assign(rec, data);
            return { ...rec };
          }
        }
        throw new Error("Reset token not found");
      },
    },
    loginHistory: {
      create: async ({ data }) => {
        const rec = { id: `lh-${idCounter++}`, createdAt: new Date(), ...data };
        loginHistory.push(rec);
        return rec;
      },
      findMany: async ({ where }) => {
        return loginHistory.filter((item) => (!where?.userId ? true : item.userId === where.userId));
      },
    },
    auditLog: {
      findFirst: async () => (auditLogs.length ? auditLogs[auditLogs.length - 1] : null),
      create: async ({ data }) => {
        const rec = { id: `al-${idCounter++}`, sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
    },
    case: {
      findUnique: async ({ where }) => cases.get(where.id) || null,
    },
    caseAssignment: {
      findFirst: async ({ where }) =>
        assignments.find(
          (a) =>
            a.caseId === where.caseId &&
            a.userId === where.userId &&
            (where.removedAt === null ? a.removedAt === null : true)
        ) || null,
    },
    $transaction: async (fn) => fn(db),
    _state: { users, refreshTokens, passwordResetTokens, loginHistory, auditLogs },
  };

  return db;
}

function extractCookies(setCookieHeaders = []) {
  const jar = {};
  for (const header of setCookieHeaders) {
    const [pair] = header.split(";");
    const eqIdx = pair.indexOf("=");
    if (eqIdx > 0) {
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      jar[name] = value;
    }
  }
  return jar;
}

function formatCookieHeader(jar) {
  return Object.entries(jar)
    .filter(([, val]) => Boolean(val))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function createTestApp(db, { rateLimitOptions = { max: 50, windowMs: 60000 }, onResetToken = null } = {}) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  const caseAccessMiddleware = createRequireCaseAccess(db);

  app.use(
    "/api/auth",
    createAuthRouter({
      db,
      rateLimiter: createLoginRateLimiter(rateLimitOptions),
      onResetToken,
    })
  );

  app.get("/api/test/admin-only", authMiddleware, requireRole("ADMIN"), (req, res) =>
    res.success({ ok: true })
  );

  app.put(
    "/api/test/documents/:id",
    authMiddleware,
    requirePermission("document:modify"),
    (req, res) => res.success({ modified: true })
  );

  app.post(
    "/api/test/documents",
    authMiddleware,
    requirePermission("document:upload"),
    (req, res) => res.success({ uploaded: true }, 201)
  );

  app.get(
    "/api/test/cases/:id",
    authMiddleware,
    requirePermission("case:view"),
    caseAccessMiddleware,
    (req, res) => res.success({ caseId: req.params.id })
  );

  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, path, body = null, cookies = null) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const cookieHeader =
        typeof cookies === "string" ? cookies : cookies ? formatCookieHeader(cookies) : "";
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path,
          method,
          headers: {
            "Content-Type": "application/json",
            ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
        },
        (res) => {
          let raw = "";
          res.on("data", (c) => (raw += c));
          res.on("end", () => {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              cookies: extractCookies(res.headers["set-cookie"] || []),
              body: JSON.parse(raw),
            });
          });
        }
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });

  return {
    request,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("Login sets httpOnly cookies (never exposing tokens in JSON), /me, /refresh, and /logout work", async () => {
  const passwordHash = await bcrypt.hash("CorrectPass123!", 10);
  const db = createMockDb([
    {
      id: "u-inv-1",
      email: "investigator@caseguard.gov",
      name: "Marcus Vance",
      role: "INVESTIGATING_OFFICER",
      badgeNumber: "D-4412",
      department: "Major Crimes",
      passwordHash,
      mfaSecret: "secret-should-not-leak",
      encryptedPrivateKey: "priv-should-not-leak",
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  const srv = await createTestApp(db);
  try {
    const loginRes = await srv.request("POST", "/api/auth/login", {
      email: "investigator@caseguard.gov",
      password: "CorrectPass123!",
    });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.success, true);
    assert.equal(loginRes.body.data.accessToken, undefined, "Access token must be in httpOnly cookie, not JSON");
    assert.equal(loginRes.body.data.refreshToken, undefined, "Refresh token must be in httpOnly cookie, not JSON");

    const setCookies = loginRes.headers["set-cookie"] || [];
    assert.ok(setCookies.some((c) => c.startsWith("cg_access_token=") && c.includes("HttpOnly")));
    assert.ok(setCookies.some((c) => c.startsWith("cg_refresh_token=") && c.includes("HttpOnly")));

    assert.equal(loginRes.body.data.user.role, "INVESTIGATING_OFFICER");
    assert.equal(loginRes.body.data.user.passwordHash, undefined);
    assert.equal(loginRes.body.data.user.mfaSecret, undefined);
    assert.equal(loginRes.body.data.user.encryptedPrivateKey, undefined);

    const meRes = await srv.request("GET", "/api/auth/me", null, loginRes.cookies);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.user.email, "investigator@caseguard.gov");

    // Refresh cookie rotation works
    const refreshRes = await srv.request("POST", "/api/auth/refresh", {}, loginRes.cookies);
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.cookies.cg_access_token);
    assert.notEqual(refreshRes.cookies.cg_refresh_token, loginRes.cookies.cg_refresh_token);

    // Logout revokes session & clears cookies
    const logoutRes = await srv.request("POST", "/api/auth/logout", {}, refreshRes.cookies);
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await srv.request("GET", "/api/auth/me", null, refreshRes.cookies);
    assert.equal(meAfterLogout.status, 401);
  } finally {
    await srv.close();
  }
});

test("TOTP MFA setup, enable, login challenge + verify, and disable flow work end-to-end", async () => {
  const passwordHash = await bcrypt.hash("MfaPass123!", 10);
  const db = createMockDb([
    {
      id: "u-mfa-1",
      email: "forensics@caseguard.gov",
      name: "Dr. Elena Rostova",
      role: "FORENSIC_OFFICER",
      passwordHash,
      isActive: true,
      mfaEnabled: false,
      mfaSecret: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  const srv = await createTestApp(db);
  try {
    const login1 = await srv.request("POST", "/api/auth/login", {
      email: "forensics@caseguard.gov",
      password: "MfaPass123!",
    });
    assert.equal(login1.status, 200);

    // Setup MFA
    const setupRes = await srv.request("POST", "/api/auth/mfa/setup", {}, login1.cookies);
    assert.equal(setupRes.status, 200);
    const secret = setupRes.body.data.manualEntryKey;
    assert.ok(secret);
    assert.ok(setupRes.body.data.otpauthUri.startsWith("otpauth://totp/"));

    // Enable MFA with valid 6-digit TOTP code
    const code = generateTotpCode(secret);
    const enableRes = await srv.request("POST", "/api/auth/mfa/enable", { code }, login1.cookies);
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.body.data.mfaEnabled, true);

    // Subsequent login returns MFA challenge (no cookies yet)
    const loginChallenge = await srv.request("POST", "/api/auth/login", {
      email: "forensics@caseguard.gov",
      password: "MfaPass123!",
    });
    assert.equal(loginChallenge.status, 200);
    assert.equal(loginChallenge.body.data.mfaRequired, true);
    assert.ok(loginChallenge.body.data.mfaToken);
    assert.equal(loginChallenge.cookies.cg_access_token, undefined);

    // Invalid TOTP code fails with 401
    const badMfa = await srv.request("POST", "/api/auth/mfa/verify", {
      mfaToken: loginChallenge.body.data.mfaToken,
      code: "000000",
    });
    assert.equal(badMfa.status, 401);

    // Valid TOTP code completes login and sets httpOnly cookies
    const validCode = generateTotpCode(secret);
    const verifyRes = await srv.request("POST", "/api/auth/mfa/verify", {
      mfaToken: loginChallenge.body.data.mfaToken,
      code: validCode,
    });
    assert.equal(verifyRes.status, 200);
    assert.ok(verifyRes.cookies.cg_access_token);
    assert.equal(verifyRes.body.data.user.mfaEnabled, true);

    // Disable MFA
    const disableRes = await srv.request(
      "POST",
      "/api/auth/mfa/disable",
      { password: "MfaPass123!", code: generateTotpCode(secret) },
      verifyRes.cookies
    );
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.body.data.mfaEnabled, false);
  } finally {
    await srv.close();
  }
});

test("Self-service password change and forgot/reset password flows work and revoke old sessions", async () => {
  const passwordHash = await bcrypt.hash("OldPass123!", 10);
  const db = createMockDb([
    {
      id: "u-pw-1",
      email: "officer@caseguard.gov",
      name: "James Kelly",
      role: "POLICE_OFFICER",
      passwordHash,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  let capturedToken = null;
  const srv = await createTestApp(db, {
    onResetToken: ({ resetToken }) => {
      capturedToken = resetToken;
    },
  });

  try {
    const loginRes = await srv.request("POST", "/api/auth/login", {
      email: "officer@caseguard.gov",
      password: "OldPass123!",
    });
    assert.equal(loginRes.status, 200);

    // Wrong current password rejected
    const badChange = await srv.request(
      "PUT",
      "/api/auth/me/password",
      { currentPassword: "Wrong", newPassword: "NewPass123!" },
      loginRes.cookies
    );
    assert.equal(badChange.status, 401);

    // Valid password change succeeds
    const okChange = await srv.request(
      "PUT",
      "/api/auth/me/password",
      { currentPassword: "OldPass123!", newPassword: "NewPass123!" },
      loginRes.cookies
    );
    assert.equal(okChange.status, 200);

    // Forgot password generates reset token without leaking it in HTTP response
    const forgotRes = await srv.request("POST", "/api/auth/forgot-password", {
      email: "officer@caseguard.gov",
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(forgotRes.body.data.token, undefined);
    assert.ok(capturedToken);

    // Reset password consumes token and revokes active session
    const resetRes = await srv.request("POST", "/api/auth/reset-password", {
      token: capturedToken,
      newPassword: "ResetPass456!",
    });
    assert.equal(resetRes.status, 200);

    const oldSessionMe = await srv.request("GET", "/api/auth/me", null, loginRes.cookies);
    assert.equal(oldSessionMe.status, 401);

    const loginWithReset = await srv.request("POST", "/api/auth/login", {
      email: "officer@caseguard.gov",
      password: "ResetPass456!",
    });
    assert.equal(loginWithReset.status, 200);
  } finally {
    await srv.close();
  }
});

test("Login fails with 401 and locks account after 5 consecutive failed attempts (423)", async () => {
  const passwordHash = await bcrypt.hash("CorrectPass123!", 10);
  const db = createMockDb([
    {
      id: "u-aud-1",
      email: "auditor@caseguard.gov",
      name: "Victor Hale",
      role: "AUDITOR",
      passwordHash,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  const srv = await createTestApp(db);
  try {
    for (let i = 1; i <= 4; i += 1) {
      const failRes = await srv.request("POST", "/api/auth/login", {
        email: "auditor@caseguard.gov",
        password: "WrongPassword",
      });
      assert.equal(failRes.status, 401, `Attempt ${i} should return 401`);
    }

    const lockRes = await srv.request("POST", "/api/auth/login", {
      email: "auditor@caseguard.gov",
      password: "WrongPassword",
    });
    assert.equal(lockRes.status, 423);

    const whileLockedRes = await srv.request("POST", "/api/auth/login", {
      email: "auditor@caseguard.gov",
      password: "CorrectPass123!",
    });
    assert.equal(whileLockedRes.status, 423);
    assert.equal(db._state.loginHistory.length, 6);
    assert.equal(db._state.loginHistory[5].failureReason, "ACCOUNT_LOCKED");
  } finally {
    await srv.close();
  }
});

test("Login endpoint enforces rate limit and returns 429", async () => {
  const db = createMockDb([]);
  const srv = await createTestApp(db, { rateLimitOptions: { max: 2, windowMs: 60000 } });
  try {
    const r1 = await srv.request("POST", "/api/auth/login", { email: "x@caseguard.gov", password: "123" });
    const r2 = await srv.request("POST", "/api/auth/login", { email: "x@caseguard.gov", password: "123" });
    const r3 = await srv.request("POST", "/api/auth/login", { email: "x@caseguard.gov", password: "123" });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);
    assert.equal(r3.body.success, false);
  } finally {
    await srv.close();
  }
});

test("RBAC permission matrix and route middleware return 403 on unauthorized role actions", async () => {
  assert.equal(hasPermission("INVESTIGATING_OFFICER", "case:delete"), true);
  assert.equal(hasPermission("FORENSIC_OFFICER", "document:modify"), true);
  assert.equal(hasPermission("FORENSIC_OFFICER", "case:delete"), false);
  assert.equal(hasPermission("PROSECUTOR", "document:share"), true);
  assert.equal(hasPermission("PROSECUTOR", "document:modify"), false);
  assert.equal(hasPermission("PROSECUTOR", "evidence:modify"), false);
  assert.equal(hasPermission("AUDITOR", "evidence:verify"), true);
  assert.equal(hasPermission("AUDITOR", "document:upload"), false);
  assert.equal(hasPermission("AUDITOR", "document:modify"), false);

  const passwordHash = await bcrypt.hash("Pass123!", 10);
  const db = createMockDb(
    [
      {
        id: "u-pros",
        email: "prosecutor@caseguard.gov",
        name: "Arthur Pendelton",
        role: "PROSECUTOR",
        passwordHash,
        isActive: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: "u-aud",
        email: "auditor@caseguard.gov",
        name: "Victor Hale",
        role: "AUDITOR",
        passwordHash,
        isActive: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    [{ id: "case-1", createdById: "u-inv" }],
    [{ caseId: "case-1", userId: "u-pros", roleOnCase: "ASSIGNED_PROSECUTOR", removedAt: null }]
  );

  const srv = await createTestApp(db);
  try {
    const prosLogin = await srv.request("POST", "/api/auth/login", {
      email: "prosecutor@caseguard.gov",
      password: "Pass123!",
    });

    const audLogin = await srv.request("POST", "/api/auth/login", {
      email: "auditor@caseguard.gov",
      password: "Pass123!",
    });

    const prosUpload = await srv.request("POST", "/api/test/documents", {}, prosLogin.cookies);
    assert.equal(prosUpload.status, 201);

    const prosModify = await srv.request("PUT", "/api/test/documents/d1", {}, prosLogin.cookies);
    assert.equal(prosModify.status, 403);

    const audUpload = await srv.request("POST", "/api/test/documents", {}, audLogin.cookies);
    assert.equal(audUpload.status, 403);

    const audAdmin = await srv.request("GET", "/api/test/admin-only", null, audLogin.cookies);
    assert.equal(audAdmin.status, 403);

    const assignedCase = await srv.request("GET", "/api/test/cases/case-1", null, prosLogin.cookies);
    assert.equal(assignedCase.status, 200);

    db._state.users.get("u-pros").role = "FORENSIC_OFFICER";
    db.case.findUnique = async ({ where }) =>
      where.id === "case-2" ? { id: "case-2", createdById: "other" } : { id: "case-1", createdById: "u-inv" };
    const unassignedCase = await srv.request("GET", "/api/test/cases/case-2", null, prosLogin.cookies);
    assert.equal(unassignedCase.status, 403);
  } finally {
    await srv.close();
  }
});
