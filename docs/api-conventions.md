# API Conventions

This document defines the conventions all developers must follow when adding new API routes to the backend.

---

## Base URL

All API routes are prefixed with `/api`:

```
http://localhost:5000/api/<resource>
```

---

## REST Resource Naming

| Action | Method | Path | Description |
|---|---|---|---|
| List | `GET` | `/api/cases` | Paginated list |
| Create | `POST` | `/api/cases` | Create new record |
| Read | `GET` | `/api/cases/:id` | Single record |
| Update | `PUT` | `/api/cases/:id` | Full update |
| Partial update | `PATCH` | `/api/cases/:id` | Partial update |
| Delete | `DELETE` | `/api/cases/:id` | Delete / archive |
| Nested resource | `GET` | `/api/cases/:id/evidence` | Sub-resource list |

**Rules:**
- Resource names are **plural, lowercase, kebab-case**: `cases`, `evidence-items`, `audit-logs`
- IDs are **UUID strings**, not integers
- Avoid verbs in URLs — use the HTTP method to express intent
- Nested routes max depth: 2 levels (`/cases/:id/evidence`, not `/cases/:id/evidence/:eId/tags`)

---

## Standard Response Shape

Every response — success or failure — returns this JSON structure:

```json
{
  "success": true,
  "data": { ... },
  "error": null
}
```

```json
{
  "success": false,
  "data": null,
  "error": "Human-readable error message."
}
```

### Using the helpers

```js
// In any route handler:
res.success(data, statusCode?)   // 200 by default
res.fail(message, statusCode?)   // 400 by default
```

### Paginated list responses

```json
{
  "success": true,
  "data": {
    "items": [ ... ],
    "total": 142,
    "page": 1,
    "limit": 20,
    "totalPages": 8
  },
  "error": null
}
```

---

## HTTP Status Codes

| Status | When to use |
|---|---|
| `200 OK` | Successful GET, PUT, PATCH |
| `201 Created` | Successful POST that creates a record |
| `204 No Content` | Successful DELETE (no body) |
| `400 Bad Request` | Validation failure, malformed body |
| `401 Unauthorized` | Missing or invalid JWT |
| `403 Forbidden` | Valid token but insufficient role |
| `404 Not Found` | Record not found |
| `409 Conflict` | Duplicate unique field |
| `422 Unprocessable Entity` | Business logic violation |
| `423 Locked` | Account temporarily locked after repeated failed logins |
| `429 Too Many Requests` | Rate limit exceeded |
| `500 Internal Server Error` | Unexpected server error |

---

## Authentication & RBAC

Browser sessions store JWT access and refresh tokens in `httpOnly` cookies (`cg_access_token` and `cg_refresh_token` with `SameSite=Lax`). Programmatic API clients may also supply `Authorization: Bearer <jwt_token>`.

Auth endpoints:
- `POST /api/auth/login` — Validate credentials (rate-limited, locks after 5 failures); sets `httpOnly` cookies or returns `{ mfaRequired: true, mfaToken }` when TOTP MFA is enabled.
- `POST /api/auth/mfa/verify` — Complete MFA login with `{ mfaToken, code }` (6-digit TOTP) and set `httpOnly` cookies.
- `POST /api/auth/mfa/setup` / `POST /api/auth/mfa/enable` / `POST /api/auth/mfa/disable` — Manage TOTP MFA on the authenticated user's account.
- `POST /api/auth/refresh` — Rotate `cg_refresh_token` cookie and issue a fresh `cg_access_token` cookie.
- `POST /api/auth/logout` — Revoke active session/refresh token, clear `httpOnly` cookies, and append `USER_LOGOUT` audit log.
- `GET /api/auth/me` — Return safe authenticated user profile and permission matrix.
- `PUT /api/auth/me/password` — Self-service password change (revokes other sessions).
- `POST /api/auth/forgot-password` / `POST /api/auth/reset-password` — One-time token password reset flow.
- `GET /api/auth/login-history` — Return recent login attempts for current user (or all for `ADMIN`/`AUDITOR`).

User Administration endpoints (`ADMIN` only):
- `GET /api/users` — Filtered, paginated list of users (`SAFE_USER_SELECT`).
- `POST /api/users` — Create user with bcrypt-hashed password and ECDSA P-256 (`prime256v1`) keypair.
- `GET /api/users/:id` / `PUT /api/users/:id` — Read or edit user profile, role, and active status.
- `PATCH /api/users/:id/status` / `DELETE /api/users/:id` — Deactivate or reactivate user (revokes sessions on deactivation).
- `POST /api/users/:id/reset-password` — Admin-initiated password reset (revokes active sessions and clears lockout).

