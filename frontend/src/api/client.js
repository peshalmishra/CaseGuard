/**
 * client.js — Shared Axios API Client using HttpOnly Cookies
 *
 * Authentication tokens (cg_access_token, cg_refresh_token) are stored in
 * httpOnly cookies managed by the backend and never exposed to page scripts
 * (localStorage / sessionStorage are not used for tokens).
 */

import axios from "axios";

let refreshPromise = null;
let onAuthExpiredCallback = null;

export function setOnAuthExpired(callback) {
  onAuthExpiredCallback = callback;
}

const baseURL = import.meta.env.VITE_API_BASE_URL || "/api";

const api = axios.create({
  baseURL,
  timeout: 15000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

// ── Response Interceptor: silent cookie refresh on 401 ──────────────────────────
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = originalRequest?.url || "";

    const isAuthEndpoint =
      url.includes("/auth/login") ||
      url.includes("/auth/mfa/verify") ||
      url.includes("/auth/refresh") ||
      url.includes("/auth/logout") ||
      url.includes("/auth/forgot-password") ||
      url.includes("/auth/reset-password");

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = axios
            .post(
              `${baseURL}/auth/refresh`,
              {},
              {
                withCredentials: true,
                headers: { "Content-Type": "application/json" },
              }
            )
            .finally(() => {
              refreshPromise = null;
            });
        }

        await refreshPromise;
        return api(originalRequest);
      } catch {
        if (onAuthExpiredCallback) {
          onAuthExpiredCallback();
        }
      }
    }

    return Promise.reject(error);
  }
);

export default api;
