/**
 * utils/cookies.js — HttpOnly Cookie Helpers for Access & Refresh Tokens
 */

const env = require("../config/env");

const ACCESS_COOKIE_NAME = "cg_access_token";
const REFRESH_COOKIE_NAME = "cg_refresh_token";

function parseExpiryToMs(expiresIn) {
  if (typeof expiresIn === "number") return expiresIn * 1000;
  const match = String(expiresIn || "15m").match(/^(\d+)([smhd])$/i);
  if (!match) return 15 * 60 * 1000;
  const amount = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * (multipliers[unit] || 60 * 1000);
}

function getBaseCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
  };
}

function setAuthCookies(res, accessToken, refreshToken) {
  const base = getBaseCookieOptions();

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    path: "/",
    maxAge: parseExpiryToMs(env.JWT_ACCESS_EXPIRES_IN),
  });

  if (refreshToken) {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      ...base,
      path: "/api/auth",
      maxAge: env.JWT_REFRESH_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000,
    });
  }
}

function clearAuthCookies(res) {
  const base = getBaseCookieOptions();
  res.clearCookie(ACCESS_COOKIE_NAME, { ...base, path: "/" });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...base, path: "/api/auth" });
}

module.exports = {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  clearAuthCookies,
};
