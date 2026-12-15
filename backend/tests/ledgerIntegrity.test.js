const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const cookieParser = require("cookie-parser");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_ledger_integrity_tests";
process.env.AUDIT_CHECKPOINT_INTERVAL = "5";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { createUploadMiddleware } = require("../src/middleware/upload");
const { LocalEncryptedStorage } = require("../src/services/storage/LocalEncryptedStorage");
const { PostgresLedger } = require("../src/services/ledger/PostgresLedger");
const { createCasesRouter } = require("../src/routes/cases");
const { createDocumentsRouter } = require("../src/routes/documents");
const { createEvidenceRouter } = require("../src/routes/evidence");
const { createVerifyRouter } = require("../src/routes/verify");
const { createLedgerRouter } = require("../src/routes/ledger");
const { generateEncryptedKeyPair } = require("../src/utils/keys");
const { sha256 } = require("../src/utils/hash");

const USERS = {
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
};

function createFullLedgerMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const cases = new Map();
  const assignments = [];
  const documents = new Map();
  const versions = [];
  const digitalSignatures = [];
  const evidence = new Map();
  const transfers = [];
  const ledgerBlocks = [];
  const auditLogs = [];
  const alerts = [];
  let seq = 1;
  let idNum = 1;

  const nextId = () => `dddddddd-dddd-4ddd-8ddd-${String(idNum++).padStart(12, "0")}`;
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
      create: async ({ data }) => {
        const rec = {
          id: nextId(),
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
        const out = { ...c };
        if (include?.documents) {
          out.documents = [...documents.values()].filter((d) => d.caseId === c.id);
        }
        if (include?.evidence) {
          out.evidence = [...evidence.values()].filter((e) => e.caseId === c.id);
        }
        return out;
      },
    },
    caseAssignment: {
      create: async ({ data }) => {
        const rec = { id: nextId(), assignedAt: new Date(), removedAt: null, ...data };
        assignments.push(rec);
        return rec;
      },
      findFirst: async ({ where }) =>
        assignments.find(
          (a) =>
            a.caseId === where.caseId &&
            a.userId === where.userId &&
            (where.removedAt === null ? a.removedAt === null : true)
        ) || null,
    },
    document: {
      create: async ({ data }) => {
        const rec = { createdAt: new Date(), updatedAt: new Date(), ...data };
        documents.set(rec.id, rec);
        return { ...rec, uploadedBy: users.get(rec.uploadedById), case: cases.get(rec.caseId) };
      },
      findUnique: async ({ where, include }) => {
        const d = documents.get(where.id) || null;
        if (!d) return null;
        const out = { ...d };
        if (include?.uploadedBy) out.uploadedBy = users.get(d.uploadedById);
        if (include?.case) out.case = cases.get(d.caseId);
        if (include?.versions) {
          const list = versions
            .filter((v) => v.documentId === d.id)
            .sort((a, b) =>
              include.versions.orderBy?.versionNumber === "asc"
                ? a.versionNumber - b.versionNumber
                : b.versionNumber - a.versionNumber
            );
          out.versions = list.map((v) => ({
            ...v,
            author: users.get(v.authorId),
            signatures: digitalSignatures
              .filter((s) => s.documentVersionId === v.id)
              .map((s) => ({ ...s, signer: users.get(s.signerId) })),
          }));
        }
        return out;
      },
      update: async ({ where, data }) => {
        const d = documents.get(where.id);
        Object.assign(d, data, { updatedAt: new Date() });
        return { ...d, uploadedBy: users.get(d.uploadedById), case: cases.get(d.caseId) };
      },
    },
    documentVersion: {
      create: async ({ data }) => {
        const rec = { id: nextId(), createdAt: new Date(), ...data };
        versions.push(rec);
        return { ...rec, author: users.get(rec.authorId) };
      },
      update: async ({ where, data }) => {
        const v = versions.find((item) => item.id === where.id);
        Object.assign(v, data);
        return { ...v };
      },
      findFirst: async ({ where, orderBy }) => {
        let list = versions.filter((v) =>
          Object.entries(where).every(([k, val]) => v[k] === val)
        );
        if (orderBy?.versionNumber === "desc") {
          list = [...list].sort((a, b) => b.versionNumber - a.versionNumber);
        }
        return list[0] ? { ...list[0] } : null;
      },
      findMany: async ({ where, orderBy, include }) => {
        const list = versions
          .filter((v) => v.documentId === where.documentId)
          .map((v) => ({
            ...v,
            author: users.get(v.authorId),
            ...(include?.signatures
              ? {
                  signatures: digitalSignatures
                    .filter((s) => s.documentVersionId === v.id)
                    .map((s) => ({ ...s, signer: users.get(s.signerId) })),
                }
              : {}),
          }));
        if (orderBy?.versionNumber === "asc") list.sort((a, b) => a.versionNumber - b.versionNumber);
        else list.sort((a, b) => b.versionNumber - a.versionNumber);
        return list;
      },
    },
    digitalSignature: {
      create: async ({ data }) => {
        const rec = { id: nextId(), signedAt: new Date(), ...data };
        digitalSignatures.push(rec);
        return { ...rec, signer: users.get(rec.signerId) };
      },
      findFirst: async ({ where }) =>
        digitalSignatures.find((s) =>
          Object.entries(where).every(([k, val]) => s[k] === val)
        ) || null,
      findMany: async ({ where }) =>
        digitalSignatures
          .filter((s) => Object.entries(where).every(([k, val]) => s[k] === val))
          .map((s) => ({ ...s, signer: users.get(s.signerId) })),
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
          if (Object.entries(where).every(([k, val]) => ev[k] === val)) return { ...ev };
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
        return select ? list.map((ev) => pickSelect(ev, select)) : list;
      },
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
        if (orderBy?.transferredAt === "asc") list.sort((a, b) => a.transferredAt - b.transferredAt);
        return list.map(enrichTransfer);
      },
    },
    ledgerBlock: {
      findFirst: async ({ orderBy } = {}) => {
        if (ledgerBlocks.length === 0) return null;
        const sorted = [...ledgerBlocks].sort((a, b) =>
          orderBy?.blockIndex === "desc" ? b.blockIndex - a.blockIndex : a.blockIndex - b.blockIndex
        );
        return { ...sorted[0] };
      },
      findUnique: async ({ where, select }) => {
        const found =
          ledgerBlocks.find((b) =>
            where.id
              ? b.id === where.id
              : where.blockHash
              ? b.blockHash === where.blockHash
              : where.blockIndex !== undefined
              ? b.blockIndex === where.blockIndex
              : false
          ) || null;
        return found ? pickSelect(found, select) : null;
      },
      findMany: async ({ where, orderBy, skip = 0, take = 100 } = {}) => {
        let list = ledgerBlocks.filter((b) => {
          if (where?.entityType && b.entityType !== where.entityType) return false;
          if (where?.entityId && b.entityId !== where.entityId) return false;
          return true;
        });
        list = [...list].sort((a, b) =>
          orderBy?.blockIndex === "desc" ? b.blockIndex - a.blockIndex : a.blockIndex - b.blockIndex
        );
        return list.slice(skip, skip + take).map((b) => ({ ...b }));
      },
      count: async () => ledgerBlocks.length,
      create: async ({ data }) => {
        const rec = { id: nextId(), ...data };
        ledgerBlocks.push(rec);
        return { ...rec };
      },
    },
    auditLog: {
      findFirst: async ({ orderBy } = {}) => {
        if (auditLogs.length === 0) return null;
        const sorted = [...auditLogs].sort((a, b) =>
          orderBy?.sequence === "desc" ? b.sequence - a.sequence : a.sequence - b.sequence
        );
        return { ...sorted[0] };
      },
      findMany: async ({ orderBy } = {}) => {
        const list = [...auditLogs];
        if (orderBy?.sequence === "asc") list.sort((a, b) => a.sequence - b.sequence);
        return list;
      },
      create: async ({ data }) => {
        const rec = { id: nextId(), sequence: seq++, ...data };
        auditLogs.push(rec);
        return { ...rec };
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
      cases,
      documents,
      versions,
      digitalSignatures,
      evidence,
      transfers,
      ledgerBlocks,
      auditLogs,
      alerts,
    },
  };

  return db;
}

