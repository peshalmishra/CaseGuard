/**
 * services/integrityService.js — Joint Cryptographic Integrity Verification
 *
 * Jointly checks:
 *   - Recomputed encrypted file SHA-256 vs DB recorded hash vs LedgerBlock dataHash
 *   - Document previousHash version chain continuity
 *   - ECDSA P-256 digital signatures (+ signature ledger anchors)
 *   - LedgerBlock metadataHash integrity
 *   - Evidence custody chain hash links + custodian continuity (gap detection)
 *   - Global Ledger & AuditLog hash chains
 */

const defaultPrisma = require("../config/database");
const { LocalEncryptedStorage } = require("./storage/LocalEncryptedStorage");
const { PostgresLedger, computeMetadataHash } = require("./ledger/PostgresLedger");
const { AuditService } = require("./auditService");
const {
  SAFE_ACTOR_SELECT,
  SAFE_SIGNER_SELECT,
  evaluateVersionSignatures,
} = require("./documentService");
const { verifyCustodyAndChain } = require("./evidenceService");
const { sha256, canonicalJson } = require("../utils/hash");

function buildCheck(key, label, passed, details, extra = {}) {
  return {
    key,
    label,
    passed: Boolean(passed),
    status: passed ? "PASS" : "FAIL",
    details,
    ...extra,
  };
}

function computeScore(checks) {
  if (!checks || checks.length === 0) return 100;
  const passed = checks.filter((c) => c.passed).length;
  return Math.round((passed / checks.length) * 100);
}

