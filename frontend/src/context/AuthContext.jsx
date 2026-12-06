/**
 * AuthContext.jsx — Real JWT Authentication & RBAC Context
 */

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import api, {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setOnAuthExpired,
  setTokens,
} from "../api/client";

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
    clearTokens();
    setUser(null);
    setPermissions([]);
  }, []);

  useEffect(() => {
    setOnAuthExpired(() => {
      setUser(null);
      setPermissions([]);
    });

    const hasStoredSession = Boolean(getAccessToken() || getRefreshToken());
    if (!hasStoredSession) {
      setIsInitializing(false);
      return;
    }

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
      if (!res.data?.success || !data?.accessToken || !data?.user) {
        return { success: false, error: res.data?.error || "Login failed." };
      }

      setTokens(data.accessToken, data.refreshToken);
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

  const logout = async () => {
    const refreshToken = getRefreshToken();
    try {
      if (getAccessToken()) {
        await api.post("/auth/logout", refreshToken ? { refreshToken } : {});
      }
    } catch {
      // Ignore network errors during logout; always clear client session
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
