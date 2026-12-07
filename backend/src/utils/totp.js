/**
 * utils/totp.js — RFC 6238 Time-Based One-Time Password (TOTP) & Secret Wrapping
 *
 * Uses built-in Node crypto (HMAC-SHA1, 6-digit codes, 30s time step, ±1 step window).
 * TOTP secrets are encrypted at rest with AES-256-GCM before persisting to User.mfaSecret.
 */

const crypto = require("crypto");
const env = require("../config/env");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

/**
 * Encode a Buffer into RFC 4648 Base32 (no padding).
 * @param {Buffer} buffer
 * @returns {string}
 */
function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";

  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/**
 * Decode an RFC 4648 Base32 string into a Buffer.
 * @param {string} base32
 * @returns {Buffer}
 */
function base32Decode(base32) {
  const clean = String(base32).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];

  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Generate a fresh 20-byte random Base32 TOTP secret.
 * @returns {string}
 */
function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Compute a 6-digit TOTP code for a given Base32 secret and unix timestamp (ms).
 * @param {string} base32Secret
 * @param {number} [timestampMs=Date.now()]
 * @returns {string}
 */
function generateTotpCode(base32Secret, timestampMs = Date.now()) {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, "0");
}

/**
 * Verify a 6-digit TOTP code with ±1 time-step (30s) drift tolerance using constant-time compare.
 * @param {string} base32Secret
 * @param {string} code
 * @param {number} [timestampMs=Date.now()]
 * @param {number} [window=1]
 * @returns {boolean}
 */
function verifyTotpCode(base32Secret, code, timestampMs = Date.now(), window = 1) {
  const normalized = String(code || "").trim();
  if (!/^\d{6}$/.test(normalized)) return false;

  const codeBuf = Buffer.from(normalized, "utf8");
  for (let delta = -window; delta <= window; delta += 1) {
    const candidate = generateTotpCode(
      base32Secret,
      timestampMs + delta * TOTP_STEP_SECONDS * 1000
    );
    const candidateBuf = Buffer.from(candidate, "utf8");
    if (crypto.timingSafeEqual(codeBuf, candidateBuf)) {
      return true;
    }
  }
  return false;
}

/**
 * Build standard otpauth:// URI for authenticator apps.
 */
function buildOtpAuthUri({ email, secret, issuer = "CaseGuard" }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function deriveMfaWrappingKey() {
  return crypto
    .createHash("sha256")
    .update(`mfa-wrap:${env.JWT_SECRET}`, "utf8")
    .digest();
}

/**
 * Encrypt a plaintext Base32 TOTP secret with AES-256-GCM.
 * @param {string} plaintextSecret
 * @returns {string}
 */
function encryptMfaSecret(plaintextSecret) {
  const key = deriveMfaWrappingKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintextSecret, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt a stored AES-256-GCM MFA secret.
 * @param {string} packed
 * @returns {string}
 */
function decryptMfaSecret(packed) {
  const [ivHex, tagHex, dataHex] = String(packed || "").split(":");
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Invalid encrypted MFA secret format.");
  }
  const key = deriveMfaWrappingKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

module.exports = {
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  encryptMfaSecret,
  decryptMfaSecret,
};
