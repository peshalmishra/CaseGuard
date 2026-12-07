/**
 * utils/keys.js — Ed25519 Keypair Generation & AES-256-GCM Wrapping
 */

const crypto = require("crypto");
const env = require("../config/env");

/**
 * Generate an Ed25519 keypair and encrypt the private key with AES-256-GCM.
 * Private keys are never logged or returned in API responses.
 *
 * @param {string} [wrappingSecret]
 * @returns {{ publicKey: string, encryptedPrivateKey: string }}
 */
function generateEncryptedKeyPair(wrappingSecret = env.JWT_SECRET) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const key = crypto.createHash("sha256").update(wrappingSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKey, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    publicKey,
    encryptedPrivateKey: `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`,
  };
}

module.exports = { generateEncryptedKeyPair };
