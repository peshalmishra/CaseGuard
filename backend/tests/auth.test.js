const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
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

function createMockDb(initialUsers = [], initialCases = [], initialAssignments = []) {
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const refreshTokens = new Map();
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
          const matchId = where.id ? rt.id === where.id : true;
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
      findFirst: async () => {
        return auditLogs.length ? auditLogs[auditLogs.length - 1] : null;
      },
      create: async ({ data }) => {
        const rec = { id: `al-${idCounter++}`, sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
    },
    case: {
      findUnique: async ({ where }) => {
        return cases.get(where.id) || null;
      },
    },
    caseAssignment: {
      findFirst: async ({ where }) => {
        return (
          assignments.find(
            (a) =>
              a.caseId === where.caseId &&
              a.userId === where.userId &&
              (where.removedAt === null ? a.removedAt === null : true)
          ) || null
        );
      },
    },
    $transaction: async (fn) => fn(db),
    _state: { users, refreshTokens, loginHistory, auditLogs },
  };

  return db;
}

async function createTestApp(db, rateLimitOptions = { max: 50, windowMs: 60000 }) {
  const app = express();
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  const caseAccessMiddleware = createRequireCaseAccess(db);

  app.use(
    "/api/auth",
    createAuthRouter({
      db,
      rateLimiter: createLoginRateLimiter(rateLimitOptions),
    })
  );

  app.get(
    "/api/test/admin-only",
    authMiddleware,
    requireRole("ADMIN"),
    (req, res) => res.success({ ok: true })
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

  const request = (method, path, body = null, token = null) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path,
          method,
          headers: {
            "Content-Type": "application/json",
            ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        },
        (res) => {
          let raw = "";
          res.on("data", (c) => (raw += c));
          res.on("end", () => {
            resolve({ status: res.statusCode, body: JSON.parse(raw) });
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

test("Login succeeds with valid credentials, returns safe user + JWT, and /me + /logout work", async () => {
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
    assert.ok(loginRes.body.data.accessToken);
    assert.ok(loginRes.body.data.refreshToken);
    assert.equal(loginRes.body.data.user.role, "INVESTIGATING_OFFICER");
    assert.equal(loginRes.body.data.user.passwordHash, undefined);
    assert.equal(loginRes.body.data.user.mfaSecret, undefined);
    assert.equal(loginRes.body.data.user.encryptedPrivateKey, undefined);
    assert.equal(db._state.loginHistory.length, 1);
    assert.equal(db._state.loginHistory[0].success, true);

    const meRes = await srv.request("GET", "/api/auth/me", null, loginRes.body.data.accessToken);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.user.email, "investigator@caseguard.gov");

    // Refresh token rotation works
    const refreshRes = await srv.request("POST", "/api/auth/refresh", {
      refreshToken: loginRes.body.data.refreshToken,
    });
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.body.data.accessToken);
    assert.notEqual(refreshRes.body.data.refreshToken, loginRes.body.data.refreshToken);

    // Logout revokes active session
    const logoutRes = await srv.request("POST", "/api/auth/logout", {}, refreshRes.body.data.accessToken);
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await srv.request(
      "GET",
      "/api/auth/me",
      null,
      refreshRes.body.data.accessToken
    );
    assert.equal(meAfterLogout.status, 401);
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

    // 5th failed attempt triggers lockout (423)
    const lockRes = await srv.request("POST", "/api/auth/login", {
      email: "auditor@caseguard.gov",
      password: "WrongPassword",
    });
    assert.equal(lockRes.status, 423);

    // Even valid password is rejected while locked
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
  const srv = await createTestApp(db, { max: 2, windowMs: 60000 });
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
  // Matrix invariants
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
    const prosToken = prosLogin.body.data.accessToken;

    const audLogin = await srv.request("POST", "/api/auth/login", {
      email: "auditor@caseguard.gov",
      password: "Pass123!",
    });
    const audToken = audLogin.body.data.accessToken;

    // Prosecutor can upload but cannot modify -> 403
    const prosUpload = await srv.request("POST", "/api/test/documents", {}, prosToken);
    assert.equal(prosUpload.status, 201);

    const prosModify = await srv.request("PUT", "/api/test/documents/d1", {}, prosToken);
    assert.equal(prosModify.status, 403);

    // Auditor cannot upload -> 403, cannot hit ADMIN route -> 403
    const audUpload = await srv.request("POST", "/api/test/documents", {}, audToken);
    assert.equal(audUpload.status, 403);

    const audAdmin = await srv.request("GET", "/api/test/admin-only", null, audToken);
    assert.equal(audAdmin.status, 403);

    // CaseAssignment access: assigned prosecutor gets 200; unassigned case returns 403
    const assignedCase = await srv.request("GET", "/api/test/cases/case-1", null, prosToken);
    assert.equal(assignedCase.status, 200);

    db._state.users.get("u-pros").role = "FORENSIC_OFFICER";
    db.case.findUnique = async ({ where }) =>
      where.id === "case-2" ? { id: "case-2", createdById: "other" } : { id: "case-1", createdById: "u-inv" };
    const unassignedCase = await srv.request("GET", "/api/test/cases/case-2", null, prosToken);
    assert.equal(unassignedCase.status, 403);
  } finally {
    await srv.close();
  }
});
