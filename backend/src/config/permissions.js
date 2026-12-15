/**
 * config/permissions.js — Role-Based Access Control Permission Matrix
 *
 * Matrix summary:
 *   - ADMIN: all actions
 *   - INVESTIGATING_OFFICER: all case, document, evidence, verification, share, and alert actions
 *   - POLICE_OFFICER: create/view cases, upload/view docs & evidence, transfer custody, verify ledger
 *   - EVIDENCE_CUSTODIAN: view cases/docs, upload/view/modify/transfer/verify evidence, view alerts
 *   - FORENSIC_OFFICER: upload / view / limited modify (evidence & forensic docs) / verify; no delete or case modify
 *   - PROSECUTOR: upload / view / verify / share; strictly NO modify or delete
 *   - COURT_OFFICER: view / verify
 *   - AUDITOR: view / verify only (cases, docs, evidence, audit logs, ledger, alerts)
 */

const ALL_PERMISSIONS = [
  "case:create",
  "case:view",
  "case:modify",
  "case:delete",
  "case:assign",
  "document:upload",
  "document:view",
  "document:modify",
  "document:sign",
  "document:verify",
  "document:share",
  "document:delete",
  "evidence:upload",
  "evidence:view",
  "evidence:modify",
  "evidence:transfer",
  "evidence:verify",
  "evidence:share",
  "evidence:delete",
  "audit:view",
  "ledger:verify",
  "alert:view",
  "alert:resolve",
  "user:manage",
];

const ROLE_PERMISSIONS = {
  ADMIN: [...ALL_PERMISSIONS],

  INVESTIGATING_OFFICER: [
    "case:create",
    "case:view",
    "case:modify",
    "case:delete",
    "case:assign",
    "document:upload",
    "document:view",
    "document:modify",
    "document:sign",
    "document:verify",
    "document:share",
    "document:delete",
    "evidence:upload",
    "evidence:view",
    "evidence:modify",
    "evidence:transfer",
    "evidence:verify",
    "evidence:share",
    "evidence:delete",
    "audit:view",
    "ledger:verify",
    "alert:view",
    "alert:resolve",
  ],

  POLICE_OFFICER: [
    "case:create",
    "case:view",
    "document:upload",
    "document:view",
    "evidence:upload",
    "evidence:view",
    "evidence:transfer",
    "ledger:verify",
  ],

  EVIDENCE_CUSTODIAN: [
    "case:view",
    "document:view",
    "evidence:upload",
    "evidence:view",
    "evidence:modify",
    "evidence:transfer",
    "evidence:verify",
    "ledger:verify",
    "alert:view",
  ],

  FORENSIC_OFFICER: [
    "case:view",
    "document:upload",
    "document:view",
    "document:modify",
    "document:sign",
    "document:verify",
    "evidence:upload",
    "evidence:view",
    "evidence:modify",
    "evidence:verify",
    "ledger:verify",
  ],

  PROSECUTOR: [
    "case:view",
    "document:upload",
    "document:view",
    "document:sign",
    "document:verify",
    "document:share",
    "evidence:upload",
    "evidence:view",
    "evidence:verify",
    "evidence:share",
    "ledger:verify",
  ],

  COURT_OFFICER: [
    "case:view",
    "document:view",
    "document:sign",
    "document:verify",
    "evidence:view",
    "evidence:verify",
    "ledger:verify",
  ],

  AUDITOR: [
    "case:view",
    "document:view",
    "document:verify",
    "evidence:view",
    "evidence:verify",
    "audit:view",
    "ledger:verify",
    "alert:view",
  ],
};

/**
 * Return the permission list for a given role.
 * @param {string} role
 * @returns {string[]}
 */
function getPermissionsForRole(role) {
  return ROLE_PERMISSIONS[role] || [];
}

/**
 * Check whether a role holds a specific permission.
 * @param {string} role
 * @param {string} permission
 * @returns {boolean}
 */
function hasPermission(role, permission) {
  return getPermissionsForRole(role).includes(permission);
}

module.exports = {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  getPermissionsForRole,
  hasPermission,
};