Use the auth & RBAC middlewares:
```js
const {
  authenticate,
  requireRole,
  requirePermission,
  requireCaseAccess,
} = require("../middleware/auth");

router.get("/", authenticate, requirePermission("case:view"), handler);
router.get("/:id", authenticate, requirePermission("case:view"), requireCaseAccess, handler);
router.delete("/:id", authenticate, requireRole("ADMIN", "INVESTIGATING_OFFICER"), handler);
```

---

## Error Handling

Never throw uncaught errors. Pass errors to the global handler:

```js
router.get("/:id", authenticate, async (req, res, next) => {
  try {
    const record = await prisma.case.findUnique({ where: { id: req.params.id } });
    if (!record) return res.fail("Case not found.", 404);
    res.success(record);
  } catch (err) {
    next(err); // global errorHandler picks this up
  }
});
```

---

## How to Add a New Route

1. **Create/open** your route file in `backend/src/routes/<module>.js`
2. **Define** your handler using `async (req, res, next) => { ... }`
3. **Use** `res.success()` / `res.fail()` — never `res.json()` directly
4. **Protect** with `authenticate` (and `authorize()` for admin-only actions)
5. **Wrap** async logic in `try/catch` and call `next(err)` on error
6. Your file is already mounted in `routes/index.js` — no registration needed

---

## Query Parameter Conventions

| Param | Type | Description |
|---|---|---|
| `page` | integer ≥ 1 | Page number (default: 1) |
| `limit` | integer 1–100 | Items per page (default: 20) |
| `sort` | string | Field to sort by (e.g., `createdAt`) |
| `order` | `asc` \| `desc` | Sort direction (default: `desc`) |
| `q` | string | Search query |
| `status` | string | Filter by status enum value |

---

## Case Management & Dashboard Endpoints

- `GET /api/cases` — Paginated, filterable (`status`, `priority`, `crimeType`, `q`) case list scoped to accessible cases (`ADMIN`/`AUDITOR` see all; other roles see created/assigned cases).
- `POST /api/cases` — Register a new case (`OPEN`), auto-assign creator, and record `CASE_CREATED` audit log.
- `GET /api/cases/:id` — Full case detail (documents, evidence, participants, `allowedTransitions`). Requires `CaseAssignment` (or creator / `ADMIN` / `AUDITOR`).
- `PUT /api/cases/:id` — Update case metadata (requires `case:modify` + assignment).
- `PATCH /api/cases/:id/status` — Transition case status (`OPEN` → `UNDER_INVESTIGATION` → `EVIDENCE_REVIEW` → `PROSECUTION_READY` → `IN_COURT` → `CLOSED` → `ARCHIVED`); invalid transitions return `422`.
- `DELETE /api/cases/:id` — Archive case (`ADMIN` / `INVESTIGATING_OFFICER` only).
- `GET /api/cases/:id/participants` — List active case participants.
- `POST /api/cases/:id/assignments` / `DELETE /api/cases/:id/assignments/:userId` — Assign/unassign participants (`case:assign`).
- `GET /api/cases/:id/timeline` — Chronological timeline derived from `AuditLog`, `DocumentVersion`, `Evidence`, and `EvidenceTransfer`.
- `GET /api/dashboard/stats` — Live counts (`activeCases`, `documents`, `evidence`, `auditEvents24h`) and recent audit activity.

---

## Secure Document Management Endpoints

- `POST /api/cases/:id/documents` — Multipart upload (`file`, `title`, `documentType`, `description`, `isConfidential`); enforces size/MIME limits, hashes plaintext SHA-256, encrypts via AES-256-GCM (`StorageService`), and creates `Document` + `DocumentVersion` v1.
- `GET /api/cases/:id/documents` / `GET /api/documents` — List accessible documents (`?caseId=`, `?documentType=`, `?q=`).
- `GET /api/documents/:id` / `PUT /api/documents/:id` — Read or update document metadata.
- `POST /api/documents/:id/versions` — Multipart upload appending immutable version `N+1` with `previousHash = vN.sha256` and required `reason`.
- `GET /api/documents/:id/versions` — List immutable version history and evaluated digital signatures.
- `POST /api/documents/:id/versions/:v/sign` — Sign version `v`'s SHA-256 hash using the authenticated user's decrypted ECDSA P-256 private key (`document:sign`), storing a `DigitalSignature` record and appending a `DOCUMENT_SIGNED` audit log.
- `GET /api/documents/:id/versions/:v/verify-signature` — Re-verify stored `DigitalSignature` record(s) against version `v`'s `sha256` and each signer's `publicKey`, appending a `DOCUMENT_SIGNATURE_VERIFIED` or `DOCUMENT_SIGNATURE_INVALID` audit log.
- `GET /api/documents/:id/download` — Decrypt stored file (verifies integrity before streaming; optional `?version=N`).
- `POST /api/documents/:id/verify` — Re-hashes stored decrypted file(s), verifies version hash chain, and re-verifies ECDSA P-256 digital signatures, returning `MATCH` or `MISMATCH` with details.
- `POST /api/documents/:id/share` — Records an audited document sharing event (`document:share`).

