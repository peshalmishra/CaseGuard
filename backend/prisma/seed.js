/**
 * prisma/seed.js — Idempotent Database Seed Script
 *
 * Seeds:
 *   - 8 demo users (one per UserRole), password read from process.env.DEMO_USER_PASSWORD
 *   - 2 demo cases with CaseAssignments
 *   - Sample Documents & DocumentVersions (hash-chained v1 -> v2)
 *   - Sample Evidence & EvidenceTransfers (hash-chained)
 *   - Sample EvidenceRelationships (AI + USER), DigitalSignature, LedgerBlocks, AuditLogs, Alert
 */

require("dotenv").config();

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const {
  PrismaClient,
  UserRole,
  CaseStatus,
  CasePriority,
  DocumentType,
  EvidenceType,
  EvidenceStatus,
  RelationshipEntityType,
  RelationshipEdgeType,
  RelationshipCreator,
  SignatureEntityType,
  LedgerEntityType,
  AlertType,
  AlertSeverity,
  AlertStatus,
} = require("@prisma/client");
const {
  GENESIS_HASH,
  sha256,
  computeBlockHash,
  computeAuditEntryHash,
  computeTransferEntryHash,
} = require("../src/utils/hash");
const {
  KEY_ALGORITHM,
  generateEncryptedKeyPair,
  isEcdsaP256KeyPair,
  signHashWithPrivateKey,
} = require("../src/utils/keys");

const prisma = new PrismaClient();

const DEMO_USERS = [
  {
    email: "admin@caseguard.gov",
    name: "Elena Vance",
    role: UserRole.ADMIN,
    badgeNumber: "A-0001",
    department: "Command & System Administration",
  },
  {
    email: "investigator@caseguard.gov",
    name: "Marcus Vance",
    role: UserRole.INVESTIGATING_OFFICER,
    badgeNumber: "D-4412",
    department: "Major Crimes Unit",
  },
  {
    email: "officer@caseguard.gov",
    name: "James Kelly",
    role: UserRole.POLICE_OFFICER,
    badgeNumber: "P-3420",
    department: "Patrol Division 7",
  },
  {
    email: "custodian@caseguard.gov",
    name: "Sarah Lin",
    role: UserRole.EVIDENCE_CUSTODIAN,
    badgeNumber: "E-2104",
    department: "Central Evidence Vault",
  },
  {
    email: "forensics@caseguard.gov",
    name: "Dr. Elena Rostova",
    role: UserRole.FORENSIC_OFFICER,
    badgeNumber: "F-5509",
    department: "Forensics & Ballistics Lab",
  },
  {
    email: "prosecutor@caseguard.gov",
    name: "Arthur Pendelton",
    role: UserRole.PROSECUTOR,
    badgeNumber: "DA-7710",
    department: "District Attorney Office",
  },
  {
    email: "court@caseguard.gov",
    name: "Claire Mercer",
    role: UserRole.COURT_OFFICER,
    badgeNumber: "CT-8821",
    department: "Superior Court Registry",
  },
  {
    email: "auditor@caseguard.gov",
    name: "Victor Hale",
    role: UserRole.AUDITOR,
    badgeNumber: "AU-9901",
    department: "Internal Affairs & Compliance",
  },
];

