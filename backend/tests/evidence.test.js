const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const cookieParser = require("cookie-parser");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_evidence_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { createUploadMiddleware } = require("../src/middleware/upload");
const { LocalEncryptedStorage } = require("../src/services/storage/LocalEncryptedStorage");
const { createEvidenceRouter } = require("../src/routes/evidence");
const { GENESIS_HASH, sha256 } = require("../src/utils/hash");

const USERS = {
  inv: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "investigator@caseguard.gov",
    name: "Marcus Vance",
    role: "INVESTIGATING_OFFICER",
    badgeNumber: "D-4412",
    isActive: true,
    mfaEnabled: false,
  },
  custodian: {
    id: "22222222-2222-4222-8222-222222222222",
    email: "custodian@caseguard.gov",
    name: "Sarah Lin",
    role: "EVIDENCE_CUSTODIAN",
    badgeNumber: "E-2104",
    isActive: true,
    mfaEnabled: false,
  },
  auditor: {
    id: "44444444-4444-4444-8444-444444444444",
    email: "auditor@caseguard.gov",
    name: "Victor Hale",
    role: "AUDITOR",
    badgeNumber: "AU-9901",
    isActive: true,
    mfaEnabled: false,
  },
  unassigned: {
    id: "33333333-3333-4333-8333-333333333333",
    email: "forensics@caseguard.gov",
    name: "Dr. Elena Rostova",
    role: "FORENSIC_OFFICER",
    badgeNumber: "F-5509",
    isActive: true,
    mfaEnabled: false,
  },
};

function createEvidenceMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const caseId = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
  const cases = new Map([
    [caseId, { id: caseId, caseNumber: "CR-2026-0812", title: "Bank Robbery", createdById: USERS.inv.id }],
  ]);
  const assignments = [
    { caseId, userId: USERS.inv.id, roleOnCase: "LEAD_INVESTIGATOR", removedAt: null },
    { caseId, userId: USERS.custodian.id, roleOnCase: "EVIDENCE_CUSTODIAN", removedAt: null },
  ];
  const evidence = new Map();
  const transfers = [];
  const auditLogs = [];
  const alerts = [];
  let seq = 1;
  let idNum = 1;
  const nextId = () => `cccccccc-cccc-4ccc-8ccc-${String(idNum++).padStart(12, "0")}`;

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
    evidence: {
      create: async ({ data }) => {
        const rec = { createdAt: new Date(), updatedAt: new Date(), ...data };
        evidence.set(rec.id, rec);
        return {
          ...rec,
          case: cases.get(rec.caseId),
          collectedBy: users.get(rec.collectedById),
          currentCustodian: users.get(rec.currentCustodianId),
        };
      },
      findUnique: async ({ where, include }) => {
        const ev = evidence.get(where.id) || null;
        if (!ev) return null;
        const out = { ...ev };
        if (include?.case) out.case = cases.get(ev.caseId);
        if (include?.collectedBy) out.collectedBy = users.get(ev.collectedById);
        if (include?.currentCustodian) out.currentCustodian = users.get(ev.currentCustodianId);
        if (include?.transfers) {
          out.transfers = transfers
            .filter((t) => t.evidenceId === ev.id)
            .sort((a, b) => a.transferredAt - b.transferredAt)
            .map((t) => ({
              ...t,
              fromUser: users.get(t.fromUserId),
              toUser: users.get(t.toUserId),
            }));
        }
        return out;
      },
      findMany: async () =>
        [...evidence.values()].map((ev) => ({
          ...ev,
          case: cases.get(ev.caseId),
          collectedBy: users.get(ev.collectedById),
          currentCustodian: users.get(ev.currentCustodianId),
          _count: { transfers: transfers.filter((t) => t.evidenceId === ev.id).length },
        })),
      count: async () => evidence.size,
      update: async ({ where, data }) => {
        const ev = evidence.get(where.id);
        Object.assign(ev, data, { updatedAt: new Date() });
        return {
          ...ev,
          case: cases.get(ev.caseId),
          collectedBy: users.get(ev.collectedById),
          currentCustodian: users.get(ev.currentCustodianId),
        };
      },
    },
    evidenceTransfer: {
      findFirst: async ({ where, orderBy }) => {
        let list = transfers.filter((t) => t.evidenceId === where.evidenceId);
        if (orderBy?.transferredAt === "desc") {
          list = [...list].sort((a, b) => b.transferredAt - a.transferredAt);
        }
        return list[0] ? { ...list[0] } : null;
      },
      create: async ({ data }) => {
        const rec = { id: nextId(), ...data };
        transfers.push(rec);
        return {
          ...rec,
          fromUser: users.get(rec.fromUserId),
          toUser: users.get(rec.toUserId),
        };
      },
      findMany: async ({ where, orderBy }) => {
        const list = transfers.filter((t) => t.evidenceId === where.evidenceId);
        if (orderBy?.transferredAt === "asc") {
          list.sort((a, b) => a.transferredAt - b.transferredAt);
        }
        return list.map((t) => ({
          ...t,
          fromUser: users.get(t.fromUserId),
          toUser: users.get(t.toUserId),
        }));
      },
    },
    auditLog: {
      findFirst: async () => (auditLogs.length ? auditLogs[auditLogs.length - 1] : null),
      create: async ({ data }) => {
        const rec = { id: nextId(), sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
    },
    alert: {
      create: async ({ data }) => {
        const rec = { id: nextId(), createdAt: new Date(), ...data };
        alerts.push(rec);
        return rec;
      },
    },
    $transaction: async (fn) => fn(db),
    _state: { caseId, evidence, transfers, auditLogs, alerts },
  };

  return db;
}

