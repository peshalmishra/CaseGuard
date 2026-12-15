# Database Schema Reference

This document describes the PostgreSQL schema implemented in [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma).

> All primary keys are UUIDs (`String @id @default(uuid())`). All timestamps are UTC (`DateTime`).  
> Hash-chained tables (`ledger_blocks`, `audit_logs`, `evidence_transfers`, `document_versions`) must be written inside database transactions.

---

## User

**Table**: `users`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `email` | `String` | UNIQUE, NOT NULL | Login email address |
| `passwordHash` | `String` | NOT NULL | bcrypt hash of user password (never logged or returned) |
| `name` | `String` | NOT NULL | Full name |
| `role` | `UserRole` | NOT NULL | RBAC role (`ADMIN`, `INVESTIGATING_OFFICER`, `POLICE_OFFICER`, `EVIDENCE_CUSTODIAN`, `FORENSIC_OFFICER`, `PROSECUTOR`, `COURT_OFFICER`, `AUDITOR`) |
| `badgeNumber` | `String` | UNIQUE, nullable | Law enforcement / court badge identifier |
| `department` | `String` | nullable | Department or unit |
| `isActive` | `Boolean` | default `true` | Soft account disable flag |
| `mfaEnabled` | `Boolean` | default `false` | Whether TOTP MFA is enabled |
| `mfaSecret` | `String` | nullable | Encrypted MFA secret (never returned) |
| `publicKey` | `String` | nullable | ECDSA P-256 (`prime256v1`) SPKI PEM public key for signature verification |
| `encryptedPrivateKey` | `String` | nullable | AES-256-GCM encrypted ECDSA P-256 PKCS8 private key wrapped with server key (prototype tradeoff; never logged or returned) |
| `failedLoginAttempts` | `Int` | default `0` | Consecutive failed login attempts counter |
| `lockedUntil` | `DateTime` | nullable | Account lockout expiration timestamp |
| `lastLoginAt` | `DateTime` | nullable | Timestamp of last successful login |
| `createdAt` | `DateTime` | default `now()` | Record creation time |
| `updatedAt` | `DateTime` | auto-update | Record last update time |

**Indexes**: `role`, `isActive`  
**Relations**: `createdCases`, `caseAssignments`, `uploadedDocuments`, `documentVersions`, `collectedEvidence`, `custodianEvidence`, `transfersFrom`, `transfersTo`, `createdRelationships`, `signatures`, `auditLogs`, `resolvedAlerts`, `loginHistory`, `refreshTokens`, `passwordResetTokens`

---

## LoginHistory

