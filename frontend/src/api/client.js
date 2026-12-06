/**
 * client.js — Shared Axios API Client with JWT & Refresh Token Handling
 *
 * Stores short-lived access tokens in memory + sessionStorage (never localStorage,
 * and never falls back to stub tokens). Automatically attempts one silent refresh
 * on 401 responses before clearing the session.
 */

import axios from "axios";

const ACCESS_TOKEN_KEY = "caseguard_access_token";
const REFRESH_TOKEN_KEY = "caseguard_refresh_token";

let inMemoryAccessToken = null;
let inMemoryRefreshToken = null;
let refreshPromise = null;
let onAuthExpiredCallback = null;

function readSession(key) {
  try {
    return typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeSession(key, value) {
  try {
    if (typeof window !== "undefined") {
      if (value) {
        window.sessionStorage.setItem(key, value);
      } else {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory token still works
  }
}

export function getAccessToken() {
  if (!inMemoryAccessToken) {
    inMemoryAccessToken = readSession(ACCESS_TOKEN_KEY);
  }
  return inMemoryAccessToken;
}

export function getRefreshToken() {
  if (!inMemoryRefreshToken) {
    inMemoryRefreshToken = readSession(REFRESH_TOKEN_KEY);
  }
  return inMemoryRefreshToken;
}

export function setTokens(accessToken, refreshToken) {
  inMemoryAccessToken = accessToken || null;
  writeSession(ACCESS_TOKEN_KEY, accessToken || null);
  if (refreshToken !== undefined) {
    inMemoryRefreshToken = refreshToken || null;
    writeSession(REFRESH_TOKEN_KEY, refreshToken || null);
  }
}

export function clearTokens() {
  inMemoryAccessToken = null;
  inMemoryRefreshToken = null;
  writeSession(ACCESS_TOKEN_KEY, null);
  writeSession(REFRESH_TOKEN_KEY, null);
}

export function setOnAuthExpired(callback) {
  onAuthExpiredCallback = callback;
}

const baseURL = import.meta.env.VITE_API_BASE_URL || "/api";

const api = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

// ── Request Interceptor: attach Bearer JWT if present ─────────────────────────
api.interceptors.request.use(
  (config) => {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ── Response Interceptor: silent refresh on 401 ───────────────────────────────
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = originalRequest?.url || "";

    const isAuthEndpoint =
      url.includes("/auth/login") ||
      url.includes("/auth/refresh") ||
      url.includes("/auth/logout");

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      const refreshToken = getRefreshToken();
      if (refreshToken) {
        originalRequest._retry = true;
        try {
          if (!refreshPromise) {
            refreshPromise = axios
              .post(
                `${baseURL}/auth/refresh`,
                { refreshToken },
                { headers: { "Content-Type": "application/json" } }
              )
              .then((res) => {
                const payload = res.data?.data;
                if (!payload?.accessToken) {
                  throw new Error("Refresh failed");
                }
                setTokens(payload.accessToken, payload.refreshToken);
                return payload.accessToken;
              })
              .finally(() => {
                refreshPromise = null;
              });
          }

          const newAccessToken = await refreshPromise;
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return api(originalRequest);
        } catch {
          clearTokens();
          if (onAuthExpiredCallback) {
            onAuthExpiredCallback();
          }
        }
      } else {
        clearTokens();
        if (onAuthExpiredCallback) {
          onAuthExpiredCallback();
        }
      }
    }

    return Promise.reject(error);
  }
);

export default api;
