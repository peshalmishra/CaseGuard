const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_audit_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { AuditService } = require("../src/services/auditService");
const { createAuditRouter } = require("../src/routes/audit");
const { GENESIS_HASH } = require("../src/utils/hash");

const USERS = {
  auditor: {
    id: "44444444-4444-4444-8444-444444444444",
    email: "auditor@caseguard.gov",
    name: "Victor Hale",
    role: "AUDITOR",
    badgeNumber: "AU-9901",
    isActive: true,
    mfaEnabled: false,
  },
  admin: {
    id: "55555555-5555-4555-8555-555555555555",
    email: "admin@caseguard.gov",
    name: "Elena Vance",
    role: "ADMIN",
    badgeNumber: "A-0001",
    isActive: true,
    mfaEnabled: false,
  },
  inv: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "investigator@caseguard.gov",
    name: "Marcus Vance",
    role: "INVESTIGATING_OFFICER",
    badgeNumber: "D-4412",
    isActive: true,
    mfaEnabled: false,
  },
};

function createAuditMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const rows = [];
  let seq = 1;
  let idNum = 1;

  const db = {
    user: {
      findUnique: async ({ where, select }) => {
        const u = users.get(where.id) || null;
        if (!u) return null;
        if (!select) return { ...u };
        const out = {};
        for (const k of Object.keys(select)) if (select[k]) out[k] = u[k];
        return out;
      },
    },
    auditLog: {
      findFirst: async ({ orderBy } = {}) => {
        if (rows.length === 0) return null;
        if (orderBy?.sequence === "desc") return { ...rows[rows.length - 1] };
        return { ...rows[0] };
      },
      create: async ({ data }) => {
        // Artificial micro-delay to expose race conditions if locking were absent
        await new Promise((r) => setTimeout(r, 1));
        const rec = {
          id: `audit-${idNum++}`,
          sequence: seq++,
          userId: null,
          caseId: null,
          metadata: null,
          ipAddress: null,
          userAgent: null,
          ...data,
        };
        rows.push(rec);
        return { ...rec };
      },
      findMany: async ({ where, orderBy, skip = 0, take } = {}) => {
        let list = [...rows];
        if (where?.AND) {
          for (const cond of where.AND) {
            if (cond.action?.contains) {
              const term = cond.action.contains.toLowerCase();
              list = list.filter((r) => r.action.toLowerCase().includes(term));
            }
            if (cond.entityType?.equals) {
              const et = cond.entityType.equals.toLowerCase();
              list = list.filter((r) => r.entityType.toLowerCase() === et);
            }
          }
        }
        if (orderBy?.sequence === "asc") {
          list.sort((a, b) => a.sequence - b.sequence);
        } else if (orderBy?.sequence === "desc") {
          list.sort((a, b) => b.sequence - a.sequence);
        }
        const sliced = take !== undefined ? list.slice(skip, skip + take) : list.slice(skip);
        return sliced.map((r) => ({
          ...r,
          user: r.userId ? users.get(r.userId) || null : null,
          case: null,
        }));
      },
      count: async ({ where } = {}) => {
        const all = await db.auditLog.findMany({ where });
        return all.length;
      },
    },
    $transaction: async (fn) => fn(db),
    _rows: rows,
  };

  return db;
}

