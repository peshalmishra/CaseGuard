/**
 * middleware/auditHook.js — Express Route Audit Hook Middleware
 *
 * Logs successful route actions via AuditService.log() without delaying or
 * breaking responses if an optional hook resolver is used, or awaits before send.
 */

const { AuditService } = require("../services/auditService");

/**
 * Create an Express middleware that records an AuditLog entry once a handler
 * completes with a 2xx/3xx status code.
 *
 * @param {string} action - Audit action identifier (e.g., "EVIDENCE_VIEWED")
 * @param {(req: import("express").Request) => { type: string, id: string, caseId?: string|null, metadata?: object }} resolver
 * @param {object} [db]
 */
function auditHook(action, resolver, db) {
  return (req, res, next) => {
    const originalJson = res.json.bind(res);
    let logged = false;

    res.json = async function patchedJson(payload) {
      if (!logged && res.statusCode < 400 && payload?.success !== false) {
        logged = true;
        try {
          const resolved = resolver ? resolver(req, payload) : {};
          await AuditService.log(
            action,
            req.user || null,
            {
              type: resolved.type || "SYSTEM",
              id: resolved.id || req.params?.id || req.user?.id || "SYSTEM",
              caseId: resolved.caseId || req.params?.caseId || null,
            },
            resolved.metadata || null,
            req.ip || null,
            req.headers["user-agent"] || null,
            db ? { db } : {}
          );
        } catch (err) {
          console.error(`Audit hook failed for ${action}:`, err.message);
        }
      }
      return originalJson(payload);
    };

    next();
  };
}

module.exports = { auditHook };
