const test = require("node:test");
const assert = require("node:assert/strict");
const { UserRole } = require("@prisma/client");
const {
  GENESIS_HASH,
  sha256,
  canonicalJson,
  computeBlockHash,
  computeAuditEntryHash,
  computeTransferEntryHash,
  verifyHashChain,
} = require("../src/utils/hash");

test("sha256 produces deterministic 64-character hex digest", () => {
  const h1 = sha256("caseguard-evidence");
  const h2 = sha256(Buffer.from("caseguard-evidence", "utf8"));
  assert.equal(h1, h2);
  assert.match(h1, /^[a-f0-9]{64}$/);
});

test("canonicalJson normalizes key order deterministically", () => {
  const a = canonicalJson({ b: 2, a: 1, nested: { z: true, m: false } });
  const b = canonicalJson({ nested: { m: false, z: true }, a: 1, b: 2 });
  assert.equal(a, b);
});

test("LedgerBlock hash chain verifies valid blocks and detects tampering", () => {
  const t1 = "2026-10-14T11:00:00.000Z";
  const t2 = "2026-10-14T12:00:00.000Z";

  const b1 = {
    blockIndex: 1,
    entityType: "CASE",
    entityId: "case-1",
    action: "CASE_CREATED",
    payloadHash: sha256("case-1"),
    previousHash: GENESIS_HASH,
    anchoredAt: t1,
  };
  b1.blockHash = computeBlockHash(b1);

  const b2 = {
    blockIndex: 2,
    entityType: "EVIDENCE",
    entityId: "ev-1",
    action: "EVIDENCE_REGISTERED",
    payloadHash: sha256("ev-1"),
    previousHash: b1.blockHash,
    anchoredAt: t2,
  };
  b2.blockHash = computeBlockHash(b2);

  const ok = verifyHashChain([b1, b2], computeBlockHash, {
    prevField: "previousHash",
    hashField: "blockHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.deepEqual(ok, { valid: true, brokenAtIndex: null, reason: null });

  // Tamper payloadHash on block 1
  const tampered = [{ ...b1, payloadHash: sha256("tampered") }, b2];
  const badPayload = verifyHashChain(tampered, computeBlockHash, {
    prevField: "previousHash",
    hashField: "blockHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.equal(badPayload.valid, false);
  assert.equal(badPayload.brokenAtIndex, 0);

  // Break previousHash link on block 2
  const brokenLink = [b1, { ...b2, previousHash: GENESIS_HASH }];
  const badLink = verifyHashChain(brokenLink, computeBlockHash, {
    prevField: "previousHash",
    hashField: "blockHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.equal(badLink.valid, false);
  assert.equal(badLink.brokenAtIndex, 1);
});

test("AuditLog hash chain verifies valid entries and detects tampering", () => {
  const e1 = {
    action: "CASE_CREATED",
    entityType: "CASE",
    entityId: "case-1",
    userId: "user-1",
    caseId: "case-1",
    metadata: { caseNumber: "CR-2026-0812" },
    prevHash: GENESIS_HASH,
    createdAt: "2026-10-14T11:00:00.000Z",
  };
  e1.entryHash = computeAuditEntryHash(e1);

  const e2 = {
    action: "EVIDENCE_TRANSFERRED",
    entityType: "EVIDENCE",
    entityId: "ev-1",
    userId: "user-2",
    caseId: "case-1",
    metadata: { toUserId: "user-3" },
    prevHash: e1.entryHash,
    createdAt: "2026-10-14T14:00:00.000Z",
  };
  e2.entryHash = computeAuditEntryHash(e2);

  const ok = verifyHashChain([e1, e2], computeAuditEntryHash, {
    prevField: "prevHash",
    hashField: "entryHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.equal(ok.valid, true);

  const tampered = [e1, { ...e2, action: "CASE_DELETED" }];
  const bad = verifyHashChain(tampered, computeAuditEntryHash, {
    prevField: "prevHash",
    hashField: "entryHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.brokenAtIndex, 1);
});

test("EvidenceTransfer hash chain verifies custody chain", () => {
  const tr1 = {
    evidenceId: "ev-1",
    fromUserId: "u1",
    toUserId: "u2",
    reason: "Vault intake",
    prevHash: GENESIS_HASH,
    transferredAt: "2026-10-14T14:00:00.000Z",
  };
  tr1.entryHash = computeTransferEntryHash(tr1);

  const ok = verifyHashChain([tr1], computeTransferEntryHash, {
    prevField: "prevHash",
    hashField: "entryHash",
    genesisPrev: GENESIS_HASH,
  });
  assert.equal(ok.valid, true);
});

test("Prisma UserRole enum contains all 8 required RBAC roles", () => {
  const expectedRoles = [
    "ADMIN",
    "INVESTIGATING_OFFICER",
    "POLICE_OFFICER",
    "EVIDENCE_CUSTODIAN",
    "FORENSIC_OFFICER",
    "PROSECUTOR",
    "COURT_OFFICER",
    "AUDITOR",
  ];
  assert.deepEqual(Object.keys(UserRole).sort(), [...expectedRoles].sort());
});
