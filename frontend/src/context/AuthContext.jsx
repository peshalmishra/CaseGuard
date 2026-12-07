/**
 * AuthContext.jsx — HttpOnly Cookie JWT Authentication, MFA & RBAC Context
 */

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import api, { setOnAuthExpired } from "../api/client";

const AuthContext = createContext(null);

export const ROLE_LABELS = {
  ADMIN: "Administrator",
  INVESTIGATING_OFFICER: "Investigating Officer",
  POLICE_OFFICER: "Police Officer",
  EVIDENCE_CUSTODIAN: "Evidence Custodian",
  FORENSIC_OFFICER: "Forensic Officer",
  PROSECUTOR: "Prosecutor",
  COURT_OFFICER: "Court Officer",
  AUDITOR: "Auditor",
};

export function formatRoleLabel(role) {
  if (!role) return "";
  return ROLE_LABELS[role] || role.replace(/_/g, " ");
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);

  const resetAuthState = useCallback(() => {
    setUser(null);
    setPermissions([]);
  }, []);

  const refreshMe = useCallback(async () => {
    const res = await api.get("/auth/me");
    const data = res.data?.data;
    if (data?.user) {
      setUser(data.user);
      setPermissions(data.permissions || []);
      return data.user;
    }
    resetAuthState();
    return null;
  }, [resetAuthState]);

  useEffect(() => {
    setOnAuthExpired(resetAuthState);

    let cancelled = false;
    api
      .get("/auth/me")
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data;
        if (data?.user) {
          setUser(data.user);
          setPermissions(data.permissions || []);
        } else {
          resetAuthState();
        }
      })
      .catch(() => {
        if (!cancelled) {
          resetAuthState();
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsInitializing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [resetAuthState]);

  const login = async (email, password) => {
    setIsLoading(true);
    try {
      const res = await api.post("/auth/login", { email, password });
      const data = res.data?.data;
      if (!res.data?.success) {
        return { success: false, error: res.data?.error || "Login failed." };
      }

      if (data?.mfaRequired && data?.mfaToken) {
        return {
          success: false,
          mfaRequired: true,
          mfaToken: data.mfaToken,
        };
      }

      if (!data?.user) {
        return { success: false, error: "Unexpected login response." };
      }

      setUser(data.user);
      setPermissions(data.permissions || []);
      return { success: true, user: data.user };
    } catch (err) {
      const errorMsg =
        err.response?.data?.error ||
        err.message ||
        "Login failed. Please verify your credentials.";
      return { success: false, error: errorMsg };
    } finally {
      setIsLoading(false);
    }
  };

  const verifyMfaLogin = async (mfaToken, code) => {
    setIsLoading(true);
    try {
      const res = await api.post("/auth/mfa/verify", { mfaToken, code });
      const data = res.data?.data;
      if (!res.data?.success || !data?.user) {
        return { success: false, error: res.data?.error || "MFA verification failed." };
      }
      setUser(data.user);
      setPermissions(data.permissions || []);
      return { success: true, user: data.user };
    } catch (err) {
      const errorMsg =
        err.response?.data?.error ||
        err.message ||
        "Invalid 6-digit verification code.";
      return { success: false, error: errorMsg };
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout", {});
    } catch {
      // Clear local state regardless of network status
    } finally {
      resetAuthState();
    }
  };

  const can = useCallback(
    (permission) => permissions.includes(permission),
    [permissions]
  );

  const hasRole = useCallback(
    (...roles) => Boolean(user && roles.includes(user.role)),
    [user]
  );

  const value = {
    user,
    permissions,
    isAuthenticated: Boolean(user),
    isLoading,
    isInitializing,
    login,
    verifyMfaLogin,
    refreshMe,
    logout,
    can,
    hasRole,
    roleLabel: formatRoleLabel(user?.role),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Hook to consume auth context in any component */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