async function startAuditServer(db) {
  const app = express();
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  app.use("/api/audit", createAuditRouter({ db, authMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, reqPath, user = null) =>
    new Promise((resolve, reject) => {
      const token = user ? signAccessToken(user) : null;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: reqPath,
          method,
          headers: {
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
      req.end();
    });

  return {
    request,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("AuditService.log builds valid hash chain, strips secrets, and verifies chain", async () => {
  const db = createAuditMockDb();

  await AuditService.log(
    "USER_LOGIN",
    USERS.inv,
    { type: "USER", id: USERS.inv.id },
    { password: "secret", passwordHash: "hash", role: "INVESTIGATING_OFFICER" },
    "127.0.0.1",
    "test-agent",
    { db }
  );
  await AuditService.log(
    "DOCUMENT_UPLOADED",
    USERS.inv,
    { type: "DOCUMENT", id: "doc-1", caseId: "case-1" },
    { title: "Ballistics Report" },
    "127.0.0.1",
    "test-agent",
    { db }
  );
  await AuditService.log(
    "EVIDENCE_TRANSFERRED",
    USERS.inv,
    { type: "EVIDENCE", id: "ev-1", caseId: "case-1" },
    { reason: "Vault intake" },
    "127.0.0.1",
    "test-agent",
    { db }
  );

  assert.equal(db._rows.length, 3);
  assert.equal(db._rows[0].prevHash, GENESIS_HASH);
  assert.equal(db._rows[1].prevHash, db._rows[0].entryHash);
  assert.equal(db._rows[2].prevHash, db._rows[1].entryHash);

  // Sensitive fields stripped
  assert.equal(db._rows[0].metadata.password, undefined);
  assert.equal(db._rows[0].metadata.passwordHash, undefined);
  assert.equal(db._rows[0].metadata.role, "INVESTIGATING_OFFICER");

  const verification = await AuditService.verifyChain(db);
  assert.equal(verification.valid, true);
  assert.equal(verification.totalEntries, 3);
  assert.equal(verification.verifiedCount, 3);
});

test("Audit chain verification detects direct DB row modification and reports first broken link", async () => {
  const db = createAuditMockDb();
  const srv = await startAuditServer(db);

  try {
    await AuditService.log("USER_LOGIN", USERS.admin, { type: "USER", id: USERS.admin.id }, null, "10.0.0.1", "ua", { db });
    await AuditService.log("DOCUMENT_VIEWED", USERS.inv, { type: "DOCUMENT", id: "doc-2" }, { title: "Original" }, "10.0.0.1", "ua", { db });
    await AuditService.log("DOCUMENT_SHARED", USERS.inv, { type: "DOCUMENT", id: "doc-2" }, { recipientEmail: "p@caseguard.gov" }, "10.0.0.1", "ua", { db });

    // Edit row #2 directly in DB without recomputing entryHash
    db._rows[1].metadata = { title: "Tampered Title" };

    const res = await srv.request("GET", "/api/audit/verify-chain", USERS.auditor);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.valid, false);
    assert.equal(res.body.data.brokenAtIndex, 1);
    assert.equal(res.body.data.brokenSequence, 2);
    assert.equal(res.body.data.brokenEntryId, db._rows[1].id);
  } finally {
    await srv.close();
  }
});

test("AuditService.log serializes concurrent writes so no two entries chain to the same prevHash", async () => {
  const db = createAuditMockDb();

  await Promise.all(
    Array.from({ length: 15 }, (_, idx) =>
      AuditService.log(
        "CONCURRENT_EVENT",
        USERS.inv,
        { type: "CASE", id: `case-${idx}` },
        { index: idx },
        "127.0.0.1",
        "concurrency-test",
        { db }
      )
    )
  );

  assert.equal(db._rows.length, 15);
  const prevHashes = new Set(db._rows.map((r) => r.prevHash));
  assert.equal(prevHashes.size, 15, "Every concurrent entry must have a unique prevHash");

  const verification = await AuditService.verifyChain(db);
  assert.equal(verification.valid, true);
  assert.equal(verification.verifiedCount, 15);
});

test("GET /api/audit and /api/audit/verify-chain enforce Auditor/Admin only (403 for others)", async () => {
  const db = createAuditMockDb();
  await AuditService.log("USER_LOGIN", USERS.inv, { type: "USER", id: USERS.inv.id }, null, null, null, { db });

  const srv = await startAuditServer(db);
  try {
    const invAudit = await srv.request("GET", "/api/audit", USERS.inv);
    assert.equal(invAudit.status, 403);

    const invVerify = await srv.request("GET", "/api/audit/verify-chain", USERS.inv);
    assert.equal(invVerify.status, 403);

    const audAudit = await srv.request("GET", "/api/audit?action=USER_LOGIN", USERS.auditor);
    assert.equal(audAudit.status, 200);
    assert.equal(audAudit.body.data.items.length, 1);

    const adminVerify = await srv.request("GET", "/api/audit/verify-chain", USERS.admin);
    assert.equal(adminVerify.status, 200);
    assert.equal(adminVerify.body.data.valid, true);
  } finally {
    await srv.close();
  }
});
