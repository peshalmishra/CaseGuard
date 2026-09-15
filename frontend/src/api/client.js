/**
 * client.js — Shared Axios API Client
 *
 * Import this in any component or hook to make API calls.
 * The interceptor automatically attaches the auth token.
 *
 * Usage:
 *   import api from "@/api/client";
 *   const { data } = await api.get("/cases");
 *   const { data } = await api.post("/cases", { title: "New Case" });
 *
 * TODO (Dev 1): Replace TOKEN_KEY with real token storage mechanism
 *               once JWT auth is implemented.
 */

import axios from "axios";

// Key used to store JWT in localStorage (change if using cookies)
const TOKEN_KEY = "caseguard_token";

// ── Axios Instance ────────────────────────────────────────────────────────────
const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api",
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

// ── Request Interceptor: attach auth token ────────────────────────────────────
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    } else {
      // STUB: use a fake token so backend stub middleware passes
      config.headers.Authorization = "Bearer stub-dev-token";
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ── Response Interceptor: global error handling ───────────────────────────────
api.interceptors.response.use(
  // Pass successful responses straight through
  (response) => response,
  (error) => {
    const status = error.response?.status;

    if (status === 401) {
      // TODO: Clear token, redirect to /login
      localStorage.removeItem(TOKEN_KEY);
      console.warn("Session expired. Redirecting to login...");
      // window.location.href = "/login";
    }

    if (status === 403) {
      console.error("Access denied.");
    }

    // Re-throw so callers can handle specific errors
    return Promise.reject(error);
  }
);

// ── Token Helpers ─────────────────────────────────────────────────────────────
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export default api;