function buildMultipart(fields, file) {
  const b = "----LedgerIntegrityBoundary99";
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

async function startIntegrityServer(db, storage) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  const uploadMiddleware = createUploadMiddleware({ maxSizeMb: 2 });
  const ledger = new PostgresLedger({ db });

  app.use("/api/cases", createCasesRouter({ db, authMiddleware, storage, uploadMiddleware }));
  app.use("/api/documents", createDocumentsRouter({ db, storage, authMiddleware, uploadMiddleware }));
  app.use("/api/evidence", createEvidenceRouter({ db, storage, authMiddleware, uploadMiddleware }));
  app.use("/api/verify", createVerifyRouter({ db, storage, ledger, authMiddleware }));
  app.use("/api/ledger", createLedgerRouter({ db, ledger, authMiddleware }));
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

test("PostgresLedger auto-anchors docs, signatures, custody transfers & audit checkpoints; IntegrityService detects tampering of file, DB hash, ledger block & signature separately", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-ledger-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  const db = createFullLedgerMockDb();
  const srv = await startIntegrityServer(db, storage);

  try {
    // 1. Create Case -> anchors CASE block
    const caseRes = await srv.request("POST", "/api/cases", {
      body: {
        title: "Ledger Integrity Test Case",
        crimeType: "Financial Fraud",
        priority: "HIGH",
      },
      user: USERS.inv,
    });
    assert.equal(caseRes.status, 201);
    const caseId = caseRes.body.data.case.id;

    // 2. Upload Document v1 -> anchors DOCUMENT_VERSION block
    const docBytes = Buffer.from("%PDF-1.4 Forensic Accounting Ledger Exhibit");
    const mp = buildMultipart(
      { title: "Forensic Ledger Exhibit", documentType: "FORENSIC_LAB" },
      { filename: "exhibit.pdf", mimeType: "application/pdf", buffer: docBytes }
    );
    const docRes = await srv.request("POST", `/api/cases/${caseId}/documents`, {
      body: mp.body,
      contentType: mp.contentType,
      user: USERS.inv,
    });
    assert.equal(docRes.status, 201);
    const docId = docRes.body.data.document.id;
    assert.ok(docRes.body.data.version.blockchainTxHash);

    // 3. Sign Document v1 -> anchors DIGITAL_SIGNATURE block
    const signRes = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: USERS.inv,
    });
    assert.equal(signRes.status, 201);

    // 4. Register Evidence with file + transfer & accept -> anchors EVIDENCE + EVIDENCE_TRANSFER blocks
    const evBytes = Buffer.from("DISK-SECTOR-SNAPSHOT-E001");
    const evMp = buildMultipart(
      {
        title: "Ledger Server Disk Image",
        description: "Bitwise capture",
        type: "DIGITAL",
        storageLocation: "Vault #1",
      },
      { filename: "disk-manifest.json", mimeType: "application/json", buffer: evBytes }
    );
    const evRes = await srv.request("POST", `/api/cases/${caseId}/evidence`, {
      body: evMp.body,
      contentType: evMp.contentType,
      user: USERS.inv,
    });
    assert.equal(evRes.status, 201);
    const evId = evRes.body.data.evidence.id;

    const trInit = await srv.request("POST", `/api/evidence/${evId}/transfer`, {
      body: {
        toUserId: USERS.custodian.id,
        toLocation: "Central Vault #4",
        reason: "Vault intake",
        newStatus: "SECURED",
      },
      user: USERS.inv,
    });
    assert.equal(trInit.status, 201);
    const trId = trInit.body.data.transfer.id;

    const trAccept = await srv.request("POST", `/api/evidence/${evId}/transfers/${trId}/accept`, {
      body: {},
      user: USERS.custodian,
    });
    assert.equal(trAccept.status, 200);

    // Confirm automatic anchoring across all entity types + periodic audit checkpoint
    const anchoredTypes = new Set(db._state.ledgerBlocks.map((b) => b.entityType));
    assert.ok(anchoredTypes.has("CASE"));
    assert.ok(anchoredTypes.has("DOCUMENT_VERSION"));
    assert.ok(anchoredTypes.has("DIGITAL_SIGNATURE"));
    assert.ok(anchoredTypes.has("EVIDENCE"));
    assert.ok(anchoredTypes.has("EVIDENCE_TRANSFER"));
    assert.ok(anchoredTypes.has("AUDIT_LOG"), "Periodic audit checkpoint must auto-anchor");

    // Confirm baseline verification passes at 100%
    const ledgerOk = await srv.request("GET", "/api/ledger/verify-chain", { user: USERS.auditor });
    assert.equal(ledgerOk.status, 200);
    assert.equal(ledgerOk.body.data.valid, true);

    const docOk = await srv.request("GET", `/api/verify/document/${docId}`, {
      user: USERS.auditor,
    });
    assert.equal(docOk.status, 200);
    assert.equal(docOk.body.data.verified, true);
    assert.equal(docOk.body.data.score, 100);

    const evOk = await srv.request("GET", `/api/verify/evidence/${evId}`, {
      user: USERS.auditor,
    });
    assert.equal(evOk.status, 200);
    assert.equal(evOk.body.data.verified, true);
    assert.equal(evOk.body.data.score, 100);

    const caseOk = await srv.request("GET", `/api/verify/case/${caseId}`, {
      user: USERS.auditor,
    });
    assert.equal(caseOk.status, 200);
    assert.equal(caseOk.body.data.verified, true);
    assert.equal(caseOk.body.data.score, 100);

    // ── Tamper Test 1: File on disk modified (DB hash, ledger & sig untouched) ──
    const verRecord = db._state.versions.find((v) => v.documentId === docId);
    const diskPath = storage.resolveSafePath(verRecord.storagePath);
    const origEncBytes = await fs.readFile(diskPath);
    const tamperedBytes = Buffer.from(origEncBytes);
    tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
    await fs.writeFile(diskPath, tamperedBytes);

    const docFileTampered = await srv.request("GET", `/api/verify/document/${docId}`, {
      user: USERS.auditor,
    });
    assert.equal(docFileTampered.body.data.verified, false);
    assert.equal(
      docFileTampered.body.data.checks.find((c) => c.key === "fileHash").passed,
      false
    );
    assert.equal(
      docFileTampered.body.data.checks.find((c) => c.key === "ledgerAnchor").passed,
      true
    );
    assert.equal(
      docFileTampered.body.data.checks.find((c) => c.key === "digitalSignature").passed,
      true
    );

    const caseFileTampered = await srv.request("GET", `/api/verify/case/${caseId}`, {
      user: USERS.auditor,
    });
    assert.equal(caseFileTampered.body.data.verified, false);
    assert.ok(caseFileTampered.body.data.score < 100);

    // Restore file
    await fs.writeFile(diskPath, origEncBytes);

    // ── Tamper Test 2: DB hash modified (file, ledger & signature untouched) ────
    const origVerHash = verRecord.sha256;
    verRecord.sha256 = sha256("tampered-db-hash-value");

    const docDbHashTampered = await srv.request("GET", `/api/verify/document/${docId}`, {
      user: USERS.auditor,
    });
    assert.equal(docDbHashTampered.body.data.verified, false);
    assert.equal(
      docDbHashTampered.body.data.checks.find((c) => c.key === "fileHash").passed,
      false
    );
    assert.equal(
      docDbHashTampered.body.data.checks.find((c) => c.key === "ledgerAnchor").passed,
      false
    );

    // Restore DB hash
    verRecord.sha256 = origVerHash;

    // ── Tamper Test 3: Ledger block modified (file, DB hash & signature untouched)
    const docBlock = db._state.ledgerBlocks.find(
      (b) => b.entityType === "DOCUMENT_VERSION" && b.entityId === verRecord.id
    );
    const origBlockPayloadHash = docBlock.payloadHash;
    docBlock.payloadHash = sha256("tampered-ledger-payload-hash");

    const ledgerBroken = await srv.request("GET", "/api/ledger/verify-chain", {
      user: USERS.auditor,
    });
    assert.equal(ledgerBroken.body.data.valid, false);
    assert.equal(ledgerBroken.body.data.brokenBlockIndex, docBlock.blockIndex);

    const docLedgerTampered = await srv.request("GET", `/api/verify/document/${docId}`, {
      user: USERS.auditor,
    });
    assert.equal(docLedgerTampered.body.data.verified, false);
    assert.equal(
      docLedgerTampered.body.data.checks.find((c) => c.key === "ledgerAnchor").passed,
      false
    );
    assert.equal(
      docLedgerTampered.body.data.checks.find((c) => c.key === "fileHash").passed,
      true
    );

    const caseLedgerTampered = await srv.request("GET", `/api/verify/case/${caseId}`, {
      user: USERS.auditor,
    });
    assert.equal(caseLedgerTampered.body.data.verified, false);
    assert.equal(
      caseLedgerTampered.body.data.checks.find((c) => c.key === "ledgerChain").passed,
      false
    );

    // Restore ledger block payloadHash
    docBlock.payloadHash = origBlockPayloadHash;

    // ── Tamper Test 4: Digital signature modified (file, DB & ledger untouched) ─
    const sigRec = db._state.digitalSignatures.find((s) => s.documentVersionId === verRecord.id);
    const origSig = sigRec.signature;
    sigRec.signature = Buffer.from("tampered-signature").toString("base64");

    const docSigTampered = await srv.request("GET", `/api/verify/document/${docId}`, {
      user: USERS.auditor,
    });
    assert.equal(docSigTampered.body.data.verified, false);
    assert.equal(
      docSigTampered.body.data.checks.find((c) => c.key === "digitalSignature").passed,
      false
    );
    assert.equal(
      docSigTampered.body.data.checks.find((c) => c.key === "fileHash").passed,
      true
    );
    assert.equal(
      docSigTampered.body.data.checks.find((c) => c.key === "ledgerAnchor").passed,
      true
    );

    // Restore signature and confirm case returns to 100% VERIFIED
    sigRec.signature = origSig;
    const restoredCase = await srv.request("GET", `/api/verify/case/${caseId}`, {
      user: USERS.auditor,
    });
    assert.equal(restoredCase.body.data.verified, true);
    assert.equal(restoredCase.body.data.score, 100);
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