**Table**: `login_history`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `userId` | `String` | FK → `users.id`, nullable | Matching user account (if known) |
| `email` | `String` | NOT NULL | Attempted login email |
| `success` | `Boolean` | NOT NULL | Whether login succeeded |
| `failureReason` | `String` | nullable | Failure reason (`INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `USER_NOT_FOUND`, `ACCOUNT_DISABLED`) |
| `ipAddress` | `String` | nullable | Client IP address |
| `userAgent` | `String` | nullable | Client user-agent |
| `createdAt` | `DateTime` | default `now()` | Attempt timestamp |

**Indexes**: `[userId, createdAt]`, `[email, createdAt]`, `success`

---

## RefreshToken

**Table**: `refresh_tokens`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Session ID (`sid` claim in JWT) |
| `tokenHash` | `String` | UNIQUE, NOT NULL | SHA-256 digest of opaque refresh token |
| `userId` | `String` | FK → `users.id`, NOT NULL | Owning user |
| `expiresAt` | `DateTime` | NOT NULL | Refresh token expiration timestamp |
| `revokedAt` | `DateTime` | nullable | Revocation timestamp (set on logout/rotation) |
| `ipAddress` | `String` | nullable | Client IP address |
| `userAgent` | `String` | nullable | Client user-agent |
| `createdAt` | `DateTime` | default `now()` | Session creation timestamp |

**Indexes**: `userId`, `expiresAt`

---

## PasswordResetToken

**Table**: `password_reset_tokens`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `tokenHash` | `String` | UNIQUE, NOT NULL | SHA-256 digest of one-time reset token |
| `userId` | `String` | FK → `users.id`, NOT NULL | Target user |
| `expiresAt` | `DateTime` | NOT NULL | Token expiration timestamp |
| `usedAt` | `DateTime` | nullable | When reset token was consumed |
| `createdAt` | `DateTime` | default `now()` | Creation timestamp |

**Indexes**: `userId`, `expiresAt`

---

## Case

**Table**: `cases`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `caseNumber` | `String` | UNIQUE, NOT NULL | Human-readable case number (e.g., `CR-2026-0812`) |
| `title` | `String` | NOT NULL | Short case title |
| `crimeType` | `String` | NOT NULL | Crime classification / category |
| `description` | `String` | nullable | Detailed case summary |
| `status` | `CaseStatus` | default `OPEN` | Case lifecycle status |
| `priority` | `CasePriority` | default `MEDIUM` | Investigation urgency |
| `incidentDate` | `DateTime` | nullable | Date/time the incident occurred |
| `location` | `String` | nullable | Incident location |
| `tags` | `String[]` | default `[]` | Searchable tags |
| `createdById` | `String` | FK → `users.id`, NOT NULL | User who opened the case |
| `closedAt` | `DateTime` | nullable | Closure timestamp |
| `createdAt` | `DateTime` | default `now()` | Record creation time |
| `updatedAt` | `DateTime` | auto-update | Record last update time |

**Indexes**: `status`, `priority`, `crimeType`, `createdById`, `createdAt`  
**Relations**: `createdBy`, `assignments`, `documents`, `evidence`, `auditLogs`

---

## CaseAssignment

**Table**: `case_assignments`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `caseId` | `String` | FK → `cases.id`, NOT NULL | Assigned case |
| `userId` | `String` | FK → `users.id`, NOT NULL | Assigned user |
| `roleOnCase` | `String` | NOT NULL | Case-specific role (e.g., `LEAD_INVESTIGATOR`, `ASSIGNED_PROSECUTOR`) |
| `assignedAt` | `DateTime` | default `now()` | Assignment timestamp |
| `removedAt` | `DateTime` | nullable | Unassignment timestamp |

**Constraints & Indexes**: `@@unique([caseId, userId])`, `caseId`, `userId`

---

## Document

**Table**: `documents`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `title` | `String` | NOT NULL | Document title |
| `description` | `String` | nullable | Short description |
| `summary` | `String` | nullable | Extracted or authored summary |
| `documentType` | `DocumentType` | default `OTHER` | Document category |
| `caseId` | `String` | FK → `cases.id`, NOT NULL | Parent case |
| `uploadedById` | `String` | FK → `users.id`, NOT NULL | Original uploader |
| `currentVersion` | `Int` | default `1` | Latest version number |
| `isConfidential` | `Boolean` | default `false` | Restricts visibility |
| `createdAt` | `DateTime` | default `now()` | Record creation time |
| `updatedAt` | `DateTime` | auto-update | Record last update time |

**Indexes**: `caseId`, `uploadedById`, `documentType`, `createdAt`

---

## DocumentVersion

**Table**: `document_versions`

Stores immutable version metadata for AES-256-GCM encrypted files on local disk (via `StorageService`). Raw file bytes are never stored on the ledger.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `documentId` | `String` | FK → `documents.id`, NOT NULL | Parent document |
| `versionNumber` | `Int` | NOT NULL | Sequential version (`1`, `2`, ...) |
| `sha256` | `String` | NOT NULL | SHA-256 hex digest of plaintext file |
| `previousHash` | `String` | nullable | `sha256` of version `N-1` (`null` for v1) |
| `authorId` | `String` | FK → `users.id`, NOT NULL | Version author |
| `reason` | `String` | nullable | Reason for revision/upload |
| `storagePath` | `String` | NOT NULL | Encrypted file path relative to storage root |
| `iv` | `String` | NOT NULL | AES-256-GCM initialization vector (hex) |
| `authTag` | `String` | NOT NULL | AES-256-GCM authentication tag (hex) |
| `size` | `Int` | NOT NULL | Plaintext file size in bytes |
| `mimeType` | `String` | NOT NULL | File MIME type |
| `originalFilename` | `String` | nullable | Original uploaded filename |
| `blockchainTxHash` | `String` | nullable | Linked `LedgerBlock.blockHash` |
| `createdAt` | `DateTime` | default `now()` | Version creation timestamp |

**Constraints & Indexes**: `@@unique([documentId, versionNumber])`, `sha256`, `authorId`, `createdAt`

---

## Evidence

**Table**: `evidence`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `evidenceNumber` | `String` | NOT NULL (`@@unique([caseId, evidenceNumber])`) | Per-case tag number (auto-generated `E-001`, `E-002`, ...) |
| `title` | `String` | NOT NULL | Short evidence title |
| `description` | `String` | NOT NULL | Detailed description |
| `type` | `EvidenceType` | NOT NULL | Evidence category |
| `status` | `EvidenceStatus` | default `COLLECTED` | Current custody/lab status |
| `caseId` | `String` | FK → `cases.id`, NOT NULL | Associated case |
| `collectedById` | `String` | FK → `users.id`, NOT NULL | Collecting officer |
| `currentCustodianId` | `String` | FK → `users.id`, nullable | Current custodian |
| `collectionDate` | `DateTime` | NOT NULL | Collection timestamp |
| `collectionLocation` | `String` | nullable | Where item was collected |
| `storageLocation` | `String` | nullable | Vault / locker / lab location |
| `sha256Hash` | `String` | nullable | SHA-256 hash of digital artifact or metadata |
| `storagePath` | `String` | nullable | Encrypted artifact path (if digital file attached) |
| `iv` | `String` | nullable | AES-256-GCM IV (if encrypted file attached) |
| `authTag` | `String` | nullable | AES-256-GCM auth tag (if encrypted file attached) |
| `size` | `Int` | nullable | File size in bytes |
| `mimeType` | `String` | nullable | File MIME type |
| `blockchainTxHash` | `String` | nullable | Linked `LedgerBlock.blockHash` |
| `notes` | `String` | nullable | Additional chain notes |
| `createdAt` | `DateTime` | default `now()` | Record creation time |
| `updatedAt` | `DateTime` | auto-update | Record last update time |

**Constraints & Indexes**: `@@unique([caseId, evidenceNumber])`, `caseId`, `status`, `type`, `collectedById`, `currentCustodianId`, `sha256Hash`

---

## EvidenceTransfer

**Table**: `evidence_transfers`

Append-only signed, hash-chained custody transfers. No edit/delete endpoints are exposed.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `evidenceId` | `String` | FK → `evidence.id`, NOT NULL | Transferred evidence |
| `fromUserId` | `String` | FK → `users.id`, NOT NULL | Releasing custodian (`fromCustodian`) |
| `toUserId` | `String` | FK → `users.id`, NOT NULL | Receiving custodian (`toCustodian`) |
| `initiatedById` | `String` | FK → `users.id`, nullable | Initiator (`fromCustodian` or `ADMIN`) |
| `status` | `TransferStatus` | default `ACCEPTED` | `PENDING`, `ACCEPTED`, `REJECTED` |
| `newStatus` | `EvidenceStatus` | nullable | Status applied when receiver accepts |
| `fromLocation` | `String` | nullable | Origin location |
| `toLocation` | `String` | nullable | Destination location |
| `reason` | `String` | NOT NULL | Transfer justification |
| `conditionNotes` | `String` | nullable | Seal/condition verification notes |
| `prevHash` | `String` | nullable | `entryHash` of prior accepted transfer (or genesis 64-zero hash) |
| `entryHash` | `String` | NOT NULL | SHA-256 hash of transfer payload + `prevHash` |
| `signature` | `String` | nullable | Initiator ECDSA P-256 signature over `entryHash` |
| `receiverSignature` | `String` | nullable | Receiver ECDSA P-256 signature over `entryHash` |
| `blockchainTxHash` | `String` | nullable | Linked `LedgerBlock.blockHash` |
| `transferredAt` | `DateTime` | default `now()` | Initiation timestamp |
| `acceptedAt` | `DateTime` | nullable | Receiver acceptance timestamp |

**Indexes**: `[evidenceId, transferredAt]`, `fromUserId`, `toUserId`, `status`, `entryHash`

---

## EvidenceRelationship

**Table**: `evidence_relationships`

Graph edges visualized via React Flow.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `sourceType` | `RelationshipEntityType` | NOT NULL | `CASE`, `DOCUMENT`, `EVIDENCE`, or `USER` |
| `sourceId` | `String` | NOT NULL | UUID of source entity |
| `targetType` | `RelationshipEntityType` | NOT NULL | `CASE`, `DOCUMENT`, `EVIDENCE`, or `USER` |
| `targetId` | `String` | NOT NULL | UUID of target entity |
| `edgeType` | `RelationshipEdgeType` | NOT NULL | `COLLECTED_FOR`, `SUPPORTS`, `CONTRADICTS`, `DERIVED_FROM`, `CORROBORATES`, `REFERENCED_IN`, `LINKED_TO` |
| `confidence` | `Float` | default `1.0` | Confidence score (`0.0`–`1.0`) |
| `notes` | `String` | nullable | Relationship rationale |
| `createdBy` | `RelationshipCreator` | default `USER` | `AI` or `USER` |
| `createdByUserId` | `String` | FK → `users.id`, nullable | User who created/approved edge |
| `createdAt` | `DateTime` | default `now()` | Creation timestamp |

**Constraints & Indexes**: `@@unique([sourceType, sourceId, targetType, targetId, edgeType])`, `[sourceType, sourceId]`, `[targetType, targetId]`, `edgeType`

---

## DigitalSignature

**Table**: `digital_signatures`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `entityType` | `SignatureEntityType` | NOT NULL | `DOCUMENT_VERSION`, `EVIDENCE`, `EVIDENCE_TRANSFER`, `CASE` |
| `entityId` | `String` | NOT NULL | Target entity UUID |
| `documentVersionId` | `String` | FK → `document_versions.id`, nullable | Optional typed relation when signing a `DocumentVersion` |
| `signerId` | `String` | FK → `users.id`, NOT NULL | Signing user |
| `payloadHash` | `String` | NOT NULL | SHA-256 hash of signed payload |
| `signature` | `String` | NOT NULL | Base64 DER ECDSA signature over `payloadHash` |
| `algorithm` | `String` | default `"Ed25519"` (records use `"ECDSA-P256"`) | Signing algorithm (`ECDSA-P256` via Node `crypto` `prime256v1` / SHA-256) |
| `signedAt` | `DateTime` | default `now()` | Signature timestamp |

**Indexes**: `[entityType, entityId]`, `signerId`, `documentVersionId`

---

## LedgerBlock

**Table**: `ledger_blocks`

Append-only hash-linked ledger table behind `LedgerService` (`anchor()` / `verify()`). Stores only hashes and metadata — never raw file contents.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `blockIndex` | `Int` | UNIQUE, NOT NULL | Monotonic block height (`1`, `2`, ...) |
| `entityType` | `LedgerEntityType` | NOT NULL | Anchored entity type |
| `entityId` | `String` | NOT NULL | Anchored entity UUID |
| `action` | `String` | NOT NULL | Anchored event name |
| `payloadHash` | `String` | NOT NULL | SHA-256 digest of anchored entity/event (`dataHash`) |
| `metadataHash` | `String` | nullable | SHA-256 digest of canonical `metadata` JSON |
| `previousHash` | `String` | NOT NULL | `blockHash` of block `N-1` (64 zeros for genesis, `previousBlockHash`) |
| `blockHash` | `String` | UNIQUE, NOT NULL | SHA-256 digest of block fields |
| `signer` | `String` | nullable | Acting signer user ID or `SYSTEM` |
| `metadata` | `Json` | nullable | Non-sensitive metadata |
| `anchoredAt` | `DateTime` | default `now()` | Anchor timestamp |

**Indexes**: `[entityType, entityId]`, `anchoredAt`

---

## AuditLog

**Table**: `audit_logs`

Append-only, hash-chained compliance log (`prevHash` → `entryHash`). Never update or delete rows.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `sequence` | `Int` | UNIQUE, autoincrement | Monotonic sequence order |
| `action` | `String` | NOT NULL | Action name (e.g., `CASE_CREATED`, `EVIDENCE_TRANSFERRED`) |
| `entityType` | `String` | NOT NULL | Entity category |
| `entityId` | `String` | NOT NULL | Target entity ID |
| `userId` | `String` | FK → `users.id`, nullable | Acting user |
| `caseId` | `String` | FK → `cases.id`, nullable | Related case |
| `metadata` | `Json` | nullable | Structured event context (never secrets) |
| `ipAddress` | `String` | nullable | Client IP address |
| `userAgent` | `String` | nullable | Client user-agent string |
| `prevHash` | `String` | nullable | `entryHash` of previous entry |
| `entryHash` | `String` | UNIQUE, NOT NULL | SHA-256 digest of entry + `prevHash` |
| `createdAt` | `DateTime` | default `now()` | Event timestamp |

**Indexes**: `[entityType, entityId]`, `userId`, `caseId`, `action`, `createdAt`

---

## Alert

**Table**: `alerts`

Rule-based (and future AI) anomaly alerts.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `type` | `AlertType` | NOT NULL | `HASH_MISMATCH`, `CHAIN_BREAK`, `UNAUTHORIZED_ACCESS`, `CUSTODY_ANOMALY`, `LATE_TRANSFER`, `DUPLICATE_HASH`, `SYSTEM` |
| `severity` | `AlertSeverity` | NOT NULL | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` |
| `status` | `AlertStatus` | default `OPEN` | `OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `RESOLVED`, `DISMISSED` |
| `entityRefs` | `Json` | NOT NULL | Array of `{ entityType, entityId }` references |
| `message` | `String` | NOT NULL | Human-readable alert description |
| `details` | `Json` | nullable | Structured anomaly diagnostics |
| `resolvedById` | `String` | FK → `users.id`, nullable | User who resolved/dismissed alert |
| `resolvedAt` | `DateTime` | nullable | Resolution timestamp |
| `createdAt` | `DateTime` | default `now()` | Alert creation timestamp |
| `updatedAt` | `DateTime` | auto-update | Last update timestamp |

**Indexes**: `[status, severity]`, `type`, `createdAt`

---

## Enums Summary

- `UserRole`: `ADMIN`, `INVESTIGATING_OFFICER`, `POLICE_OFFICER`, `EVIDENCE_CUSTODIAN`, `FORENSIC_OFFICER`, `PROSECUTOR`, `COURT_OFFICER`, `AUDITOR`
- `CaseStatus`: `OPEN`, `UNDER_INVESTIGATION`, `EVIDENCE_REVIEW`, `PROSECUTION_READY`, `IN_COURT`, `CLOSED`, `ARCHIVED`
- `CasePriority`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`
- `DocumentType`: `REPORT`, `WARRANT`, `AFFIDAVIT`, `FORENSIC_LAB`, `COURT_FILING`, `PHOTO`, `OTHER`
- `EvidenceType`: `PHYSICAL`, `DIGITAL`, `BIOLOGICAL`, `DOCUMENTARY`, `TESTIMONIAL`, `WEAPON`, `CONTRABAND`
- `EvidenceStatus`: `COLLECTED`, `SECURED`, `IN_LAB_ANALYSIS`, `IN_COURT`, `RETURNED`, `DISPOSED`
- `RelationshipEntityType`: `CASE`, `DOCUMENT`, `EVIDENCE`, `USER`
- `RelationshipEdgeType`: `COLLECTED_FOR`, `SUPPORTS`, `CONTRADICTS`, `DERIVED_FROM`, `CORROBORATES`, `REFERENCED_IN`, `LINKED_TO`
- `RelationshipCreator`: `AI`, `USER`
- `SignatureEntityType`: `DOCUMENT_VERSION`, `EVIDENCE`, `EVIDENCE_TRANSFER`, `CASE`
- `LedgerEntityType`: `CASE`, `DOCUMENT_VERSION`, `EVIDENCE`, `EVIDENCE_TRANSFER`, `DIGITAL_SIGNATURE`, `AUDIT_LOG`
- `AlertType`: `HASH_MISMATCH`, `CHAIN_BREAK`, `UNAUTHORIZED_ACCESS`, `CUSTODY_ANOMALY`, `LATE_TRANSFER`, `DUPLICATE_HASH`, `SYSTEM`
- `AlertSeverity`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`
- `AlertStatus`: `OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `RESOLVED`, `DISMISSED`