function buildMultipart(fields, file) {
  const b = "----EvidenceTestBoundary123";
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`
      ),
      file.buffer,
      Buffer.from("\r\n")
    );
  }
  parts.push(Buffer.from(`--${b}--\r\n`));
  return { contentType: `multipart/form-data; boundary=${b}`, body: Buffer.concat(parts) };
}

async function startEvidenceServer(db, storage) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(responseFormatter);
  const authMiddleware = createAuthenticate(db);
  const uploadMiddleware = createUploadMiddleware({ maxSizeMb: 1 });
  app.use("/api/evidence", createEvidenceRouter({ db, storage, authMiddleware, uploadMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, reqPath, { body = null, contentType = "application/json", user = null } = {}) =>
    new Promise((resolve, reject) => {
      const token = user ? signAccessToken(user) : null;
      const buf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))) : null;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: reqPath,
          method,
          headers: {
            ...(buf ? { "Content-Type": contentType, "Content-Length": buf.length } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const rawBuf = Buffer.concat(chunks);
            const ct = res.headers["content-type"] || "";
            resolve({
              status: res.statusCode,
              body: ct.includes("application/json") ? JSON.parse(rawBuf.toString("utf8")) : rawBuf,
            });
          });
        }
      );
      req.on("error", reject);
      if (buf) req.write(buf);
      req.end();
    });

  return { request, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("Evidence registration, encrypted digital download, hash-chained custody transfers, and tamper detection", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-ev-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  const db = createEvidenceMockDb();
  const srv = await startEvidenceServer(db, storage);

  try {
    // Auditor cannot register evidence -> 403
    const audCreate = await srv.request("POST", "/api/evidence", {
      body: {
        caseId: db._state.caseId,
        title: "Blocked",
        description: "Should be denied",
        type: "PHYSICAL",
      },
      user: USERS.auditor,
    });
    assert.equal(audCreate.status, 403);

    // Investigator registers digital evidence with encrypted file
    const digitalBytes = Buffer.from("RAW-FORENSIC-LOG-IMAGE-001");
    const multi = buildMultipart(
      {
        caseId: db._state.caseId,
        title: "Bank CCTV DVR Image",
        description: "Bitwise forensic image of teller lobby DVR.",
        type: "DIGITAL",
        storageLocation: "Digital Forensics Cage #2",
      },
      { filename: "dvr-log.txt", mimeType: "text/plain", buffer: digitalBytes }
    );

    const regRes = await srv.request("POST", "/api/evidence", {
      body: multi.body,
      contentType: multi.contentType,
      user: USERS.inv,
    });
    assert.equal(regRes.status, 201);
    const evId = regRes.body.data.evidence.id;
    assert.equal(regRes.body.data.evidence.sha256Hash, sha256(digitalBytes));
    assert.equal(regRes.body.data.evidence.hasFile, true);

    // Unassigned user denied view -> 403
    const unassignedView = await srv.request("GET", `/api/evidence/${evId}`, {
      user: USERS.unassigned,
    });
    assert.equal(unassignedView.status, 403);

    // Download decrypts exact bytes
    const dlRes = await srv.request("GET", `/api/evidence/${evId}/download`, { user: USERS.inv });
    assert.equal(dlRes.status, 200);
    assert.deepEqual(dlRes.body, digitalBytes);

    // Append 2 custody transfers and verify chain linking
    const t1 = await srv.request("POST", `/api/evidence/${evId}/chain-of-custody`, {
      body: {
        toUserId: USERS.custodian.id,
        toLocation: "Central Vault Locker B-14",
        reason: "Vault intake",
        newStatus: "SECURED",
      },
      user: USERS.inv,
    });
    assert.equal(t1.status, 201);
    assert.equal(t1.body.data.transfer.prevHash, GENESIS_HASH);

    const t2 = await srv.request("POST", `/api/evidence/${evId}/chain-of-custody`, {
      body: {
        toUserId: USERS.inv.id,
        toLocation: "Review Room 3",
        reason: "Case detective inspection",
        newStatus: "IN_LAB_ANALYSIS",
      },
      user: USERS.custodian,
    });
    assert.equal(t2.status, 201);
    assert.equal(t2.body.data.transfer.prevHash, t1.body.data.transfer.entryHash);

    // Verify intact -> MATCH
    const verOk = await srv.request("POST", `/api/evidence/${evId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(verOk.status, 200);
    assert.equal(verOk.body.data.status, "MATCH");
    assert.equal(verOk.body.data.custodyChainValid, true);
    assert.equal(verOk.body.data.fileIntegrityValid, true);

    // Tamper with transfer #1 reason directly in DB -> MISMATCH + Alert
    db._state.transfers[0].reason = "Altered reason";
    const verTamper = await srv.request("POST", `/api/evidence/${evId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(verTamper.status, 200);
    assert.equal(verTamper.body.data.status, "MISMATCH");
    assert.equal(verTamper.body.data.custodyChainValid, false);
    assert.equal(db._state.alerts.length, 1);
    assert.equal(db._state.alerts[0].type, "CHAIN_BREAK");
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
