const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const cookieParser = require("cookie-parser");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_users_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { createUsersRouter } = require("../src/routes/users");

const ADMIN = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "admin@caseguard.gov",
  name: "Elena Vance",
  role: "ADMIN",
  badgeNumber: "A-0001",
  department: "Admin",
  isActive: true,
  mfaEnabled: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const NON_ADMIN = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "investigator@caseguard.gov",
  name: "Marcus Vance",
  role: "INVESTIGATING_OFFICER",
  badgeNumber: "D-4412",
  department: "Major Crimes",
  isActive: true,
  mfaEnabled: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function createUsersMockDb() {
  const users = new Map([
    [ADMIN.id, { ...ADMIN, passwordHash: "hash" }],
    [NON_ADMIN.id, { ...NON_ADMIN, passwordHash: "hash" }],
  ]);
  const refreshTokens = [
    { id: "rt-1", userId: NON_ADMIN.id, revokedAt: null },
  ];
  const auditLogs = [];
  let seq = 1;
  let uuidNum = 30;

  const pickSafe = (u, select) => {
    if (!select) return { ...u };
    const out = {};
    for (const k of Object.keys(select)) if (select[k]) out[k] = u[k];
    return out;
  };

  const db = {
    user: {
      findUnique: async ({ where, select }) => {
        let found = null;
        if (where.id) found = users.get(where.id) || null;
        else if (where.email) {
          for (const u of users.values()) if (u.email === where.email) found = u;
        }
        return found ? pickSafe(found, select) : null;
      },
      findMany: async ({ select }) => [...users.values()].map((u) => pickSafe(u, select)),
      count: async () => users.size,
      create: async ({ data, select }) => {
        const rec = {
          id: `33333333-3333-4333-8333-${String(uuidNum++).padStart(12, "0")}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          lastLoginAt: null,
          ...data,
        };
        users.set(rec.id, rec);
        return pickSafe(rec, select);
      },
      update: async ({ where, data, select }) => {
        const u = users.get(where.id);
        Object.assign(u, data, { updatedAt: new Date() });
        return pickSafe(u, select);
      },
    },
    refreshToken: {
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const rt of refreshTokens) {
          if (rt.userId === where.userId && rt.revokedAt === null) {
            Object.assign(rt, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    auditLog: {
      findFirst: async () => (auditLogs.length ? auditLogs[auditLogs.length - 1] : null),
      create: async ({ data }) => {
        const rec = { id: `al-${seq}`, sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
    },
    $transaction: async (fn) => fn(db),
    _state: { users, refreshTokens, auditLogs },
  };

  return db;
}

async function startUsersServer(db) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(responseFormatter);
  const authMiddleware = createAuthenticate(db);
  app.use("/api/users", createUsersRouter({ db, authMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, reqPath, body = null, user = null) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const token = user ? signAccessToken(user) : null;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: reqPath,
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
          res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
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

test("User administration endpoints require ADMIN role (403 for non-admin)", async () => {
  const db = createUsersMockDb();
  const srv = await startUsersServer(db);
  try {
    const listDenied = await srv.request("GET", "/api/users", null, NON_ADMIN);
    assert.equal(listDenied.status, 403);

    const createDenied = await srv.request(
      "POST",
      "/api/users",
      {
        name: "New User",
        email: "new@caseguard.gov",
        password: "Password123!",
        role: "POLICE_OFFICER",
      },
      NON_ADMIN
    );
    assert.equal(createDenied.status, 403);
  } finally {
    await srv.close();
  }
});

test("Admin can list, create, edit, reset password, and deactivate users (preventing self-deactivation)", async () => {
  const db = createUsersMockDb();
  const srv = await startUsersServer(db);
  try {
    const listRes = await srv.request("GET", "/api/users", null, ADMIN);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.items.length, 2);

    const createRes = await srv.request(
      "POST",
      "/api/users",
      {
        name: "Claire Mercer",
        email: "claire@caseguard.gov",
        password: "TempPassword123!",
        role: "COURT_OFFICER",
        badgeNumber: "CT-9001",
      },
      ADMIN
    );
    assert.equal(createRes.status, 201);
    const createdId = createRes.body.data.user.id;
    assert.equal(createRes.body.data.user.passwordHash, undefined);
    assert.equal(createRes.body.data.user.encryptedPrivateKey, undefined);

    // Edit user role & name
    const editRes = await srv.request(
      "PUT",
      `/api/users/${createdId}`,
      { name: "Claire Mercer-Grant", role: "PROSECUTOR" },
      ADMIN
    );
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.data.user.role, "PROSECUTOR");

    // Admin cannot deactivate self
    const selfDeactivate = await srv.request(
      "PATCH",
      `/api/users/${ADMIN.id}/status`,
      { isActive: false },
      ADMIN
    );
    assert.equal(selfDeactivate.status, 422);

    // Admin resets password and deactivates another user (revokes sessions)
    const resetRes = await srv.request(
      "POST",
      `/api/users/${NON_ADMIN.id}/reset-password`,
      { newPassword: "AdminReset999!" },
      ADMIN
    );
    assert.equal(resetRes.status, 200);

    const deactivateRes = await srv.request(
      "PATCH",
      `/api/users/${NON_ADMIN.id}/status`,
      { isActive: false },
      ADMIN
    );
    assert.equal(deactivateRes.status, 200);
    assert.equal(deactivateRes.body.data.user.isActive, false);
    assert.ok(db._state.refreshTokens[0].revokedAt, "Active sessions must be revoked on deactivation");
  } finally {
    await srv.close();
  }
});
