const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_for_signatures_tests";

const responseFormatter = require("../src/middleware/responseFormatter");
const errorHandler = require("../src/middleware/errorHandler");
const { createAuthenticate, signAccessToken } = require("../src/middleware/auth");
const { createUploadMiddleware } = require("../src/middleware/upload");
const { LocalEncryptedStorage } = require("../src/services/storage/LocalEncryptedStorage");
const { createAuthRouter, createLoginRateLimiter } = require("../src/routes/auth");
const { createUsersRouter } = require("../src/routes/users");
const { createCasesRouter } = require("../src/routes/cases");
const { createDocumentsRouter } = require("../src/routes/documents");
const {
  KEY_ALGORITHM,
  generateEncryptedKeyPair,
  isEcdsaP256KeyPair,
} = require("../src/utils/keys");
const { sha256 } = require("../src/utils/hash");

async function createSignatureMockDb() {
  const passwordHash = await bcrypt.hash("SigTestPass123!", 10);
  const invKeys = generateEncryptedKeyPair();
  const prosKeys = generateEncryptedKeyPair();

  const initialUsers = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      email: "admin@caseguard.gov",
      name: "Elena Vance",
      role: "ADMIN",
      badgeNumber: "A-0001",
      department: "Command",
      passwordHash,
      ...generateEncryptedKeyPair(),
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      email: "investigator@caseguard.gov",
      name: "Marcus Vance",
      role: "INVESTIGATING_OFFICER",
      badgeNumber: "D-4412",
      department: "Major Crimes",
      passwordHash,
      ...invKeys,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      email: "prosecutor@caseguard.gov",
      name: "Arthur Pendelton",
      role: "PROSECUTOR",
      badgeNumber: "DA-7710",
      department: "District Attorney",
      passwordHash,
      ...prosKeys,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      email: "auditor@caseguard.gov",
      name: "Victor Hale",
      role: "AUDITOR",
      badgeNumber: "AU-9901",
      department: "Compliance",
      passwordHash,
      publicKey: null,
      encryptedPrivateKey: null,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "55555555-5555-4555-8555-555555555555",
      email: "officer@caseguard.gov",
      name: "James Kelly",
      role: "POLICE_OFFICER",
      badgeNumber: "P-3420",
      department: "Patrol",
      passwordHash,
      publicKey: null, // tests first-login keypair generation
      encryptedPrivateKey: null,
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "66666666-6666-4666-8666-666666666666",
      email: "unassigned@caseguard.gov",
      name: "Unassigned Forensic",
      role: "FORENSIC_OFFICER",
      badgeNumber: "F-0009",
      department: "Forensics",
      passwordHash,
      ...generateEncryptedKeyPair(),
      isActive: true,
      mfaEnabled: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const caseId = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
  const cases = new Map([
    [
      caseId,
      {
        id: caseId,
        caseNumber: "CR-2026-0999",
        title: "ECDSA Signature Verification Case",
        createdById: initialUsers[1].id,
      },
    ],
  ]);
  const assignments = [
    { caseId, userId: initialUsers[1].id, roleOnCase: "LEAD_INVESTIGATOR", removedAt: null },
    { caseId, userId: initialUsers[2].id, roleOnCase: "ASSIGNED_PROSECUTOR", removedAt: null },
    { caseId, userId: initialUsers[4].id, roleOnCase: "FIRST_RESPONDER", removedAt: null },
  ];

  const documents = new Map();
  const versions = [];
  const digitalSignatures = [];
  const refreshTokens = new Map();
  const loginHistory = [];
  const auditLogs = [];
  const alerts = [];
  let seq = 1;
  let idCounter = 1;

  const nextUuid = () => `cccccccc-cccc-4ccc-8ccc-${String(idCounter++).padStart(12, "0")}`;
  const pickSelect = (rec, select) => {
    if (!select) return { ...rec };
    const out = {};
    for (const k of Object.keys(select)) if (select[k]) out[k] = rec[k];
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
        return found ? pickSelect(found, select) : null;
      },
      findMany: async ({ select }) => [...users.values()].map((u) => pickSelect(u, select)),
      count: async () => users.size,
      create: async ({ data, select }) => {
        const rec = {
          id: nextUuid(),
          createdAt: new Date(),
          updatedAt: new Date(),
          lastLoginAt: null,
          ...data,
        };
        users.set(rec.id, rec);
        return pickSelect(rec, select);
      },
      update: async ({ where, data, select }) => {
        const u = users.get(where.id);
        Object.assign(u, data, { updatedAt: new Date() });
        return pickSelect(u, select);
      },
    },
    refreshToken: {
      create: async ({ data }) => {
        const rec = { id: `sess-${idCounter++}`, revokedAt: null, createdAt: new Date(), ...data };
        refreshTokens.set(rec.id, rec);
        return rec;
      },
      findUnique: async ({ where, select }) => {
        const found = refreshTokens.get(where.id) || null;
        return found ? pickSelect(found, select) : null;
      },
    },
    loginHistory: {
      create: async ({ data }) => {
        const rec = { id: `lh-${idCounter++}`, createdAt: new Date(), ...data };
        loginHistory.push(rec);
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
          out.versions = versions
            .filter((v) => v.documentId === d.id)
            .sort((a, b) => b.versionNumber - a.versionNumber)
            .map((v) => ({
              ...v,
              author: users.get(v.authorId),
              signatures: digitalSignatures
                .filter((s) => s.documentVersionId === v.id)
                .map((s) => ({ ...s, signer: users.get(s.signerId) })),
            }));
        }
        return out;
      },
      findMany: async () => [],
      count: async () => documents.size,
      update: async ({ where, data }) => {
        const d = documents.get(where.id);
        Object.assign(d, data, { updatedAt: new Date() });
        return { ...d, uploadedBy: users.get(d.uploadedById), case: cases.get(d.caseId) };
      },
    },
    documentVersion: {
      create: async ({ data }) => {
        const rec = { id: nextUuid(), createdAt: new Date(), ...data };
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
                    .sort((a, b) => new Date(a.signedAt) - new Date(b.signedAt))
                    .map((s) => ({ ...s, signer: users.get(s.signerId) })),
                }
              : {}),
          }));
        if (orderBy?.versionNumber === "asc") {
          list.sort((a, b) => a.versionNumber - b.versionNumber);
        } else if (orderBy?.versionNumber === "desc") {
          list.sort((a, b) => b.versionNumber - a.versionNumber);
        }
        return list;
      },
    },
    digitalSignature: {
      create: async ({ data }) => {
        const rec = { id: nextUuid(), signedAt: new Date(), ...data };
        digitalSignatures.push(rec);
        return { ...rec, signer: users.get(rec.signerId) };
      },
      findFirst: async ({ where }) => {
        const found =
          digitalSignatures.find((s) =>
            Object.entries(where).every(([k, val]) => s[k] === val)
          ) || null;
        return found ? { ...found } : null;
      },
      findMany: async ({ where }) =>
        digitalSignatures
          .filter((s) => Object.entries(where).every(([k, val]) => s[k] === val))
          .sort((a, b) => new Date(a.signedAt) - new Date(b.signedAt))
          .map((s) => ({ ...s, signer: users.get(s.signerId) })),
    },
    auditLog: {
      findFirst: async () => (auditLogs.length ? auditLogs[auditLogs.length - 1] : null),
      create: async ({ data }) => {
        const rec = { id: nextUuid(), sequence: seq++, ...data };
        auditLogs.push(rec);
        return rec;
      },
    },
    alert: {
      create: async ({ data }) => {
        const rec = { id: nextUuid(), createdAt: new Date(), ...data };
        alerts.push(rec);
        return rec;
      },
    },
    $transaction: async (fn) => fn(db),
    _state: {
      caseId,
      users: Object.fromEntries(initialUsers.map((u) => [u.role, u])),
      usersMap: users,
      documents,
      versions,
      digitalSignatures,
      auditLogs,
      alerts,
    },
  };

  return db;
}

