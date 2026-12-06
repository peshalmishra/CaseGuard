const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_documents_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { createUploadMiddleware } = require("../src/middleware/upload");
const { LocalEncryptedStorage } = require("../src/services/storage/LocalEncryptedStorage");
const { createCasesRouter } = require("../src/routes/cases");
const { createDocumentsRouter } = require("../src/routes/documents");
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
  unassignedForensic: {
    id: "33333333-3333-4333-8333-333333333333",
    email: "forensics@caseguard.gov",
    name: "Dr. Elena Rostova",
    role: "FORENSIC_OFFICER",
    badgeNumber: "F-5509",
    isActive: true,
    mfaEnabled: false,
  },
};

function createDocumentsMockDb() {
  const users = new Map(Object.values(USERS).map((u) => [u.id, { ...u }]));
  const caseId = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
  const cases = new Map([
    [
      caseId,
      {
        id: caseId,
        caseNumber: "CR-2026-0812",
        title: "First Metro Bank Robbery",
        createdById: USERS.inv.id,
      },
    ],
  ]);
  const assignments = [
    { caseId, userId: USERS.inv.id, roleOnCase: "LEAD_INVESTIGATOR", removedAt: null },
  ];
  const documents = new Map();
  const versions = [];
  const auditLogs = [];
  const alerts = [];
  let seq = 1;
  let idCounter = 1;

  const nextId = () => `bbbbbbbb-bbbb-4bbb-8bbb-${String(idCounter++).padStart(12, "0")}`;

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
    document: {
      create: async ({ data }) => {
        const rec = {
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        documents.set(rec.id, rec);
        return {
          ...rec,
          uploadedBy: users.get(rec.uploadedById),
          case: cases.get(rec.caseId),
        };
      },
      findUnique: async ({ where, include }) => {
        const d = documents.get(where.id) || null;
        if (!d) return null;
        const out = { ...d };
        if (include?.uploadedBy) out.uploadedBy = users.get(d.uploadedById);
        if (include?.case) out.case = cases.get(d.caseId);
        if (include?.versions) {
          out.versions = versions
            .filter((v) => v.documentId === d.id)
            .sort((a, b) => b.versionNumber - a.versionNumber)
            .map((v) => ({ ...v, author: users.get(v.authorId) }));
        }
        return out;
      },
      findMany: async () => {
        return [...documents.values()].map((d) => ({
          ...d,
          uploadedBy: users.get(d.uploadedById),
          case: cases.get(d.caseId),
          versions: versions
            .filter((v) => v.documentId === d.id)
            .sort((a, b) => b.versionNumber - a.versionNumber)
            .slice(0, 1)
            .map((v) => ({ ...v, author: users.get(v.authorId) })),
        }));
      },
      count: async () => documents.size,
      update: async ({ where, data }) => {
        const d = documents.get(where.id);
        Object.assign(d, data, { updatedAt: new Date() });
        return {
          ...d,
          uploadedBy: users.get(d.uploadedById),
          case: cases.get(d.caseId),
        };
      },
    },
    documentVersion: {
      create: async ({ data }) => {
        const rec = { id: nextId(), createdAt: new Date(), ...data };
        versions.push(rec);
        return { ...rec, author: users.get(rec.authorId) };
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
      findMany: async ({ where, orderBy }) => {
        const list = versions
          .filter((v) => v.documentId === where.documentId)
          .map((v) => ({ ...v, author: users.get(v.authorId) }));
        if (orderBy?.versionNumber === "asc") {
          list.sort((a, b) => a.versionNumber - b.versionNumber);
        } else if (orderBy?.versionNumber === "desc") {
          list.sort((a, b) => b.versionNumber - a.versionNumber);
        }
        return list;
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
    _state: { caseId, documents, versions, auditLogs, alerts },
  };

  return db;
}

function buildMultipartBody(fields, fileField) {
  const boundary = "----CaseGuardTestBoundary7f3a9d";
  const parts = [];

  for (const [key, val] of Object.entries(fields || {})) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`
      )
    );
  }

  if (fileField) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileField.filename}"\r\nContent-Type: ${fileField.mimeType}\r\n\r\n`
      )
    );
    parts.push(fileField.buffer);
    parts.push(Buffer.from("\r\n"));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  };
}