---

## Hash-Chained Audit Log Endpoints (Auditor / Admin Only)

- `GET /api/audit` — Filtered (`action`, `entityType`, `entityId`, `userId`, `caseId`, `from`, `to`, `q`) and paginated audit trail ordered newest-first.
- `GET /api/audit/verify-chain` — Walks the entire `audit_logs` hash chain from genesis to latest and reports `{ valid, totalEntries, verifiedCount, brokenAtIndex, brokenEntryId, brokenSequence, reason }`.

---

## Evidence & Chain-of-Custody Endpoints

- `GET /api/cases/:id/evidence` / `GET /api/evidence` — Filtered, paginated list of accessible evidence items.
- `POST /api/cases/:id/evidence` / `POST /api/evidence` — Register physical (JSON) or digital (multipart encrypted via `StorageService`) evidence with per-case `E-001` ID and SHA-256 hashing.
- `GET /api/evidence/:id` / `PUT /api/evidence/:id` / `DELETE /api/evidence/:id` — Read, update metadata, or mark `DISPOSED`.
- `POST /api/evidence/:id/transfer` (alias `/chain-of-custody`) — Current custodian (or `ADMIN`) initiates and ECDSA-signs a `PENDING` append-only `EvidenceTransfer` (`prevHash` → `entryHash`). Transfers have no edit or delete endpoints.
- `POST /api/evidence/:id/transfers/:transferId/accept` (alias `/transfer/accept`) — Designated receiver accepts and co-signs custody handoff, updating `currentCustodianId` and `storageLocation`.
- `POST /api/evidence/:id/transfers/:transferId/reject` (alias `/transfer/reject`) — Reject/cancel a pending transfer without deleting its record.
- `GET /api/evidence/:id/custody` (alias `/chain-of-custody`) — Retrieve chronological custody timeline and continuity/signature status.
- `GET /api/evidence/:id/custody/verify` — Verify hash chain continuity, ECDSA P-256 transfer signatures, and detect custodian gaps (collector/previous custodian mismatch).
- `POST /api/evidence/:id/verify` — Verify custody transfer chain, continuity, signatures, and optional encrypted digital file integrity (`MATCH` / `MISMATCH`, creating alerts on failure).
- `GET /api/evidence/:id/download` — Decrypt and stream digital evidence file after integrity verification.

---

## Ledger & Joint Integrity Verification Endpoints

- `GET /api/verify/document/:id` — Run `IntegrityService.verifyDocument`: jointly checks decrypted file SHA-256 vs DB hash vs LedgerBlock, `previousHash` chain, ECDSA P-256 signatures, and ledger `metadataHash`.
- `GET /api/verify/evidence/:id` — Run `IntegrityService.verifyEvidence`: jointly checks file/evidence SHA-256 vs DB hash vs LedgerBlock, custody continuity/gaps, transfer signatures, and `metadataHash`.
- `GET /api/verify/case/:id` — Run `IntegrityService.verifyCase`: returns consolidated integrity score (0–100), per-check `PASS`/`FAIL` results, and document/evidence breakdowns.
- `GET /api/ledger/verify-chain` — Verify the entire `ledger_blocks` hash chain via `PostgresLedger.verifyChain()`.
- `GET /api/ledger/blocks` — Paginated, filterable (`entityType`, `entityId`, `action`, `q`) Ledger Explorer listing.
- `GET /api/ledger/blocks/:id/verify` — Verify an individual `LedgerBlock` by UUID or `blockHash`.
- `POST /api/ledger/checkpoint` — Anchor an explicit `AUDIT_LOG` checkpoint block on demand.