class IntegrityService {
  /**
   * Verify a document across file storage, DB version chain, ECDSA P-256 signatures,
   * and LedgerBlock anchors + metadata hashes.
   */
  static async verifyDocument(
    documentId,
    {
      db = defaultPrisma,
      storage = new LocalEncryptedStorage(),
      ledger = null,
      user = null,
      ipAddress = null,
      userAgent = null,
      audit = true,
    } = {}
  ) {
    const activeLedger = ledger || new PostgresLedger({ db });
    const doc = await db.document.findUnique({
      where: { id: documentId },
      include: {
        case: { select: { id: true, caseNumber: true, title: true } },
        uploadedBy: { select: SAFE_ACTOR_SELECT },
        versions: {
          orderBy: { versionNumber: "asc" },
          include: {
            author: { select: SAFE_ACTOR_SELECT },
            signatures: {
              include: { signer: { select: SAFE_SIGNER_SELECT } },
              orderBy: { signedAt: "asc" },
            },
          },
        },
      },
    });

    if (!doc) return null;

    const versions = doc.versions || [];
    let fileHashPassed = versions.length > 0;
    let fileHashDetails =
      versions.length > 0
        ? "All decrypted version files match their recorded SHA-256 hashes."
        : "No document versions found.";

    let prevChainPassed = versions.length > 0;
    let prevChainDetails =
      versions.length > 0
        ? "All version previousHash links are continuous from v1."
        : "No document versions found.";

    let ledgerAnchorPassed = versions.length > 0;
    let ledgerAnchorDetails =
      versions.length > 0
        ? "All document versions match their anchored LedgerBlock records."
        : "No document versions found.";

    let signaturePassed = true;
    let signatureDetails = "No digital signatures recorded (unsigned).";
    let totalSignatures = 0;

    let metadataHashPassed = true;
    let metadataHashDetails = "All ledger block metadataHash digests match block metadata.";

    const ledgerBlocks = [];
    const versionSummaries = [];

    for (let i = 0; i < versions.length; i += 1) {
      const ver = versions[i];
      const expectedPrev = i === 0 ? null : versions[i - 1].sha256;
      const prevOk = (ver.previousHash || null) === expectedPrev;
      if (!prevOk) {
        prevChainPassed = false;
        prevChainDetails = `Version v${ver.versionNumber} previousHash does not match v${
          ver.versionNumber - 1
        } sha256.`;
      }

      // 1. Recompute file hash vs DB recorded hash
      let computedFileHash = null;
      let verFileOk = false;
      try {
        const plaintext = await storage.get(ver.storagePath, {
          iv: ver.iv,
          authTag: ver.authTag,
        });
        computedFileHash = sha256(plaintext);
        verFileOk = computedFileHash === ver.sha256;
        if (!verFileOk) {
          fileHashPassed = false;
          fileHashDetails = `v${ver.versionNumber} decrypted file SHA-256 does not match DB recorded hash.`;
        }
      } catch (err) {
        fileHashPassed = false;
        fileHashDetails =
          err.code === "ENOENT"
            ? `v${ver.versionNumber} encrypted file is missing from storage.`
            : `v${ver.versionNumber} AES-256-GCM decryption failed (file altered or corrupted).`;
      }

      // 2. Compare recorded hash vs LedgerBlock + verify block integrity & metadataHash
      const verBlocks = await activeLedger.getByEntity("DOCUMENT_VERSION", ver.id);
      let verLedgerOk = true;
      if (verBlocks.length === 0) {
        verLedgerOk = false;
        ledgerAnchorPassed = false;
        ledgerAnchorDetails = `v${ver.versionNumber} has no LedgerBlock anchor.`;
      } else {
        for (const blk of verBlocks) {
          ledgerBlocks.push(blk);
          const verifyBlk = await activeLedger.verify(blk.id);
          if (!verifyBlk.valid) {
            verLedgerOk = false;
            ledgerAnchorPassed = false;
            ledgerAnchorDetails =
              verifyBlk.reason || `LedgerBlock #${blk.blockIndex} verification failed.`;
          } else if (blk.dataHash !== ver.sha256) {
            verLedgerOk = false;
            ledgerAnchorPassed = false;
            ledgerAnchorDetails = `v${ver.versionNumber} DB hash differs from anchored LedgerBlock #${blk.blockIndex} dataHash.`;
          }

          if (blk.metadataHash) {
            const expectedMetaHash = computeMetadataHash(blk.metadata);
            if (blk.metadataHash !== expectedMetaHash) {
              metadataHashPassed = false;
              metadataHashDetails = `LedgerBlock #${blk.blockIndex} metadataHash mismatch.`;
            }
          }
        }
      }

      // 3. Verify ECDSA P-256 signatures + signature ledger blocks
      const sigEval = evaluateVersionSignatures(ver.sha256, ver.signatures || []);
      totalSignatures += sigEval.signatureCount;
      if (sigEval.invalidCount > 0) {
        signaturePassed = false;
        signatureDetails =
          sigEval.signatures.find((s) => !s.valid)?.reason ||
          `Invalid ECDSA P-256 signature on v${ver.versionNumber}.`;
      } else if (sigEval.signatureCount > 0 && signaturePassed) {
        signatureDetails = `All ${totalSignatures} ECDSA P-256 signature(s) verified against current hashes and ledger.`;
      }

      for (const sig of sigEval.signatures) {
        const sigBlocks = await activeLedger.getByEntity("DIGITAL_SIGNATURE", sig.id);
        for (const sBlk of sigBlocks) {
          ledgerBlocks.push(sBlk);
          const verifySigBlk = await activeLedger.verify(sBlk.id);
          const expectedSigDigest = sha256(
            canonicalJson({
              signatureId: sig.id,
              documentId: doc.id,
              documentVersionId: ver.id,
              payloadHash: sig.payloadHash,
              signature: sig.signature,
              signerId: sig.signerId,
            })
          );
          if (!verifySigBlk.valid || sBlk.dataHash !== expectedSigDigest) {
            signaturePassed = false;
            signatureDetails = !verifySigBlk.valid
              ? verifySigBlk.reason
              : `Signature ${sig.id} differs from anchored LedgerBlock #${sBlk.blockIndex}.`;
          }
          if (sBlk.metadataHash && sBlk.metadataHash !== computeMetadataHash(sBlk.metadata)) {
            metadataHashPassed = false;
            metadataHashDetails = `Signature LedgerBlock #${sBlk.blockIndex} metadataHash mismatch.`;
          }
        }
      }

      versionSummaries.push({
        versionNumber: ver.versionNumber,
        recordedHash: ver.sha256,
        computedFileHash,
        fileHashOk: verFileOk,
        previousHashOk: prevOk,
        ledgerAnchorOk: verLedgerOk,
        signaturesStatus: sigEval.signaturesStatus,
        signatureCount: sigEval.signatureCount,
      });
    }

    const checks = [
      buildCheck("fileHash", "File SHA-256 vs Recorded Hash", fileHashPassed, fileHashDetails),
      buildCheck(
        "ledgerAnchor",
        "Recorded Hash vs Ledger Block",
        ledgerAnchorPassed,
        ledgerAnchorDetails
      ),
      buildCheck(
        "previousVersionHash",
        "Version Hash Chain Continuity",
        prevChainPassed,
        prevChainDetails
      ),
      buildCheck(
        "digitalSignature",
        "ECDSA P-256 Digital Signatures",
        signaturePassed,
        signatureDetails
      ),
      buildCheck(
        "metadataHash",
        "Ledger Metadata Hash Integrity",
        metadataHashPassed,
        metadataHashDetails
      ),
    ];

    const verified = checks.every((c) => c.passed);
    const score = computeScore(checks);

    if (audit && user) {
      await AuditService.log(
        verified ? "INTEGRITY_DOCUMENT_VERIFIED" : "INTEGRITY_DOCUMENT_FAILED",
        user,
        { type: "DOCUMENT", id: doc.id, caseId: doc.caseId },
        {
          title: doc.title,
          verified,
          score,
          failedChecks: checks.filter((c) => !c.passed).map((c) => c.key),
        },
        ipAddress,
        userAgent,
        { db }
      );
    }

    return {
      entityType: "DOCUMENT",
      entityId: doc.id,
      caseId: doc.caseId,
      title: doc.title,
      verified,
      status: verified ? "VERIFIED" : "FAILED",
      score,
      checks,
      versions: versionSummaries,
      ledgerBlocks,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Verify an evidence item across encrypted file hash, recorded hash,
   * LedgerBlocks (evidence + transfers), metadata hashes, transfer signatures,
   * and custodian continuity (gap & break detection).
   */
  static async verifyEvidence(
    evidenceId,
    {
      db = defaultPrisma,
      storage = new LocalEncryptedStorage(),
      ledger = null,
      user = null,
      ipAddress = null,
      userAgent = null,
      audit = true,
    } = {}
  ) {
    const activeLedger = ledger || new PostgresLedger({ db });
    const ev = await db.evidence.findUnique({
      where: { id: evidenceId },
      include: {
        case: { select: { id: true, caseNumber: true, title: true } },
        collectedBy: { select: SAFE_ACTOR_SELECT },
        currentCustodian: { select: SAFE_ACTOR_SELECT },
        transfers: {
          orderBy: { transferredAt: "asc" },
          include: {
            fromUser: { select: SAFE_SIGNER_SELECT },
            toUser: { select: SAFE_SIGNER_SELECT },
            initiatedBy: { select: SAFE_SIGNER_SELECT },
          },
        },
      },
    });

    if (!ev) return null;

    // 1. File / content hash check
    let fileHashPassed = true;
    let fileHashDetails = "Physical/metadata evidence SHA-256 digest recorded.";
    let computedFileHash = null;

    if (ev.storagePath) {
      try {
        const plaintext = await storage.get(ev.storagePath, {
          iv: ev.iv,
          authTag: ev.authTag,
        });
        computedFileHash = sha256(plaintext);
        fileHashPassed = computedFileHash === ev.sha256Hash;
        fileHashDetails = fileHashPassed
          ? "Decrypted digital evidence SHA-256 matches recorded hash."
          : "Decrypted digital evidence SHA-256 does not match DB recorded hash.";
      } catch (err) {
        fileHashPassed = false;
        fileHashDetails =
          err.code === "ENOENT"
            ? "Encrypted evidence file is missing from storage."
            : "Encrypted evidence AES-256-GCM decryption failed (file altered or corrupted).";
      }
    } else if (!ev.sha256Hash) {
      fileHashPassed = false;
      fileHashDetails = "Evidence item is missing its recorded SHA-256 hash.";
    }

    // 2. Custody chain continuity + hash links + transfer signatures
    const custodyCheck = verifyCustodyAndChain(ev, ev.transfers || []);
    const custodyContinuityPassed = custodyCheck.chainValid && custodyCheck.continuityValid;
    const custodyDetails = custodyContinuityPassed
      ? `Custody hash chain and custodian continuity intact (${custodyCheck.transferCount} accepted transfers).`
      : custodyCheck.details;

    const signaturePassed = custodyCheck.signaturesValid;
    const signatureDetails = signaturePassed
      ? "All custody transfer ECDSA P-256 signatures verified."
      : custodyCheck.anomalies.find((a) => a.type.includes("SIGNATURE"))?.reason ||
        "Custody transfer signature verification failed.";

    // 3. Ledger anchor check (Evidence + Accepted Transfers) & metadataHash check
    let ledgerAnchorPassed = true;
    let ledgerAnchorDetails = "Evidence and custody transfers match anchored LedgerBlocks.";
    let metadataHashPassed = true;
    let metadataHashDetails = "All ledger block metadataHash digests match block metadata.";
    const ledgerBlocks = [];

    const evBlocks = await activeLedger.getByEntity("EVIDENCE", ev.id);
    if (evBlocks.length === 0) {
      ledgerAnchorPassed = false;
      ledgerAnchorDetails = `Evidence ${ev.evidenceNumber} has no LedgerBlock anchor.`;
    } else {
      for (const blk of evBlocks) {
        ledgerBlocks.push(blk);
        const verifyBlk = await activeLedger.verify(blk.id);
        if (!verifyBlk.valid) {
          ledgerAnchorPassed = false;
          ledgerAnchorDetails = verifyBlk.reason;
        } else if (blk.dataHash !== ev.sha256Hash) {
          ledgerAnchorPassed = false;
          ledgerAnchorDetails = `Evidence DB sha256Hash differs from LedgerBlock #${blk.blockIndex} dataHash.`;
        }
        if (blk.metadataHash && blk.metadataHash !== computeMetadataHash(blk.metadata)) {
          metadataHashPassed = false;
          metadataHashDetails = `LedgerBlock #${blk.blockIndex} metadataHash mismatch.`;
        }
      }
    }

    const acceptedTransfers = (ev.transfers || []).filter(
      (t) => (t.status || "ACCEPTED") === "ACCEPTED"
    );
    for (const tr of acceptedTransfers) {
      const trBlocks = await activeLedger.getByEntity("EVIDENCE_TRANSFER", tr.id);
      if (trBlocks.length === 0) {
        ledgerAnchorPassed = false;
        ledgerAnchorDetails = `Accepted transfer ${tr.id} has no LedgerBlock anchor.`;
      } else {
        for (const blk of trBlocks) {
          ledgerBlocks.push(blk);
          const verifyBlk = await activeLedger.verify(blk.id);
          if (!verifyBlk.valid) {
            ledgerAnchorPassed = false;
            ledgerAnchorDetails = verifyBlk.reason;
          } else if (blk.dataHash !== tr.entryHash) {
            ledgerAnchorPassed = false;
            ledgerAnchorDetails = `Transfer ${tr.id} entryHash differs from LedgerBlock #${blk.blockIndex} dataHash.`;
          }
          if (blk.metadataHash && blk.metadataHash !== computeMetadataHash(blk.metadata)) {
            metadataHashPassed = false;
            metadataHashDetails = `Transfer LedgerBlock #${blk.blockIndex} metadataHash mismatch.`;
          }
        }
      }
    }

    const checks = [
      buildCheck("fileHash", "File / Evidence SHA-256 vs Recorded Hash", fileHashPassed, fileHashDetails),
      buildCheck("ledgerAnchor", "Recorded Hash vs Ledger Block", ledgerAnchorPassed, ledgerAnchorDetails),
      buildCheck(
        "custodyContinuity",
        "Custody Hash Chain & Continuity",
        custodyContinuityPassed,
        custodyDetails
      ),
      buildCheck(
        "transferSignature",
        "Transfer ECDSA P-256 Signatures",
        signaturePassed,
        signatureDetails
      ),
      buildCheck(
        "metadataHash",
        "Ledger Metadata Hash Integrity",
        metadataHashPassed,
        metadataHashDetails
      ),
    ];

    const verified = checks.every((c) => c.passed);
    const score = computeScore(checks);

    if (audit && user) {
      await AuditService.log(
        verified ? "INTEGRITY_EVIDENCE_VERIFIED" : "INTEGRITY_EVIDENCE_FAILED",
        user,
        { type: "EVIDENCE", id: ev.id, caseId: ev.caseId },
        {
          evidenceNumber: ev.evidenceNumber,
          verified,
          score,
          failedChecks: checks.filter((c) => !c.passed).map((c) => c.key),
        },
        ipAddress,
        userAgent,
        { db }
      );
    }

    return {
      entityType: "EVIDENCE",
      entityId: ev.id,
      caseId: ev.caseId,
      evidenceNumber: ev.evidenceNumber,
      title: ev.title,
      recordedHash: ev.sha256Hash || null,
      computedFileHash,
      verified,
      status: verified ? "VERIFIED" : "FAILED",
      score,
      checks,
      anomalies: custodyCheck.anomalies,
      ledgerBlocks,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Jointly verify an entire Case: global Ledger chain, global Audit chain,
   * Case ledger block, all attached Documents, and all registered Evidence items.
   */
  static async verifyCase(
    caseId,
    {
      db = defaultPrisma,
      storage = new LocalEncryptedStorage(),
      ledger = null,
      user = null,
      ipAddress = null,
      userAgent = null,
    } = {}
  ) {
    const activeLedger = ledger || new PostgresLedger({ db });
    const foundCase = await db.case.findUnique({
      where: { id: caseId },
      include: {
        documents: { select: { id: true, title: true } },
        evidence: { select: { id: true, evidenceNumber: true, title: true } },
      },
    });

    if (!foundCase) return null;

    const [ledgerChain, auditChain, caseBlocks, docReports, evReports] = await Promise.all([
      activeLedger.verifyChain(),
      AuditService.verifyChain(db),
      activeLedger.getByEntity("CASE", foundCase.id),
      Promise.all(
        (foundCase.documents || []).map((d) =>
          IntegrityService.verifyDocument(d.id, {
            db,
            storage,
            ledger: activeLedger,
            audit: false,
          })
        )
      ),
      Promise.all(
        (foundCase.evidence || []).map((e) =>
          IntegrityService.verifyEvidence(e.id, {
            db,
            storage,
            ledger: activeLedger,
            audit: false,
          })
        )
      ),
    ]);

    let caseBlockMetaOk = true;
    for (const blk of caseBlocks) {
      const checkBlk = await activeLedger.verify(blk.id);
      if (!checkBlk.valid) {
        caseBlockMetaOk = false;
      }
      if (blk.metadataHash && blk.metadataHash !== computeMetadataHash(blk.metadata)) {
        caseBlockMetaOk = false;
      }
    }

    const docFileOk = docReports.every((r) =>
      r.checks.find((c) => c.key === "fileHash")?.passed
    );
    const docLedgerOk = docReports.every((r) =>
      r.checks.find((c) => c.key === "ledgerAnchor")?.passed
    );
    const docPrevChainOk = docReports.every((r) =>
      r.checks.find((c) => c.key === "previousVersionHash")?.passed
    );
    const docSigOk = docReports.every((r) =>
      r.checks.find((c) => c.key === "digitalSignature")?.passed
    );
    const docMetaOk = docReports.every((r) =>
      r.checks.find((c) => c.key === "metadataHash")?.passed
    );

    const evFileOk = evReports.every((r) =>
      r.checks.find((c) => c.key === "fileHash")?.passed
    );
    const evLedgerOk = evReports.every((r) =>
      r.checks.find((c) => c.key === "ledgerAnchor")?.passed
    );
    const evCustodyOk = evReports.every((r) =>
      r.checks.find((c) => c.key === "custodyContinuity")?.passed
    );
    const evSigOk = evReports.every((r) =>
      r.checks.find((c) => c.key === "transferSignature")?.passed
    );
    const evMetaOk = evReports.every((r) =>
      r.checks.find((c) => c.key === "metadataHash")?.passed
    );

    const checks = [
      buildCheck(
        "fileHash",
        "Recomputed File Hashes vs Recorded DB Hashes",
        docFileOk && evFileOk,
        docFileOk && evFileOk
          ? `Verified encrypted files & hashes across ${docReports.length} documents and ${evReports.length} evidence items.`
          : "One or more document or evidence files failed SHA-256 verification against DB records."
      ),
      buildCheck(
        "ledgerAnchor",
        "Recorded Hashes vs Ledger Anchors",
        docLedgerOk && evLedgerOk && caseBlockMetaOk,
        docLedgerOk && evLedgerOk && caseBlockMetaOk
          ? "All case documents, signatures, and evidence transfers match anchored LedgerBlocks."
          : "Recorded DB hash or entity record mismatches anchored LedgerBlock (or anchor missing)."
      ),
      buildCheck(
        "previousVersionHash",
        "Document Previous-Version Hash Chains",
        docPrevChainOk,
        docReports.length === 0
          ? "No documents attached to case."
          : docPrevChainOk
          ? `All ${docReports.length} document version chains are continuous.`
          : "Broken previousHash link detected in document version history."
      ),
      buildCheck(
        "digitalSignatures",
        "ECDSA P-256 Document & Transfer Signatures",
        docSigOk && evSigOk,
        docSigOk && evSigOk
          ? "All document and custody transfer ECDSA P-256 signatures verified."
          : "Invalid or tampered ECDSA P-256 digital signature detected."
      ),
      buildCheck(
        "custodyContinuity",
        "Evidence Custody Chain Continuity & Gaps",
        evCustodyOk,
        evReports.length === 0
          ? "No evidence items registered for case."
          : evCustodyOk
          ? `All ${evReports.length} evidence items have continuous, unbroken custody chains.`
          : "Custody chain break or custodian continuity gap detected."
      ),
      buildCheck(
        "metadataHash",
        "Ledger Metadata Hash Integrity",
        docMetaOk && evMetaOk && caseBlockMetaOk,
        docMetaOk && evMetaOk && caseBlockMetaOk
          ? "All LedgerBlock metadataHash digests verified."
          : "LedgerBlock metadataHash mismatch detected."
      ),
      buildCheck(
        "ledgerChain",
        "Global Ledger Block Hash Chain",
        ledgerChain.valid,
        ledgerChain.valid
          ? `Ledger chain intact (${ledgerChain.verifiedCount}/${ledgerChain.totalBlocks} blocks verified).`
          : ledgerChain.reason || "Ledger chain verification failed."
      ),
      buildCheck(
        "auditChain",
        "Global Audit Log Hash Chain",
        auditChain.valid,
        auditChain.valid
          ? `Audit log chain intact (${auditChain.verifiedCount}/${auditChain.totalEntries} entries verified).`
          : auditChain.reason || "Audit log chain verification failed."
      ),
    ];

    const verified = checks.every((c) => c.passed);
    const score = computeScore(checks);

    if (user) {
      await AuditService.log(
        verified ? "INTEGRITY_CASE_VERIFIED" : "INTEGRITY_CASE_FAILED",
        user,
        { type: "CASE", id: foundCase.id, caseId: foundCase.id },
        {
          caseNumber: foundCase.caseNumber,
          verified,
          score,
          failedChecks: checks.filter((c) => !c.passed).map((c) => c.key),
        },
        ipAddress,
        userAgent,
        { db }
      );
    }

    return {
      entityType: "CASE",
      entityId: foundCase.id,
      caseNumber: foundCase.caseNumber,
      title: foundCase.title,
      verified,
      status: verified ? "VERIFIED" : "FAILED",
      score,
      checks,
      documents: docReports,
      evidence: evReports,
      ledgerChain,
      auditChain,
      verifiedAt: new Date().toISOString(),
    };
  }
}

module.exports = { IntegrityService };
