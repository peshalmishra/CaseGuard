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
const { createCasesRouter } = require("../src/routes/cases");
const { createEvidenceRouter } = require("../src/routes/evidence");
const { generateEncryptedKeyPair, signHashWithPrivateKey } = require("../src/utils/keys");
const {
  GENESIS_HASH,
  sha256,
  computeTransferEntryHash,
} = require("../src/utils/hash");

const USERS = {
  admin: {
    id: "00000000-0000-4000-8000-000000000000",
    email: "admin@caseguard.gov",
    name: "Elena Vance",
    role: "ADMIN",
    badgeNumber: "A-0001",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
  inv: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "investigator@caseguard.gov",
    name: "Marcus Vance",
    role: "INVESTIGATING_OFFICER",
    badgeNumber: "D-4412",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
  custodian: {
    id: "22222222-2222-4222-8222-222222222222",
    email: "custodian@caseguard.gov",
    name: "Sarah Lin",
    role: "EVIDENCE_CUSTODIAN",
    badgeNumber: "E-2104",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
  forensic: {
    id: "33333333-3333-4333-8333-333333333333",
    email: "forensics@caseguard.gov",
    name: "Dr. Elena Rostova",
    role: "FORENSIC_OFFICER",
    badgeNumber: "F-5509",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
  auditor: {
    id: "44444444-4444-4444-8444-444444444444",
    email: "auditor@caseguard.gov",
    name: "Victor Hale",
    role: "AUDITOR",
    badgeNumber: "AU-9901",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
  unassigned: {
    id: "55555555-5555-4555-8555-555555555555",
    email: "unassigned@caseguard.gov",
    name: "Unassigned Officer",
    role: "POLICE_OFFICER",
    badgeNumber: "P-9999",
    isActive: true,
    mfaEnabled: false,
    ...generateEncryptedKeyPair(),
  },
};

function createEvidenceMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const case1Id = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
  const case2Id = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";
  const cases = new Map([
    [
      case1Id,
      { id: case1Id, caseNumber: "CR-2026-0812", title: "Bank Robbery", createdById: USERS.inv.id },
    ],
    [
      case2Id,
      { id: case2Id, caseNumber: "CR-2026-1033", title: "Arson", createdById: USERS.inv.id },
    ],
  ]);
  const assignments = [
    { caseId: case1Id, userId: USERS.inv.id, roleOnCase: "LEAD_INVESTIGATOR", removedAt: null },
    { caseId: case1Id, userId: USERS.custodian.id, roleOnCase: "EVIDENCE_CUSTODIAN", removedAt: null },
    { caseId: case1Id, userId: USERS.forensic.id, roleOnCase: "FORENSIC_LEAD", removedAt: null },
    { caseId: case2Id, userId: USERS.inv.id, roleOnCase: "LEAD_INVESTIGATOR", removedAt: null },
  ];
  const evidence = new Map();
  const transfers = [];
  const digitalSignatures = [];
  const auditLogs = [];
  const alerts = [];
  let seq = 1;
  let idNum = 1;
  const nextId = () => `cccccccc-cccc-4ccc-8ccc-${String(idNum++).padStart(12, "0")}`;

  const pickSelect = (rec, select) => {
    if (!select) return { ...rec };
    const out = {};
    for (const k of Object.keys(select)) if (select[k]) out[k] = rec[k];
    return out;
  };

  const enrichTransfer = (t) => ({
    ...t,
    fromUser: users.get(t.fromUserId) || null,
    toUser: users.get(t.toUserId) || null,
    initiatedBy: users.get(t.initiatedById || t.fromUserId) || null,
  });

  const db = {
    user: {
      findUnique: async ({ where, select }) => {
        const u = users.get(where.id) || null;
        return u ? pickSelect(u, select) : null;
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
      findFirst: async ({ where }) => {
        for (const ev of evidence.values()) {
          if (Object.entries(where).every(([k, val]) => ev[k] === val)) {
            return { ...ev };
          }
        }
        return null;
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
            .map(enrichTransfer);
        }
        return out;
      },
      findMany: async ({ where, select } = {}) => {
        const list = [...evidence.values()].filter((ev) =>
          !where?.caseId ? true : ev.caseId === where.caseId
        );
        if (select) return list.map((ev) => pickSelect(ev, select));
        return list.map((ev) => ({
          ...ev,
          case: cases.get(ev.caseId),
          collectedBy: users.get(ev.collectedById),
          currentCustodian: users.get(ev.currentCustodianId),
          transfers: transfers
            .filter((t) => t.evidenceId === ev.id)
            .sort((a, b) => b.transferredAt - a.transferredAt)
            .map(enrichTransfer),
          _count: { transfers: transfers.filter((t) => t.evidenceId === ev.id).length },
        }));
      },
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
      findUnique: async ({ where }) => {
        const found = transfers.find((t) => t.id === where.id) || null;
        return found ? enrichTransfer(found) : null;
      },
      findFirst: async ({ where, orderBy }) => {
        let list = transfers.filter((t) =>
          Object.entries(where).every(([k, val]) => t[k] === val)
        );
        if (orderBy?.transferredAt === "desc") {
          list = [...list].sort((a, b) => b.transferredAt - a.transferredAt);
        }
        return list[0] ? { ...list[0] } : null;
      },
      create: async ({ data }) => {
        const rec = { id: nextId(), ...data };
        transfers.push(rec);
        return enrichTransfer(rec);
      },
      update: async ({ where, data }) => {
        const tr = transfers.find((t) => t.id === where.id);
        Object.assign(tr, data);
        return enrichTransfer(tr);
      },
      findMany: async ({ where, orderBy }) => {
        const list = transfers.filter((t) => t.evidenceId === where.evidenceId);
        if (orderBy?.transferredAt === "asc") {
          list.sort((a, b) => a.transferredAt - b.transferredAt);
        }
        return list.map(enrichTransfer);
      },
    },
    digitalSignature: {
      create: async ({ data }) => {
        const rec = { id: nextId(), signedAt: new Date(), ...data };
        digitalSignatures.push(rec);
        return rec;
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
    _state: {
      caseId: case1Id,
      case2Id,
      evidence,
      transfers,
      digitalSignatures,
      auditLogs,
      alerts,
    },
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
  app.use("/api/cases", createCasesRouter({ db, authMiddleware, storage, uploadMiddleware }));
  app.use("/api/evidence", createEvidenceRouter({ db, storage, authMiddleware, uploadMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (
    method,
    reqPath,
    { body = null, contentType = "application/json", user = null } = {}
  ) =>
    new Promise((resolve, reject) => {
      const token = user ? signAccessToken(user) : null;
      const buf = body
        ? Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body))
        : null;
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
              body: ct.includes("application/json")
                ? JSON.parse(rawBuf.toString("utf8"))
                : rawBuf,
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

test("Per-case E-001 evidence CRUD, two-step signed custody transfers, append-only enforcement & audit logging", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-ev-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  const db = createEvidenceMockDb();
  const srv = await startEvidenceServer(db, storage);

  try {
    // 1. Auditor cannot register evidence -> 403
    const audCreate = await srv.request("POST", `/api/cases/${db._state.caseId}/evidence`, {
      body: {
        description: "Should be denied",
        type: "PHYSICAL",
      },
      user: USERS.auditor,
    });
    assert.equal(audCreate.status, 403);

    // 2. Case 1 Item 1 -> auto E-001 with encrypted digital file
    const digitalBytes = Buffer.from("RAW-FORENSIC-LOG-IMAGE-001");
    const multi = buildMultipart(
      {
        title: "Bank CCTV DVR Image",
        description: "Bitwise forensic image of teller lobby DVR.",
        type: "DIGITAL",
        collectionLocation: "Teller Cage #1",
        storageLocation: "Digital Forensics Cage #2",
      },
      { filename: "dvr-log.txt", mimeType: "text/plain", buffer: digitalBytes }
    );

    const reg1 = await srv.request("POST", `/api/cases/${db._state.caseId}/evidence`, {
      body: multi.body,
      contentType: multi.contentType,
      user: USERS.inv,
    });
    assert.equal(reg1.status, 201);
    const evId = reg1.body.data.evidence.id;
    assert.equal(reg1.body.data.evidence.evidenceNumber, "E-001");
    assert.equal(reg1.body.data.evidence.sha256Hash, sha256(digitalBytes));
    assert.equal(reg1.body.data.evidence.hasFile, true);

    // Case 1 Item 2 -> auto E-002; Case 2 Item 1 -> auto E-001 (per-case unique)
    const reg2 = await srv.request("POST", `/api/cases/${db._state.caseId}/evidence`, {
      body: {
        title: "9mm Shell Casing",
        description: "Recovered near west entrance.",
        type: "WEAPON",
      },
      user: USERS.inv,
    });
    assert.equal(reg2.status, 201);
    assert.equal(reg2.body.data.evidence.evidenceNumber, "E-002");

    const regCase2 = await srv.request("POST", `/api/cases/${db._state.case2Id}/evidence`, {
      body: {
        title: "Accelerant Swab",
        description: "Gasoline residue swab.",
        type: "BIOLOGICAL",
      },
      user: USERS.inv,
    });
    assert.equal(regCase2.status, 201);
    assert.equal(regCase2.body.data.evidence.evidenceNumber, "E-001");

    // Duplicate E-001 in Case 1 rejected -> 409
    const dupEv = await srv.request("POST", `/api/cases/${db._state.caseId}/evidence`, {
      body: {
        evidenceNumber: "E-001",
        description: "Duplicate ID in same case.",
        type: "PHYSICAL",
      },
      user: USERS.inv,
    });
    assert.equal(dupEv.status, 409);

    // Unassigned user denied view -> 403
    const unassignedView = await srv.request("GET", `/api/evidence/${evId}`, {
      user: USERS.unassigned,
    });
    assert.equal(unassignedView.status, 403);

    // Download decrypts exact bytes
    const dlRes = await srv.request("GET", `/api/evidence/${evId}/download`, { user: USERS.inv });
    assert.equal(dlRes.status, 200);
    assert.deepEqual(dlRes.body, digitalBytes);

    // 3. Non-custodian non-admin CANNOT initiate transfer -> 403
    const nonCustodianInit = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: {
        toUserId: USERS.forensic.id,
        toLocation: "Lab Bench",
        reason: "Unauthorized transfer attempt",
      },
      user: USERS.custodian,
    });
    assert.equal(nonCustodianInit.status, 403);

    // Current custodian (inv) initiates signed transfer -> PENDING (custody has NOT moved yet)
    const t1Init = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: {
        toUserId: USERS.custodian.id,
        toLocation: "Central Vault Locker B-14",
        reason: "Vault intake",
        conditionNotes: "Seal #TS-101 intact",
        newStatus: "SECURED",
      },
      user: USERS.inv,
    });
    assert.equal(t1Init.status, 201);
    const t1Id = t1Init.body.data.transfer.id;
    assert.equal(t1Init.body.data.transfer.status, "PENDING");
    assert.equal(t1Init.body.data.transfer.prevHash, GENESIS_HASH);
    assert.ok(t1Init.body.data.transfer.signature, "Initiator must sign transfer");
    assert.equal(t1Init.body.data.evidence.currentCustodianId, USERS.inv.id);

    // Wrong user (initiator or admin) CANNOT accept on behalf of designated receiver -> 403
    const wrongAccept = await srv.request("POST", `/api/evidence/${evId}/transfers/${t1Id}/accept`, {
      body: {},
      user: USERS.admin,
    });
    assert.equal(wrongAccept.status, 403);

    // Receiver (custodian) accepts and co-signs -> ACCEPTED, custody moves
    const t1Accept = await srv.request("POST", `/api/evidence/${evId}/transfers/${t1Id}/accept`, {
      body: {},
      user: USERS.custodian,
    });
    assert.equal(t1Accept.status, 200);
    assert.equal(t1Accept.body.data.transfer.status, "ACCEPTED");
    assert.ok(t1Accept.body.data.transfer.receiverSignature, "Receiver must co-sign transfer");
    assert.equal(t1Accept.body.data.evidence.currentCustodianId, USERS.custodian.id);
    assert.equal(t1Accept.body.data.evidence.status, "SECURED");

    // Admin CAN initiate transfer on behalf of current custodian -> Forensic Officer accepts
    const t2Init = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: {
        toUserId: USERS.forensic.id,
        toLocation: "Forensics Lab Bench #2",
        reason: "Lab firmware imaging",
        newStatus: "IN_LAB_ANALYSIS",
      },
      user: USERS.admin,
    });
    assert.equal(t2Init.status, 201);
    const t2Id = t2Init.body.data.transfer.id;
    assert.equal(t2Init.body.data.transfer.fromUserId, USERS.custodian.id);
    assert.equal(t2Init.body.data.transfer.prevHash, t1Accept.body.data.transfer.entryHash);

    const t2Accept = await srv.request("POST", `/api/evidence/${evId}/transfers/${t2Id}/accept`, {
      body: {},
      user: USERS.forensic,
    });
    assert.equal(t2Accept.status, 200);
    assert.equal(t2Accept.body.data.evidence.currentCustodianId, USERS.forensic.id);

    // 4. Transfers are append-only: no edit/delete endpoints exist
    const editTr = await srv.request("PUT", `/api/evidence/${evId}/transfers/${t1Id}`, {
      body: { reason: "Tampered" },
      user: USERS.admin,
    });
    assert.equal(editTr.status, 404);
    const delTr = await srv.request("DELETE", `/api/evidence/${evId}/transfers/${t1Id}`, {
      user: USERS.admin,
    });
    assert.equal(delTr.status, 404);

    // 5. GET /custody and GET /custody/verify confirm intact continuous chain
    const custodyRes = await srv.request("GET", `/api/evidence/${evId}/custody`, {
      user: USERS.auditor,
    });
    assert.equal(custodyRes.status, 200);
    assert.equal(custodyRes.body.data.timeline.length, 2);
    assert.equal(custodyRes.body.data.chainValid, true);
    assert.equal(custodyRes.body.data.continuityValid, true);

    const verifyCustodyOk = await srv.request("GET", `/api/evidence/${evId}/custody/verify`, {
      user: USERS.auditor,
    });
    assert.equal(verifyCustodyOk.status, 200);
    assert.equal(verifyCustodyOk.body.data.valid, true);
    assert.equal(verifyCustodyOk.body.data.chainValid, true);
    assert.equal(verifyCustodyOk.body.data.continuityValid, true);
    assert.equal(verifyCustodyOk.body.data.signaturesValid, true);

    // Audit trail recorded all actions
    const actions = db._state.auditLogs.map((l) => l.action);
    assert.ok(actions.includes("EVIDENCE_UPLOADED"));
    assert.ok(actions.includes("EVIDENCE_TRANSFER_INITIATED"));
    assert.ok(actions.includes("EVIDENCE_TRANSFER_ACCEPTED"));
    assert.ok(actions.includes("EVIDENCE_CUSTODY_VIEWED"));
    assert.ok(actions.includes("EVIDENCE_CUSTODY_VERIFIED"));
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Custody verification detects hash-chain breaks AND custodian continuity gaps", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-ev-gap-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  });
  const db = createEvidenceMockDb();
  const srv = await startEvidenceServer(db, storage);

  try {
    // Register physical evidence item (inv is collector & custodian)
    const reg = await srv.request("POST", `/api/cases/${db._state.caseId}/evidence`, {
      body: {
        title: "Seized Encrypted Laptop",
        description: "Dell Latitude seized from suspect desk.",
        type: "DIGITAL",
        collectionLocation: "Office Suite 402",
        storageLocation: "Intake Locker #1",
      },
      user: USERS.inv,
    });
    assert.equal(reg.status, 201);
    const evId = reg.body.data.evidence.id;

    // Transfer 1: inv -> custodian (accepted & signed)
    const t1Init = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: { toUserId: USERS.custodian.id, reason: "Vault intake", newStatus: "SECURED" },
      user: USERS.inv,
    });
    const t1Id = t1Init.body.data.transfer.id;
    await srv.request("POST", `/api/evidence/${evId}/transfers/${t1Id}/accept`, {
      body: {},
      user: USERS.custodian,
    });

    // Transfer 2: custodian -> forensic (accepted & signed)
    const t2Init = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: { toUserId: USERS.forensic.id, reason: "Lab acquisition", newStatus: "IN_LAB_ANALYSIS" },
      user: USERS.custodian,
    });
    const t2Id = t2Init.body.data.transfer.id;
    await srv.request("POST", `/api/evidence/${evId}/transfers/${t2Id}/accept`, {
      body: {},
      user: USERS.forensic,
    });

    // ── Gap Detection Test 1: Gap between Transfer #1 and Transfer #2 ───────────
    // Inject a transfer #2 where fromUserId != Transfer #1's toUserId (custodian),
    // even with a valid prevHash + entryHash + ECDSA signatures!
    const t2Rec = db._state.transfers.find((t) => t.id === t2Id);
    const originalFrom = t2Rec.fromUserId;
    const originalEntryHash = t2Rec.entryHash;
    const originalSig = t2Rec.signature;
    const originalRecvSig = t2Rec.receiverSignature;

    t2Rec.fromUserId = USERS.admin.id; // GAP: custodian -> (missing link) -> admin -> forensic
    t2Rec.entryHash = computeTransferEntryHash(t2Rec);
    t2Rec.signature = signHashWithPrivateKey(t2Rec.entryHash, USERS.admin.encryptedPrivateKey);
    t2Rec.receiverSignature = signHashWithPrivateKey(
      t2Rec.entryHash,
      USERS.forensic.encryptedPrivateKey
    );
    t2Rec.initiatedById = USERS.admin.id;

    const gapVerify = await srv.request("GET", `/api/evidence/${evId}/custody/verify`, {
      user: USERS.auditor,
    });
    assert.equal(gapVerify.status, 200);
    assert.equal(gapVerify.body.data.valid, false);
    assert.equal(gapVerify.body.data.chainValid, true, "Hashes are intact so this is purely a custodian gap");
    assert.equal(gapVerify.body.data.continuityValid, false);
    assert.equal(gapVerify.body.data.gapAtIndex, 1);
    assert.ok(
      gapVerify.body.data.anomalies.some((a) => a.type === "CUSTODIAN_GAP"),
      "Must report CUSTODIAN_GAP anomaly"
    );

    const gapPostVerify = await srv.request("POST", `/api/evidence/${evId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(gapPostVerify.status, 200);
    assert.equal(gapPostVerify.body.data.status, "MISMATCH");
    assert.equal(gapPostVerify.body.data.continuityValid, false);
    assert.ok(db._state.alerts.some((a) => a.type === "CUSTODY_ANOMALY"));

    // Restore Transfer #2
    t2Rec.fromUserId = originalFrom;
    t2Rec.entryHash = originalEntryHash;
    t2Rec.signature = originalSig;
    t2Rec.receiverSignature = originalRecvSig;
    t2Rec.initiatedById = USERS.custodian.id;

    // ── Break Detection Test: Tamper with Transfer #1 reason in DB ──────────────
    const t1Rec = db._state.transfers.find((t) => t.id === t1Id);
    const origReason = t1Rec.reason;
    t1Rec.reason = "Altered reason after signing";

    const breakVerify = await srv.request("GET", `/api/evidence/${evId}/custody/verify`, {
      user: USERS.auditor,
    });
    assert.equal(breakVerify.status, 200);
    assert.equal(breakVerify.body.data.valid, false);
    assert.equal(breakVerify.body.data.chainValid, false);
    assert.equal(breakVerify.body.data.brokenAtIndex, 0);
    assert.ok(
      breakVerify.body.data.anomalies.some((a) => a.type === "ENTRY_HASH_MISMATCH")
    );

    const breakPostVerify = await srv.request("POST", `/api/evidence/${evId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(breakPostVerify.status, 200);
    assert.equal(breakPostVerify.body.data.status, "MISMATCH");
    assert.ok(db._state.alerts.some((a) => a.type === "CHAIN_BREAK"));

    // Restore Transfer #1 reason & check prevHash link break at index 1
    t1Rec.reason = origReason;
    t2Rec.prevHash = GENESIS_HASH;
    const linkBreak = await srv.request("GET", `/api/evidence/${evId}/custody/verify`, {
      user: USERS.auditor,
    });
    assert.equal(linkBreak.status, 200);
    assert.equal(linkBreak.body.data.valid, false);
    assert.equal(linkBreak.body.data.chainValid, false);
    assert.equal(linkBreak.body.data.brokenAtIndex, 1);
    assert.ok(linkBreak.body.data.anomalies.some((a) => a.type === "HASH_LINK_BREAK"));
    assert.ok(
      db._state.auditLogs.some((l) => l.action === "EVIDENCE_CUSTODY_INVALID")
    );
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
