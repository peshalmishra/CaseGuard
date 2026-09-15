/**
 * AuthContext.jsx — Mocked Authentication Context
 *
 * ⚠️  THIS IS A DEVELOPMENT STUB — Provides a fake logged-in user so pages
 *     can be built without a real auth system in place.
 *
 * TODO (Dev 1 — Auth Module):
 *   1. Replace MOCK_USER with real API call to POST /api/auth/login
 *   2. Store JWT in httpOnly cookie or secure localStorage
 *   3. Add token refresh logic
 *   4. Implement real logout (clear token + redirect)
 *   5. Handle session expiry
 */

import React, { createContext, useContext, useState } from "react";

// ── Fake User Object (matches backend STUB_USER shape) ────────────────────────
const MOCK_USER = {
  id: "stub-user-001",
  name: "Alex Johnson",
  email: "alex.johnson@precinct7.gov",
  role: "investigator",
  badgeNumber: "P7-0042",
  department: "Homicide Division",
  avatarInitials: "AJ",
};

// ── Context Definition ────────────────────────────────────────────────────────
const AuthContext = createContext(null);

/**
 * AuthProvider — wraps the app and provides auth state.
 * Currently hardcodes a logged-in user. Replace with real auth flow.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(MOCK_USER);   // null = logged out
  const [isLoading, setIsLoading] = useState(false);

  // TODO: Replace with real API call
  const login = async (email, password) => {
    setIsLoading(true);
    try {
      // Stub: simulate login delay
      await new Promise((r) => setTimeout(r, 600));
      setUser(MOCK_USER);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      setIsLoading(false);
    }
  };

  // TODO: Call DELETE /api/auth/logout, clear token
  const logout = () => {
    setUser(null);
  };

  const value = {
    user,
    isAuthenticated: Boolean(user),
    isLoading,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Hook to consume auth context in any component */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