async function main() {
  const demoPassword = process.env.DEMO_USER_PASSWORD;
  if (!demoPassword) {
    throw new Error(
      "DEMO_USER_PASSWORD environment variable is required to run the seed script."
    );
  }

  const wrappingSecret = process.env.JWT_SECRET || "dev_secret_CHANGE_ME";
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  // 1. Seed 8 demo users (one per role)
  const usersByRole = {};
  for (const spec of DEMO_USERS) {
    const existing = await prisma.user.findUnique({ where: { email: spec.email } });
    if (existing) {
      const needsKeyPair = !isEcdsaP256KeyPair(
        existing.publicKey,
        existing.encryptedPrivateKey,
        wrappingSecret
      );
      const provisionedKeys = needsKeyPair
        ? generateEncryptedKeyPair(wrappingSecret)
        : null;
      usersByRole[spec.role] = await prisma.user.update({
        where: { id: existing.id },
        data: {
          name: spec.name,
          role: spec.role,
          badgeNumber: spec.badgeNumber,
          department: spec.department,
          passwordHash,
          isActive: true,
          ...(provisionedKeys
            ? {
                publicKey: provisionedKeys.publicKey,
                encryptedPrivateKey: provisionedKeys.encryptedPrivateKey,
              }
            : {}),
        },
      });
    } else {
      const { publicKey, encryptedPrivateKey } = generateEncryptedKeyPair(wrappingSecret);
      usersByRole[spec.role] = await prisma.user.create({
        data: {
          email: spec.email,
          name: spec.name,
          role: spec.role,
          badgeNumber: spec.badgeNumber,
          department: spec.department,
          passwordHash,
          isActive: true,
          mfaEnabled: false,
          publicKey,
          encryptedPrivateKey,
        },
      });
    }
  }

  const investigator = usersByRole[UserRole.INVESTIGATING_OFFICER];
  const officer = usersByRole[UserRole.POLICE_OFFICER];
  const custodian = usersByRole[UserRole.EVIDENCE_CUSTODIAN];
  const forensic = usersByRole[UserRole.FORENSIC_OFFICER];
  const prosecutor = usersByRole[UserRole.PROSECUTOR];

  // 2. Seed 2 demo cases
  const case1 = await prisma.case.upsert({
    where: { caseNumber: "CR-2026-0812" },
    update: {},
    create: {
      caseNumber: "CR-2026-0812",
      title: "Armed Robbery at First Metro Bank",
      crimeType: "Armed Robbery",
      description:
        "Armed burglary involving three masked suspects. Blue sedan spotted escaping westbound.",
      status: CaseStatus.UNDER_INVESTIGATION,
      priority: CasePriority.HIGH,
      incidentDate: new Date("2026-10-14T09:30:00.000Z"),
      location: "400 First Metro Plaza, Downtown Precinct",
      tags: ["Robbery", "Firearms", "Commercial"],
      createdById: investigator.id,
    },
  });

  const case2 = await prisma.case.upsert({
    where: { caseNumber: "CR-2026-1033" },
    update: {},
    create: {
      caseNumber: "CR-2026-1033",
      title: "Warehouse Arson & Insurance Fraud",
      crimeType: "Arson & Fraud",
      description:
        "Suspicious structural fire at Portside Logistics facility. Accelerant residues detected near electrical main.",
      status: CaseStatus.EVIDENCE_REVIEW,
      priority: CasePriority.CRITICAL,
      incidentDate: new Date("2026-11-04T02:40:00.000Z"),
      location: "Portside Logistics Warehouse #4, Harbor District",
      tags: ["Arson", "Fraud", "Forensics"],
      createdById: investigator.id,
    },
  });

  // 3. Seed CaseAssignments
  const assignments = [
    { caseId: case1.id, userId: investigator.id, roleOnCase: "LEAD_INVESTIGATOR" },
    { caseId: case1.id, userId: officer.id, roleOnCase: "FIRST_RESPONDER" },
    { caseId: case1.id, userId: forensic.id, roleOnCase: "FORENSIC_LEAD" },
    { caseId: case1.id, userId: prosecutor.id, roleOnCase: "ASSIGNED_PROSECUTOR" },
    { caseId: case2.id, userId: investigator.id, roleOnCase: "LEAD_INVESTIGATOR" },
    { caseId: case2.id, userId: custodian.id, roleOnCase: "EVIDENCE_CUSTODIAN" },
    { caseId: case2.id, userId: forensic.id, roleOnCase: "FORENSIC_LEAD" },
  ];

  for (const item of assignments) {
    await prisma.caseAssignment.upsert({
      where: { caseId_userId: { caseId: item.caseId, userId: item.userId } },
      update: { roleOnCase: item.roleOnCase },
      create: item,
    });
  }

  // Only create dependent demo documents, evidence, ledger blocks, audit logs, and alerts if fresh
  const existingLedgerCount = await prisma.ledgerBlock.count();
  if (existingLedgerCount === 0) {
    await prisma.$transaction(async (tx) => {
      // 4. Sample Documents + DocumentVersions
      const doc1 = await tx.document.create({
        data: {
          title: "Forensic Ballistics Report - First Metro",
          description: "Microscopic striation comparison for recovered 9mm projectile.",
          summary:
            "Microscopic striation analysis matching 9mm projectile recovered from bank security divider.",
          documentType: DocumentType.FORENSIC_LAB,
          caseId: case1.id,
          uploadedById: forensic.id,
          currentVersion: 2,
          isConfidential: false,
        },
      });

      const doc1V1Hash = sha256("seed:doc1:v1:ballistics-preliminary");
      const doc1V2Hash = sha256("seed:doc1:v2:ballistics-final-signed");

      const doc1V1 = await tx.documentVersion.create({
        data: {
          documentId: doc1.id,
          versionNumber: 1,
          sha256: doc1V1Hash,
          previousHash: null,
          authorId: forensic.id,
          reason: "Initial preliminary ballistics upload",
          storagePath: `documents/${doc1.id}/v1.enc`,
          iv: crypto.randomBytes(12).toString("hex"),
          authTag: crypto.randomBytes(16).toString("hex"),
          size: 1843200,
          mimeType: "application/pdf",
          originalFilename: "ballistics-preliminary.pdf",
        },
      });

      const doc1V2 = await tx.documentVersion.create({
        data: {
          documentId: doc1.id,
          versionNumber: 2,
          sha256: doc1V2Hash,
          previousHash: doc1V1Hash,
          authorId: forensic.id,
          reason: "Added peer-reviewed NIBIN striation match annex",
          storagePath: `documents/${doc1.id}/v2.enc`,
          iv: crypto.randomBytes(12).toString("hex"),
          authTag: crypto.randomBytes(16).toString("hex"),
          size: 2457600,
          mimeType: "application/pdf",
          originalFilename: "ballistics-final.pdf",
        },
      });

      const doc2 = await tx.document.create({
        data: {
          title: "Arson Accelerant Chromatography Analysis",
          description: "GC-MS laboratory report on debris samples from Warehouse #4.",
          summary:
            "Gas chromatography confirmed presence of medium petroleum distillate (kerosene) on debris samples.",
          documentType: DocumentType.FORENSIC_LAB,
          caseId: case2.id,
          uploadedById: forensic.id,
          currentVersion: 1,
          isConfidential: true,
        },
      });

      const doc2V1Hash = sha256("seed:doc2:v1:arson-gcms");
      await tx.documentVersion.create({
        data: {
          documentId: doc2.id,
          versionNumber: 1,
          sha256: doc2V1Hash,
          previousHash: null,
          authorId: forensic.id,
          reason: "Initial GC-MS accelerant lab report",
          storagePath: `documents/${doc2.id}/v1.enc`,
          iv: crypto.randomBytes(12).toString("hex"),
          authTag: crypto.randomBytes(16).toString("hex"),
          size: 5242880,
          mimeType: "application/pdf",
          originalFilename: "arson-accelerant-gcms.pdf",
        },
      });

      // 5. Sample Evidence + EvidenceTransfers (hash-chained)
      const ev1 = await tx.evidence.create({
        data: {
          evidenceNumber: "EV-2026-0812-01",
          title: "Glock 19 9mm Semi-Automatic Pistol",
          description:
            "Recovered from trash receptacle two blocks from robbery site. Serial number partially defaced.",
          type: EvidenceType.WEAPON,
          status: EvidenceStatus.SECURED,
          caseId: case1.id,
          collectedById: officer.id,
          currentCustodianId: custodian.id,
          collectionDate: new Date("2026-10-14T12:30:00.000Z"),
          collectionLocation: "Alleyway behind 420 First Metro Plaza",
          storageLocation: "Evidence Locker B-14, Secure Vault",
          sha256Hash: sha256("seed:evidence:EV-2026-0812-01"),
          notes: "Cleared and rendered safe at scene; packaged in tamper-evident box.",
        },
      });

      const t1At = new Date("2026-10-14T14:00:00.000Z");
      const t1Hash = computeTransferEntryHash({
        evidenceId: ev1.id,
        fromUserId: officer.id,
        toUserId: custodian.id,
        reason: "Intake into Central Evidence Vault Locker B-14",
        prevHash: GENESIS_HASH,
        transferredAt: t1At,
      });

      await tx.evidenceTransfer.create({
        data: {
          evidenceId: ev1.id,
          fromUserId: officer.id,
          toUserId: custodian.id,
          initiatedById: officer.id,
          status: "ACCEPTED",
          fromLocation: "Patrol Unit 7 Transport",
          toLocation: "Evidence Locker B-14, Secure Vault",
          reason: "Intake into Central Evidence Vault Locker B-14",
          conditionNotes: "Tamper seal #TS-88102 intact",
          prevHash: GENESIS_HASH,
          entryHash: t1Hash,
          signature: signHashWithPrivateKey(t1Hash, officer.encryptedPrivateKey, wrappingSecret),
          receiverSignature: signHashWithPrivateKey(
            t1Hash,
            custodian.encryptedPrivateKey,
            wrappingSecret
          ),
          transferredAt: t1At,
          acceptedAt: t1At,
        },
      });

      const ev2 = await tx.evidence.create({
        data: {
          evidenceNumber: "EV-2026-1033-04",
          title: "Burned Industrial Timer Circuit Board",
          description:
            "Remnants of delayed electronic ignition timing circuit collected from origin point of arson.",
          type: EvidenceType.PHYSICAL,
          status: EvidenceStatus.IN_LAB_ANALYSIS,
          caseId: case2.id,
          collectedById: investigator.id,
          currentCustodianId: forensic.id,
          collectionDate: new Date("2026-11-04T09:15:00.000Z"),
          collectionLocation: "Electrical Main Room, Warehouse #4",
          storageLocation: "Forensic Lab Bench #2 (Climate Controlled)",
          sha256Hash: sha256("seed:evidence:EV-2026-1033-04"),
          notes: "Submitted for microcontroller firmware extraction.",
        },
      });

      const t2At = new Date("2026-11-04T11:30:00.000Z");
      const t2Hash = computeTransferEntryHash({
        evidenceId: ev2.id,
        fromUserId: investigator.id,
        toUserId: forensic.id,
        reason: "Transfer to Forensics Lab for circuit board imaging",
        prevHash: GENESIS_HASH,
        transferredAt: t2At,
      });

      await tx.evidenceTransfer.create({
        data: {
          evidenceId: ev2.id,
          fromUserId: investigator.id,
          toUserId: forensic.id,
          initiatedById: investigator.id,
          status: "ACCEPTED",
          fromLocation: "Scene Evidence Kit #12",
          toLocation: "Forensic Lab Bench #2 (Climate Controlled)",
          reason: "Transfer to Forensics Lab for circuit board imaging",
          conditionNotes: "Anti-static bag sealed #AS-4419",
          prevHash: GENESIS_HASH,
          entryHash: t2Hash,
          signature: signHashWithPrivateKey(
            t2Hash,
            investigator.encryptedPrivateKey,
            wrappingSecret
          ),
          receiverSignature: signHashWithPrivateKey(
            t2Hash,
            forensic.encryptedPrivateKey,
            wrappingSecret
          ),
          transferredAt: t2At,
          acceptedAt: t2At,
        },
      });

      // 6. EvidenceRelationships (AI & USER)
      await tx.evidenceRelationship.createMany({
        data: [
          {
            sourceType: RelationshipEntityType.EVIDENCE,
            sourceId: ev1.id,
            targetType: RelationshipEntityType.DOCUMENT,
            targetId: doc1.id,
            edgeType: RelationshipEdgeType.SUPPORTS,
            confidence: 0.94,
            notes: "AI correlation between recovered 9mm firearm and ballistics striation report.",
            createdBy: RelationshipCreator.AI,
          },
          {
            sourceType: RelationshipEntityType.DOCUMENT,
            sourceId: doc2.id,
            targetType: RelationshipEntityType.EVIDENCE,
            targetId: ev2.id,
            edgeType: RelationshipEdgeType.DERIVED_FROM,
            confidence: 1.0,
            notes: "Lab analysis derived from debris surrounding ignition timer.",
            createdBy: RelationshipCreator.USER,
            createdByUserId: forensic.id,
          },
        ],
      });

      // 7. DigitalSignature
      await tx.digitalSignature.create({
        data: {
          entityType: SignatureEntityType.DOCUMENT_VERSION,
          entityId: doc1V2.id,
          documentVersionId: doc1V2.id,
          signerId: forensic.id,
          payloadHash: doc1V2Hash,
          signature: signHashWithPrivateKey(
            doc1V2Hash,
            forensic.encryptedPrivateKey,
            wrappingSecret
          ),
          algorithm: KEY_ALGORITHM,
        },
      });

      // 8. Hash-linked LedgerBlocks
      const b1At = new Date("2026-10-14T11:00:00.000Z");
      const b1Payload = sha256(`CASE:${case1.id}:CREATE`);
      const b1Hash = computeBlockHash({
        blockIndex: 1,
        entityType: LedgerEntityType.CASE,
        entityId: case1.id,
        action: "CASE_CREATED",
        payloadHash: b1Payload,
        previousHash: GENESIS_HASH,
        anchoredAt: b1At,
      });

      const b2At = new Date("2026-10-14T14:00:00.000Z");
      const b2Payload = ev1.sha256Hash;
      const b2Hash = computeBlockHash({
        blockIndex: 2,
        entityType: LedgerEntityType.EVIDENCE,
        entityId: ev1.id,
        action: "EVIDENCE_REGISTERED",
        payloadHash: b2Payload,
        previousHash: b1Hash,
        anchoredAt: b2At,
      });

      const b3At = new Date("2026-10-16T15:20:00.000Z");
      const b3Payload = doc1V2Hash;
      const b3Hash = computeBlockHash({
        blockIndex: 3,
        entityType: LedgerEntityType.DOCUMENT_VERSION,
        entityId: doc1V2.id,
        action: "DOCUMENT_VERSION_ANCHORED",
        payloadHash: b3Payload,
        previousHash: b2Hash,
        anchoredAt: b3At,
      });

      await tx.ledgerBlock.createMany({
        data: [
          {
            blockIndex: 1,
            entityType: LedgerEntityType.CASE,
            entityId: case1.id,
            action: "CASE_CREATED",
            payloadHash: b1Payload,
            previousHash: GENESIS_HASH,
            blockHash: b1Hash,
            metadata: { caseNumber: case1.caseNumber },
            anchoredAt: b1At,
          },
          {
            blockIndex: 2,
            entityType: LedgerEntityType.EVIDENCE,
            entityId: ev1.id,
            action: "EVIDENCE_REGISTERED",
            payloadHash: b2Payload,
            previousHash: b1Hash,
            blockHash: b2Hash,
            metadata: { evidenceNumber: ev1.evidenceNumber },
            anchoredAt: b2At,
          },
          {
            blockIndex: 3,
            entityType: LedgerEntityType.DOCUMENT_VERSION,
            entityId: doc1V2.id,
            action: "DOCUMENT_VERSION_ANCHORED",
            payloadHash: b3Payload,
            previousHash: b2Hash,
            blockHash: b3Hash,
            metadata: { documentId: doc1.id, versionNumber: 2 },
            anchoredAt: b3At,
          },
        ],
      });

      await tx.documentVersion.update({
        where: { id: doc1V1.id },
        data: { blockchainTxHash: b1Hash },
      });
      await tx.documentVersion.update({
        where: { id: doc1V2.id },
        data: { blockchainTxHash: b3Hash },
      });
      await tx.evidence.update({
        where: { id: ev1.id },
        data: { blockchainTxHash: b2Hash },
      });

      // 9. Hash-chained AuditLogs
      const a1At = new Date("2026-10-14T11:00:00.000Z");
      const a1Meta = { caseNumber: case1.caseNumber };
      const a1Hash = computeAuditEntryHash({
        action: "CASE_CREATED",
        entityType: "CASE",
        entityId: case1.id,
        userId: investigator.id,
        caseId: case1.id,
        metadata: a1Meta,
        prevHash: GENESIS_HASH,
        createdAt: a1At,
      });

      const a2At = new Date("2026-10-14T14:00:00.000Z");
      const a2Meta = { evidenceNumber: ev1.evidenceNumber, toUserId: custodian.id };
      const a2Hash = computeAuditEntryHash({
        action: "EVIDENCE_TRANSFERRED",
        entityType: "EVIDENCE",
        entityId: ev1.id,
        userId: officer.id,
        caseId: case1.id,
        metadata: a2Meta,
        prevHash: a1Hash,
        createdAt: a2At,
      });

      await tx.auditLog.createMany({
        data: [
          {
            action: "CASE_CREATED",
            entityType: "CASE",
            entityId: case1.id,
            userId: investigator.id,
            caseId: case1.id,
            metadata: a1Meta,
            prevHash: GENESIS_HASH,
            entryHash: a1Hash,
            createdAt: a1At,
          },
          {
            action: "EVIDENCE_TRANSFERRED",
            entityType: "EVIDENCE",
            entityId: ev1.id,
            userId: officer.id,
            caseId: case1.id,
            metadata: a2Meta,
            prevHash: a1Hash,
            entryHash: a2Hash,
            createdAt: a2At,
          },
        ],
      });

      // 10. Sample Alert
      await tx.alert.create({
        data: {
          type: AlertType.CUSTODY_ANOMALY,
          severity: AlertSeverity.MEDIUM,
          status: AlertStatus.OPEN,
          entityRefs: [
            { entityType: "EVIDENCE", entityId: ev2.id },
            { entityType: "CASE", entityId: case2.id },
          ],
          message:
            "Evidence EV-2026-1033-04 has remained in lab analysis beyond standard 48-hour check-in threshold.",
          details: { thresholdHours: 48, currentLocation: ev2.storageLocation },
        },
      });
    });
  }

  console.log(
    `Seeded ${DEMO_USERS.length} users (all 8 roles), 2 cases, sample documents, evidence, ledger blocks, audit logs, and alert.`
  );
}

main()
  .catch((err) => {
    console.error("Seed error:", err.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