async function startDocsServer(db, storage, uploadOptions = {}) {
  const app = express();
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  const uploadMiddleware = createUploadMiddleware(uploadOptions);
  app.use("/api/cases", createCasesRouter({ db, authMiddleware, storage, uploadMiddleware }));
  app.use("/api/documents", createDocumentsRouter({ db, storage, authMiddleware, uploadMiddleware }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, reqPath, { body = null, contentType = "application/json", user = null } = {}) =>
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
            const parsed = ct.includes("application/json")
              ? JSON.parse(rawBuf.toString("utf8"))
              : rawBuf;
            resolve({ status: res.statusCode, headers: res.headers, body: parsed });
          });
        }
      );
      req.on("error", reject);
      if (buf) req.write(buf);
      req.end();
    });

  return {
    request,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("LocalEncryptedStorage encrypts with AES-256-GCM, uses unique IVs, blocks traversal, and detects tampering", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-storage-"));
  try {
    const storage = new LocalEncryptedStorage({
      rootDir: tmpDir,
      encryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    });

    const plaintext = Buffer.from("Confidential forensic ballistics finding #1");
    const r1 = await storage.put(plaintext, { storagePath: "case-1/doc-a.enc" });
    const r2 = await storage.put(plaintext, { storagePath: "case-1/doc-b.enc" });

    assert.equal(r1.sha256, sha256(plaintext));
    assert.notEqual(r1.iv, r2.iv, "Each stored file must use a fresh random IV");

    const diskBytes = await fs.readFile(path.join(tmpDir, "case-1/doc-a.enc"));
    assert.equal(diskBytes.includes(plaintext), false, "Plaintext must never be written to disk");

    const decrypted = await storage.get(r1.storagePath, { iv: r1.iv, authTag: r1.authTag });
    assert.deepEqual(decrypted, plaintext);

    assert.throws(() => storage.resolveSafePath("../../outside.txt"), /Path traversal/);

    // Flip 1 byte on disk and verify GCM authentication fails
    diskBytes[0] = diskBytes[0] ^ 0xff;
    await fs.writeFile(path.join(tmpDir, "case-1/doc-a.enc"), diskBytes);
    await assert.rejects(() => storage.get(r1.storagePath, { iv: r1.iv, authTag: r1.authTag }));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Document upload, immutable version chaining, download, RBAC, and tamper detection work end-to-end", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-docs-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  });
  const db = createDocumentsMockDb();
  const srv = await startDocsServer(db, storage, { maxSizeMb: 1 });

  try {
    const v1Content = Buffer.from("%PDF-1.4 Preliminary Forensic Report v1");
    const v1Hash = sha256(v1Content);

    // Reject disallowed MIME type
    const badMime = buildMultipartBody(
      { title: "Malicious" },
      { filename: "payload.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ") }
    );
    const badMimeRes = await srv.request("POST", `/api/cases/${db._state.caseId}/documents`, {
      body: badMime.body,
      contentType: badMime.contentType,
      user: USERS.inv,
    });
    assert.equal(badMimeRes.status, 400);

    // Reject Auditor attempting upload -> 403
    const v1Multi = buildMultipartBody(
      { title: "Forensic Ballistics Report", documentType: "FORENSIC_LAB" },
      { filename: "ballistics.pdf", mimeType: "application/pdf", buffer: v1Content }
    );
    const audUpload = await srv.request("POST", `/api/cases/${db._state.caseId}/documents`, {
      body: v1Multi.body,
      contentType: v1Multi.contentType,
      user: USERS.auditor,
    });
    assert.equal(audUpload.status, 403);

    // Upload v1 as Investigator -> 201
    const uploadV1 = await srv.request("POST", `/api/cases/${db._state.caseId}/documents`, {
      body: v1Multi.body,
      contentType: v1Multi.contentType,
      user: USERS.inv,
    });
    assert.equal(uploadV1.status, 201);
    const docId = uploadV1.body.data.document.id;
    assert.equal(uploadV1.body.data.version.versionNumber, 1);
    assert.equal(uploadV1.body.data.version.sha256, v1Hash);
    assert.equal(uploadV1.body.data.version.previousHash, null);

    // Append v2 with reason -> previousHash === v1Hash
    const v2Content = Buffer.from("%PDF-1.4 Final Peer-Reviewed Forensic Report v2");
    const v2Hash = sha256(v2Content);
    const v2Multi = buildMultipartBody(
      { reason: "Added NIBIN striation comparison annex" },
      { filename: "ballistics-v2.pdf", mimeType: "application/pdf", buffer: v2Content }
    );
    const uploadV2 = await srv.request("POST", `/api/documents/${docId}/versions`, {
      body: v2Multi.body,
      contentType: v2Multi.contentType,
      user: USERS.inv,
    });
    assert.equal(uploadV2.status, 201);
    assert.equal(uploadV2.body.data.version.versionNumber, 2);
    assert.equal(uploadV2.body.data.version.sha256, v2Hash);
    assert.equal(uploadV2.body.data.version.previousHash, v1Hash);

    // Verify GET versions returns both versions intact
    const versionsRes = await srv.request("GET", `/api/documents/${docId}/versions`, {
      user: USERS.inv,
    });
    assert.equal(versionsRes.status, 200);
    assert.equal(versionsRes.body.data.versions.length, 2);

    // Unassigned officer denied download -> 403
    const unassignedDl = await srv.request("GET", `/api/documents/${docId}/download`, {
      user: USERS.unassignedForensic,
    });
    assert.equal(unassignedDl.status, 403);

    // Download v1 and v2 decrypts exact original bytes (v1 was never overwritten)
    const dlV1 = await srv.request("GET", `/api/documents/${docId}/download?version=1`, {
      user: USERS.inv,
    });
    assert.equal(dlV1.status, 200);
    assert.deepEqual(dlV1.body, v1Content);

    const dlV2 = await srv.request("GET", `/api/documents/${docId}/download`, {
      user: USERS.inv,
    });
    assert.equal(dlV2.status, 200);
    assert.deepEqual(dlV2.body, v2Content);

    // Verify integrity as Auditor -> MATCH
    const verifyOk = await srv.request("POST", `/api/documents/${docId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.body.data.status, "MATCH");
    assert.equal(verifyOk.body.data.verified, true);
    assert.equal(verifyOk.body.data.chainValid, true);
    assert.equal(verifyOk.body.data.recordedHash, v2Hash);
    assert.equal(verifyOk.body.data.computedHash, v2Hash);

    // Tamper with stored v2 file on disk!
    const storedV2 = db._state.versions.find((v) => v.versionNumber === 2);
    const diskPath = storage.resolveSafePath(storedV2.storagePath);
    const bytes = await fs.readFile(diskPath);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    await fs.writeFile(diskPath, bytes);

    // Verify integrity after tampering -> MISMATCH + Alert created
    const verifyTampered = await srv.request("POST", `/api/documents/${docId}/verify`, {
      body: {},
      user: USERS.auditor,
    });
    assert.equal(verifyTampered.status, 200);
    assert.equal(verifyTampered.body.data.status, "MISMATCH");
    assert.equal(verifyTampered.body.data.verified, false);
    assert.equal(db._state.alerts.length, 1);
    assert.equal(db._state.alerts[0].type, "HASH_MISMATCH");

    // Download of tampered file fails with 422
    const dlTampered = await srv.request("GET", `/api/documents/${docId}/download`, {
      user: USERS.inv,
    });
    assert.equal(dlTampered.status, 422);
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