function buildMultipartBody(fields, fileField) {
  const boundary = "----CaseGuardSigTestBoundary9b2c1d";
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

async function startSigServer(db, storage) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(responseFormatter);

  const authMiddleware = createAuthenticate(db);
  const uploadMiddleware = createUploadMiddleware({ maxSizeMb: 2 });

  app.use(
    "/api/auth",
    createAuthRouter({
      db,
      rateLimiter: createLoginRateLimiter({ max: 100, windowMs: 60000 }),
    })
  );
  app.use("/api/users", createUsersRouter({ db, authMiddleware }));
  app.use("/api/cases", createCasesRouter({ db, authMiddleware, storage, uploadMiddleware }));
  app.use(
    "/api/documents",
    createDocumentsRouter({ db, storage, authMiddleware, uploadMiddleware })
  );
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

test("ECDSA P-256 keypair is generated on user creation and on first login (and private key is never returned)", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-sig-keys-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  const db = await createSignatureMockDb();
  const srv = await startSigServer(db, storage);

  try {
    const admin = db._state.users.ADMIN;
    const createRes = await srv.request("POST", "/api/users", {
      body: {
        name: "Court Signer",
        email: "courtsigner@caseguard.gov",
        password: "StrongPassword123!",
        role: "COURT_OFFICER",
      },
      user: admin,
    });
    assert.equal(createRes.status, 201);
    const createdUser = createRes.body.data.user;
    assert.equal(createdUser.encryptedPrivateKey, undefined);
    assert.ok(createdUser.publicKey, "Created user must receive plaintext SPKI publicKey");

    const pubObj = crypto.createPublicKey(createdUser.publicKey);
    assert.equal(pubObj.asymmetricKeyType, "ec");
    assert.equal(pubObj.asymmetricKeyDetails.namedCurve, "prime256v1");

    const storedUser = db._state.usersMap.get(createdUser.id);
    assert.equal(isEcdsaP256KeyPair(storedUser.publicKey, storedUser.encryptedPrivateKey), true);

    // Existing user with null keys receives an ECDSA P-256 keypair on first login
    const officer = db._state.users.POLICE_OFFICER;
    assert.equal(officer.publicKey, null);
    const loginRes = await srv.request("POST", "/api/auth/login", {
      body: { email: officer.email, password: "SigTestPass123!" },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.user.encryptedPrivateKey, undefined);
    assert.ok(loginRes.body.data.user.publicKey);

    const updatedOfficer = db._state.usersMap.get(officer.id);
    assert.equal(
      isEcdsaP256KeyPair(updatedOfficer.publicKey, updatedOfficer.encryptedPrivateKey),
      true
    );
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("ECDSA P-256 signing, valid verification, invalidation on hash change, wrong signer key, RBAC & audit logging", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "caseguard-sig-flow-"));
  const storage = new LocalEncryptedStorage({
    rootDir: tmpDir,
    encryptionKey: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  });
  const db = await createSignatureMockDb();
  const srv = await startSigServer(db, storage);

  try {
    const inv = db._state.users.INVESTIGATING_OFFICER;
    const pros = db._state.users.PROSECUTOR;
    const auditor = db._state.users.AUDITOR;
    const police = db._state.users.POLICE_OFFICER;
    const unassigned = db._state.users.FORENSIC_OFFICER;

    // 1. Upload document v1
    const docContent = Buffer.from("%PDF-1.4 Chain of Custody Sworn Affidavit v1");
    const docHash = sha256(docContent);
    const uploadMulti = buildMultipartBody(
      { title: "Sworn Search Warrant Affidavit", documentType: "AFFIDAVIT" },
      { filename: "affidavit.pdf", mimeType: "application/pdf", buffer: docContent }
    );
    const uploadRes = await srv.request("POST", `/api/cases/${db._state.caseId}/documents`, {
      body: uploadMulti.body,
      contentType: uploadMulti.contentType,
      user: inv,
    });
    assert.equal(uploadRes.status, 201);
    const docId = uploadRes.body.data.document.id;

    // 2. Disallowed roles & unassigned users cannot sign (403)
    const audSign = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: auditor,
    });
    assert.equal(audSign.status, 403);

    const policeSign = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: police,
    });
    assert.equal(policeSign.status, 403);

    const unassignedSign = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: unassigned,
    });
    assert.equal(unassignedSign.status, 403);

    // 3. Valid signature by Investigating Officer
    const signRes = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: inv,
    });
    assert.equal(signRes.status, 201);
    assert.equal(signRes.body.data.signature.algorithm, KEY_ALGORITHM);
    assert.equal(signRes.body.data.signature.payloadHash, docHash);
    assert.equal(signRes.body.data.signature.valid, true);
    assert.equal(signRes.body.data.signature.status, "VALID");
    assert.equal(signRes.body.data.signature.signer.id, inv.id);

    // Audit log recorded DOCUMENT_SIGNED
    assert.ok(
      db._state.auditLogs.some(
        (l) => l.action === "DOCUMENT_SIGNED" && l.entityId === docId && l.userId === inv.id
      )
    );

    // Duplicate sign by same signer rejected with 409
    const dupSign = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: inv,
    });
    assert.equal(dupSign.status, 409);

    // Co-sign by assigned Prosecutor succeeds
    const prosSign = await srv.request("POST", `/api/documents/${docId}/versions/1/sign`, {
      body: {},
      user: pros,
    });
    assert.equal(prosSign.status, 201);

    // 4. GET verify-signature -> VALID (and audit-logged)
    const verifySigOk = await srv.request(
      "GET",
      `/api/documents/${docId}/versions/1/verify-signature`,
      { user: auditor }
    );
    assert.equal(verifySigOk.status, 200);
    assert.equal(verifySigOk.body.data.valid, true);
    assert.equal(verifySigOk.body.data.status, "VALID");
    assert.equal(verifySigOk.body.data.signatureCount, 2);
    assert.equal(verifySigOk.body.data.invalidCount, 0);
    assert.ok(verifySigOk.body.data.signatures.every((s) => s.valid === true));
    assert.ok(
      db._state.auditLogs.some(
        (l) =>
          l.action === "DOCUMENT_SIGNATURE_VERIFIED" &&
          l.entityId === docId &&
          l.userId === auditor.id
      )
    );

    // 5. Existing POST /verify includes signature verification -> MATCH + signaturesValid: true
    const verifyDocOk = await srv.request("POST", `/api/documents/${docId}/verify`, {
      body: {},
      user: auditor,
    });
    assert.equal(verifyDocOk.status, 200);
    assert.equal(verifyDocOk.body.data.status, "MATCH");
    assert.equal(verifyDocOk.body.data.verified, true);
    assert.equal(verifyDocOk.body.data.signaturesValid, true);
    assert.equal(verifyDocOk.body.data.signaturesStatus, "VALID");
    assert.equal(verifyDocOk.body.data.signatureCount, 2);

    // 6. Test INVALID after the version SHA-256 hash changes
    const targetVersion = db._state.versions.find((v) => v.documentId === docId);
    const originalSha256 = targetVersion.sha256;
    targetVersion.sha256 = sha256("tampered-version-hash");

    const verifySigHashChanged = await srv.request(
      "GET",
      `/api/documents/${docId}/versions/1/verify-signature`,
      { user: auditor }
    );
    assert.equal(verifySigHashChanged.status, 200);
    assert.equal(verifySigHashChanged.body.data.valid, false);
    assert.equal(verifySigHashChanged.body.data.status, "INVALID");
    assert.equal(verifySigHashChanged.body.data.invalidCount, 2);
    assert.ok(
      db._state.auditLogs.some(
        (l) => l.action === "DOCUMENT_SIGNATURE_INVALID" && l.entityId === docId
      )
    );

    const verifyDocHashChanged = await srv.request("POST", `/api/documents/${docId}/verify`, {
      body: {},
      user: auditor,
    });
    assert.equal(verifyDocHashChanged.status, 200);
    assert.equal(verifyDocHashChanged.body.data.status, "MISMATCH");
    assert.equal(verifyDocHashChanged.body.data.verified, false);
    assert.equal(verifyDocHashChanged.body.data.signaturesValid, false);

    // Restore original SHA-256 hash so file matches again
    targetVersion.sha256 = originalSha256;

    // 7. Test INVALID with WRONG signer public key (even though file & hash are intact!)
    const invUserRecord = db._state.usersMap.get(inv.id);
    const wrongKeys = generateEncryptedKeyPair();
    invUserRecord.publicKey = wrongKeys.publicKey; // replace signer public key

    const verifySigWrongKey = await srv.request(
      "GET",
      `/api/documents/${docId}/versions/1/verify-signature`,
      { user: auditor }
    );
    assert.equal(verifySigWrongKey.status, 200);
    assert.equal(verifySigWrongKey.body.data.valid, false);
    assert.equal(verifySigWrongKey.body.data.status, "INVALID");
    assert.equal(verifySigWrongKey.body.data.invalidCount, 1);

    const invSigResult = verifySigWrongKey.body.data.signatures.find(
      (s) => s.signerId === inv.id
    );
    const prosSigResult = verifySigWrongKey.body.data.signatures.find(
      (s) => s.signerId === pros.id
    );
    assert.equal(invSigResult.valid, false);
    assert.equal(invSigResult.status, "INVALID");
    assert.equal(prosSigResult.valid, true);
    assert.equal(prosSigResult.status, "VALID");

    // Existing POST /verify also fails when wrong signer key makes signature invalid
    const verifyDocWrongKey = await srv.request("POST", `/api/documents/${docId}/verify`, {
      body: {},
      user: auditor,
    });
    assert.equal(verifyDocWrongKey.status, 200);
    assert.equal(verifyDocWrongKey.body.data.status, "MISMATCH");
    assert.equal(verifyDocWrongKey.body.data.verified, false);
    assert.equal(verifyDocWrongKey.body.data.signaturesValid, false);
    assert.equal(verifyDocWrongKey.body.data.signaturesStatus, "INVALID");
    assert.ok(
      db._state.alerts.some((a) => a.type === "HASH_MISMATCH"),
      "Invalid signature in /verify must raise HASH_MISMATCH alert"
    );
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
