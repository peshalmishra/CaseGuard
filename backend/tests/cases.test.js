const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_cases_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const {
  createCasesRouter,
  isValidStatusTransition,
} = require("../src/routes/cases");
const { createDashboardRouter } = require("../src/routes/dashboard");

const USERS = {
  inv: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "investigator@caseguard.gov",
    name: "Marcus Vance",
    role: "INVESTIGATING_OFFICER",
    badgeNumber: "D-4412",
    department: "Major Crimes",
    isActive: true,
    mfaEnabled: false,
  },
  pros: {
    id: "22222222-2222-4222-8222-222222222222",
    email: "prosecutor@caseguard.gov",
    name: "Arthur Pendelton",
    role: "PROSECUTOR",
    badgeNumber: "DA-7710",
    department: "District Attorney",
    isActive: true,
    mfaEnabled: false,
  },
  forensic: {
    id: "33333333-3333-4333-8333-333333333333",
    email: "forensics@caseguard.gov",
    name: "Dr. Elena Rostova",
    role: "FORENSIC_OFFICER",
    badgeNumber: "F-5509",
    department: "Forensics Lab",
    isActive: true,
    mfaEnabled: false,
  },
  auditor: {
    id: "44444444-4444-4444-8444-444444444444",
    email: "auditor@caseguard.gov",
    name: "Victor Hale",
    role: "AUDITOR",
    badgeNumber: "AU-9901",
    department: "Compliance",
    isActive: true,
    mfaEnabled: false,
  },
};

function createCasesMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const cases = new Map();
  const assignments = [];
  const documents = [];
  const evidence = [];
  const auditLogs = [];
  let seq = 1;
  let uuidCounter = 10;

  const nextUuid = () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(uuidCounter++).padStart(12, "0")}`;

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
      findMany: async () => [...users.values()],
    },
    case: {
      create: async ({ data }) => {
        const rec = {
          id: nextUuid(),
          closedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        cases.set(rec.id, rec);
        return { ...rec, createdBy: users.get(rec.createdById) };
      },
      findUnique: async ({ where, include }) => {
        const c = cases.get(where.id) || null;
        if (!c) return null;
        const result = { ...c };
        if (include?.createdBy) result.createdBy = users.get(c.createdById);
        if (include?.assignments) {
          result.assignments = assignments
            .filter((a) => a.caseId === c.id && a.removedAt === null)
            .map((a) => ({ ...a, user: users.get(a.userId) }));
        }
        if (include?.documents) {
          result.documents = documents.filter((d) => d.caseId === c.id);
        }
        if (include?.evidence) {
          result.evidence = evidence.filter((e) => e.caseId === c.id);
        }
        return result;
      },
      findMany: async () => {
        return [...cases.values()].map((c) => ({
          ...c,
          createdBy: users.get(c.createdById),
          assignments: assignments
            .filter((a) => a.caseId === c.id && a.removedAt === null)
            .map((a) => ({ ...a, user: users.get(a.userId) })),
          _count: {
            documents: documents.filter((d) => d.caseId === c.id).length,
            evidence: evidence.filter((e) => e.caseId === c.id).length,
          },
        }));
      },
      count: async () => cases.size,
      update: async ({ where, data }) => {
        const c = cases.get(where.id);
        if (!c) throw new Error("Case not found");
        Object.assign(c, data, { updatedAt: new Date() });
        return { ...c, createdBy: users.get(c.createdById) };
      },
    },
    caseAssignment: {
      create: async ({ data }) => {
        const rec = { id: nextUuid(), assignedAt: new Date(), removedAt: null, ...data };
        assignments.push(rec);
        return { ...rec, user: users.get(rec.userId) };
      },
      upsert: async ({ where, update, create }) => {
        const idx = assignments.findIndex(
          (a) =>
            a.caseId === where.caseId_userId.caseId &&
            a.userId === where.caseId_userId.userId
        );
        if (idx >= 0) {
          Object.assign(assignments[idx], update);
          return { ...assignments[idx], user: users.get(assignments[idx].userId) };
        }
        const rec = { id: nextUuid(), assignedAt: new Date(), removedAt: null, ...create };
        assignments.push(rec);
        return { ...rec, user: users.get(rec.userId) };
      },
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
      findMany: async ({ where }) => {
        return assignments
          .filter(
            (a) =>
              a.caseId === where.caseId &&
              (where.removedAt === null ? a.removedAt === null : true)
          )
          .map((a) => ({ ...a, user: users.get(a.userId) }));
      },
      update: async ({ where, data }) => {
        const rec = assignments.find((a) => a.id === where.id);
        Object.assign(rec, data);
        return { ...rec };
      },
    },
    document: {
      findMany: async ({ where }) => documents.filter((d) => d.caseId === where.caseId),
      count: async () => documents.length,
    },
    evidence: {
      findMany: async ({ where }) => evidence.filter((e) => e.caseId === where.caseId),
      count: async () => evidence.length,
    },
    alert: {
      count: async () => 1,
    },
    auditLog: {
      findFirst: async () => (auditLogs.length ? auditLogs[auditLogs.length - 1] : null),
      create: async ({ data }) => {
        const rec = { id: nextUuid(), sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
      findMany: async ({ where }) => {
        const list = where?.caseId
          ? auditLogs.filter((l) => l.caseId === where.caseId)
          : [...auditLogs];
        return list.map((l) => ({
          ...l,
          user: users.get(l.userId) || null,
          case: l.caseId ? cases.get(l.caseId) || null : null,
        }));
      },
      count: async () => auditLogs.length,
    },
    $transaction: async (fn) => fn(db),
    _state: { cases, assignments, documents, evidence, auditLogs },
  };

  return db;
}

async function createCasesTestServer(db) {
  const app = express();
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  app.use("/api/cases", createCasesRouter({ db, authMiddleware }));
  app.use("/api/dashboard", createDashboardRouter({ db, authMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, path, body = null, user = null) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const token = user ? signAccessToken(user) : null;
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

test("Case status transition helper enforces valid lifecycle graph", () => {
  assert.equal(isValidStatusTransition("OPEN", "UNDER_INVESTIGATION"), true);
  assert.equal(isValidStatusTransition("UNDER_INVESTIGATION", "PROSECUTION_READY"), true);
  assert.equal(isValidStatusTransition("PROSECUTION_READY", "IN_COURT"), true);
  assert.equal(isValidStatusTransition("IN_COURT", "CLOSED"), true);
  assert.equal(isValidStatusTransition("OPEN", "IN_COURT"), false);
  assert.equal(isValidStatusTransition("ARCHIVED", "OPEN"), false);
});

test("Case authorization: enforces RBAC and CaseAssignment across roles", async () => {
  const db = createCasesMockDb();
  const srv = await createCasesTestServer(db);
  try {
    // Investigator creates a case
    const createRes = await srv.request(
      "POST",
      "/api/cases",
      {
        title: "Metro Vault Burglary",
        crimeType: "Burglary",
        priority: "HIGH",
      },
      USERS.inv
    );
    assert.equal(createRes.status, 201);
    const caseId = createRes.body.data.case.id;

    // Auditor cannot create, modify, transition, assign, or delete -> 403
    const audCreate = await srv.request(
      "POST",
      "/api/cases",
      { title: "Blocked", crimeType: "Theft" },
      USERS.auditor
    );
    assert.equal(audCreate.status, 403);

    const audStatus = await srv.request(
      "PATCH",
      `/api/cases/${caseId}/status`,
      { status: "UNDER_INVESTIGATION" },
      USERS.auditor
    );
    assert.equal(audStatus.status, 403);

    const audArchive = await srv.request("DELETE", `/api/cases/${caseId}`, null, USERS.auditor);
    assert.equal(audArchive.status, 403);

    // Auditor CAN view case
    const audView = await srv.request("GET", `/api/cases/${caseId}`, null, USERS.auditor);
    assert.equal(audView.status, 200);

    // Unassigned forensic officer is denied -> 403
    const unassignedView = await srv.request("GET", `/api/cases/${caseId}`, null, USERS.forensic);
    assert.equal(unassignedView.status, 403);

    // Investigator assigns forensic officer and prosecutor
    const assignForensic = await srv.request(
      "POST",
      `/api/cases/${caseId}/assignments`,
      { userId: USERS.forensic.id, roleOnCase: "FORENSIC_LEAD" },
      USERS.inv
    );
    assert.equal(assignForensic.status, 201);

    const assignPros = await srv.request(
      "POST",
      `/api/cases/${caseId}/assignments`,
      { userId: USERS.pros.id, roleOnCase: "ASSIGNED_PROSECUTOR" },
      USERS.inv
    );
    assert.equal(assignPros.status, 201);

    // Now forensic officer can view -> 200
    const assignedView = await srv.request("GET", `/api/cases/${caseId}`, null, USERS.forensic);
    assert.equal(assignedView.status, 200);

    // Assigned prosecutor still cannot modify/transition status -> 403
    const prosStatus = await srv.request(
      "PATCH",
      `/api/cases/${caseId}/status`,
      { status: "UNDER_INVESTIGATION" },
      USERS.pros
    );
    assert.equal(prosStatus.status, 403);

    // Unassign forensic officer -> access revoked (403)
    const unassignRes = await srv.request(
      "DELETE",
      `/api/cases/${caseId}/assignments/${USERS.forensic.id}`,
      null,
      USERS.inv
    );
    assert.equal(unassignRes.status, 200);

    const revokedView = await srv.request("GET", `/api/cases/${caseId}`, null, USERS.forensic);
    assert.equal(revokedView.status, 403);
  } finally {
    await srv.close();
  }
});

test("Case status transitions, timeline derivation, and dashboard stats work end-to-end", async () => {
  const db = createCasesMockDb();
  const srv = await createCasesTestServer(db);
  try {
    const createRes = await srv.request(
      "POST",
      "/api/cases",
      { title: "Harbor Wire Fraud", crimeType: "Financial Fraud", priority: "CRITICAL" },
      USERS.inv
    );
    const caseId = createRes.body.data.case.id;

    // Invalid jump OPEN -> IN_COURT rejected with 422
    const invalidJump = await srv.request(
      "PATCH",
      `/api/cases/${caseId}/status`,
      { status: "IN_COURT" },
      USERS.inv
    );
    assert.equal(invalidJump.status, 422);

    // Valid progression: OPEN -> UNDER_INVESTIGATION -> PROSECUTION_READY -> IN_COURT -> CLOSED
    for (const status of ["UNDER_INVESTIGATION", "PROSECUTION_READY", "IN_COURT", "CLOSED"]) {
      const tr = await srv.request(
        "PATCH",
        `/api/cases/${caseId}/status`,
        { status, reason: `Advancing to ${status}` },
        USERS.inv
      );
      assert.equal(tr.status, 200);
      assert.equal(tr.body.data.case.status, status);
    }

    assert.ok(db._state.cases.get(caseId).closedAt);

    // Timeline reflects creation + 4 transitions
    const timelineRes = await srv.request("GET", `/api/cases/${caseId}/timeline`, null, USERS.inv);
    assert.equal(timelineRes.status, 200);
    assert.equal(timelineRes.body.data.timeline.length, 5);

    // Dashboard stats reflect closed case (activeCases = 0, auditEvents24h = 5)
    const statsRes = await srv.request("GET", "/api/dashboard/stats", null, USERS.inv);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.data.counts.totalCases, 1);
    assert.equal(statsRes.body.data.counts.activeCases, 0);
    assert.equal(statsRes.body.data.counts.auditEvents24h, 5);
  } finally {
    await srv.close();
  }
});
