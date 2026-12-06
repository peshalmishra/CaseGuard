# Database Schema Reference

This document defines the **planned** fields for all models. The current Prisma schema (`backend/prisma/schema.prisma`) only implements `id` + `createdAt` + `updatedAt`. Each developer should add their model's fields before running migrations.

> All IDs are UUIDs (`String @id @default(uuid())`). All timestamps are UTC.

---

## User

**Owner**: Dev 1 — Auth Module  
**Table**: `users`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `email` | `String` | UNIQUE, NOT NULL | Login email address |
| `passwordHash` | `String` | NOT NULL | bcrypt hash of password |
| `name` | `String` | NOT NULL | Full name |
| `role` | `Enum` | NOT NULL | `admin`, `investigator`, `prosecutor`, `viewer` |
| `badgeNumber` | `String` | UNIQUE, nullable | Law enforcement badge number |
| `department` | `String` | nullable | Department or unit name |
| `isActive` | `Boolean` | default: `true` | Soft account disable |
| `lastLoginAt` | `DateTime` | nullable | Last successful login |
| `createdAt` | `DateTime` | default: `now()` | Record created |
| `updatedAt` | `DateTime` | auto-update | Record last updated |

**Relations**: has many `Case`, `AuditLog`

---

## Case

**Owner**: Dev 2 — Cases Module  
**Table**: `cases`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `caseNumber` | `String` | UNIQUE, NOT NULL | Human-readable case number (e.g., `CASE-2026-00142`) |
| `title` | `String` | NOT NULL | Short case title |
| `description` | `String` | nullable | Detailed case description |
| `status` | `Enum` | NOT NULL | `open`, `active`, `under_review`, `closed`, `archived` |
| `priority` | `Enum` | NOT NULL | `low`, `medium`, `high`, `urgent` |
| `incidentDate` | `DateTime` | nullable | Date of the incident |
| `location` | `String` | nullable | Incident location |
| `assignedUserId` | `String` | FK → User, nullable | Lead investigator |
| `closedAt` | `DateTime` | nullable | When the case was closed |
| `createdAt` | `DateTime` | default: `now()` | Record created |
| `updatedAt` | `DateTime` | auto-update | Record last updated |

**Relations**: belongs to `User` (assignedTo); has many `Document`, `Evidence`, `AuditLog`

---

## Document

**Owner**: Dev 3 — Documents Module  
**Table**: `documents`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `title` | `String` | NOT NULL | Document display title |
| `description` | `String` | nullable | Short description |
| `fileUrl` | `String` | NOT NULL | Storage URL (S3 / local path) |
| `fileType` | `String` | NOT NULL | MIME type (e.g., `application/pdf`) |
| `fileSizeBytes` | `Int` | NOT NULL | File size in bytes |
| `documentType` | `Enum` | NOT NULL | `report`, `warrant`, `court_filing`, `photo`, `other` |
| `sha256Hash` | `String` | NOT NULL | Integrity hash of file contents |
| `uploadedById` | `String` | FK → User, NOT NULL | Uploader |
| `caseId` | `String` | FK → Case, nullable | Associated case |
| `isConfidential` | `Boolean` | default: `false` | Restricts viewer access |
| `createdAt` | `DateTime` | default: `now()` | Record created |
| `updatedAt` | `DateTime` | auto-update | Record last updated |

**Relations**: belongs to `User` (uploadedBy), belongs to `Case`

---

## Evidence

**Owner**: Dev 4 — Evidence Module  
**Table**: `evidence`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `evidenceNumber` | `String` | UNIQUE, NOT NULL | Human-readable tag (e.g., `EVD-2026-00089`) |
| `description` | `String` | NOT NULL | What the evidence is |
| `type` | `Enum` | NOT NULL | `physical`, `digital`, `biological`, `documentary`, `testimonial` |
| `collectionDate` | `DateTime` | NOT NULL | When evidence was collected |
| `collectionLocation` | `String` | nullable | Where it was collected |
| `currentLocation` | `String` | nullable | Current storage location |
| `collectedById` | `String` | FK → User, NOT NULL | Officer who collected it |
| `caseId` | `String` | FK → Case, NOT NULL | Associated case |
| `sha256Hash` | `String` | nullable | Hash of digital evidence file |
| `blockchainTxHash` | `String` | nullable | Blockchain transaction anchoring this hash |
| `status` | `Enum` | NOT NULL | `active`, `in_lab`, `in_court`, `returned`, `destroyed` |
| `notes` | `String` | nullable | Additional notes |
| `createdAt` | `DateTime` | default: `now()` | Record created |
| `updatedAt` | `DateTime` | auto-update | Record last updated |

**Relations**: belongs to `User` (collectedBy), belongs to `Case`

### Chain of Custody (sub-model)
Consider a separate `CustodyEntry` model:

| Column | Type | Description |
|---|---|---|
| `id` | `String` | UUID |
| `evidenceId` | FK → Evidence | Which evidence item |
| `fromUserId` | FK → User | Transferring officer |
| `toUserId` | FK → User | Receiving officer |
| `transferredAt` | `DateTime` | Timestamp of transfer |
| `reason` | `String` | Why it was transferred |
| `blockchainTxHash` | `String` | Blockchain anchor for this transfer |

---

## AuditLog

**Owner**: Shared — write to this from all modules  
**Table**: `audit_logs`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `String` | PK, UUID | Unique identifier |
| `action` | `String` | NOT NULL | Action name (e.g., `CASE_CREATED`, `EVIDENCE_TRANSFERRED`) |
| `entityType` | `String` | NOT NULL | Entity type (`case`, `document`, `evidence`, `user`) |
| `entityId` | `String` | NOT NULL | ID of the affected entity |
| `userId` | `String` | FK → User, nullable | Who performed the action |
| `caseId` | `String` | FK → Case, nullable | Related case (if applicable) |
| `metadata` | `Json` | nullable | Additional context (diffs, old values, etc.) |
| `ipAddress` | `String` | nullable | Request IP address |
| `userAgent` | `String` | nullable | Browser/client user agent |
| `createdAt` | `DateTime` | default: `now()` | When the event occurred |

> Note: AuditLog is **append-only**. Never update or delete audit log records.

---

## Enums Summary

```prisma
enum UserRole       { admin investigator prosecutor viewer }
enum CaseStatus     { open active under_review closed archived }
enum CasePriority   { low medium high urgent }
enum DocumentType   { report warrant court_filing photo other }
enum EvidenceType   { physical digital biological documentary testimonial }
enum EvidenceStatus { active in_lab in_court returned destroyed }
```
