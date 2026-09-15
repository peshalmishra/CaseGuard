/**
 * auth.js — JWT Authentication Middleware (STUB)
 *
 * ⚠️  THIS IS A DEVELOPMENT STUB — NOT PRODUCTION-READY
 *
 * Current behaviour:
 *   - Accepts ANY "Bearer <token>" value without verification
 *   - Attaches a hardcoded fake user to req.user
 *
 * TODO (Dev 1 — Auth Module):
 *   1. Replace the stub body with real JWT verification using jwt.verify()
 *   2. Look up the user from the database using the decoded token's sub claim
 *   3. Attach the real user object to req.user
 *   4. Handle token expiry and revocation (blacklist or short-lived tokens)
 *
 * Usage:
 *   router.get("/protected", authenticate, (req, res) => { ... })
 */

const jwt = require("jsonwebtoken");
const env = require("../config/env");

// Fake user attached to all "authenticated" requests during development
const STUB_USER = {
  id: "stub-user-001",
  name: "Alex Johnson",
  email: "alex.johnson@precinct7.gov",
  role: "investigator", // roles: admin | investigator | prosecutor | viewer
  badgeNumber: "P7-0042",
};

/**
 * authenticate — protects a route by requiring a Bearer token.
 * In stub mode, any non-empty token is accepted.
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.fail("Authentication required. Provide a Bearer token.", 401);
  }

  const token = authHeader.slice(7); // Strip "Bearer "

  if (!token) {
    return res.fail("Token is empty.", 401);
  }

  // ── STUB: skip real verification ──────────────────────────────────────────
  // TODO: replace the block below with:
  // try {
  //   const decoded = jwt.verify(token, env.JWT_SECRET);
  //   req.user = await prisma.user.findUnique({ where: { id: decoded.sub } });
  //   if (!req.user) return res.fail("User not found.", 401);
  // } catch (err) {
  //   return res.fail("Invalid or expired token.", 401);
  // }
  req.user = STUB_USER;
  // ── END STUB ──────────────────────────────────────────────────────────────

  next();
}

/**
 * authorize — role-based access control guard.
 * Use AFTER authenticate.
 *
 * @param {...string} roles - Allowed roles
 * @example router.delete("/:id", authenticate, authorize("admin"), handler)
 */
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.fail("You do not have permission to perform this action.", 403);
    }
    next();
  };
}

module.exports = { authenticate, authorize };
