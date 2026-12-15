/**
 * utils/keys.js — ECDSA (P-256) Keypair Generation, Wrapping & Signing Helpers
 *
 * Prototype Security Tradeoff:
 *   Per-user ECDSA P-256 (prime256v1) keypairs are generated on the server
 *   at user creation or first login. Public keys (SPKI PEM) are stored in
 *   plaintext on User.publicKey, while PKCS8 private keys are encrypted at rest
 *   with AES-256-GCM using a server-managed wrapping key derived from JWT_SECRET
 *   (User.encryptedPrivateKey). Storing server-encrypted private keys in the
 *   database is an intentional prototype tradeoff for zero-setup UX; production
 *   deployments should migrate to client-side WebCrypto/smartcard keys or an
 *   isolated HSM / KMS signing service so the API server never holds raw keys.
 */

const crypto = require("crypto");
const env = require("../config/env");

const KEY_ALGORITHM = "ECDSA-P256";
const EC_CURVE = "prime256v1";

/**
 * Derive a 32-byte AES-256 wrapping key from the configured server secret.
 * @param {string} [wrappingSecret]
 * @returns {Buffer}
 */
function deriveWrappingKey(wrappingSecret = env.JWT_SECRET) {
  return crypto.createHash("sha256").update(String(wrappingSecret), "utf8").digest();
}

/**
 * Generate an ECDSA P-256 (prime256v1) keypair and encrypt the private key
 * with AES-256-GCM using the server wrapping key.
 * Private keys are never logged or returned in API responses.
 *
 * @param {string} [wrappingSecret]
 * @returns {{ publicKey: string, encryptedPrivateKey: string }}
 */
function generateEncryptedKeyPair(wrappingSecret = env.JWT_SECRET) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: EC_CURVE,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const key = deriveWrappingKey(wrappingSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKey, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    publicKey,
    encryptedPrivateKey: `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`,
  };
}

/**
 * Decrypt a stored AES-256-GCM wrapped private key PEM.
 * Never log or expose the returned PEM outside signing execution.
 *
 * @param {string} encryptedPrivateKey
 * @param {string} [wrappingSecret]
 * @returns {string} PKCS8 PEM private key
 */
function decryptPrivateKey(encryptedPrivateKey, wrappingSecret = env.JWT_SECRET) {
  const parts = String(encryptedPrivateKey || "").split(":");
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error("Invalid encrypted private key format.");
  }

  const [ivHex, authTagHex, cipherHex] = parts;
  const key = deriveWrappingKey(wrappingSecret);
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Check whether the stored publicKey and encryptedPrivateKey form a valid
 * ECDSA P-256 (prime256v1) pair decryptable by the current server secret.
 *
 * @param {string|null|undefined} publicKeyPem
 * @param {string|null|undefined} encryptedPrivateKey
 * @param {string} [wrappingSecret]
 * @returns {boolean}
 */
function isEcdsaP256KeyPair(
  publicKeyPem,
  encryptedPrivateKey,
  wrappingSecret = env.JWT_SECRET
) {
  try {
    if (!publicKeyPem || !encryptedPrivateKey) return false;
    const pubKeyObj = crypto.createPublicKey(publicKeyPem);
    if (
      pubKeyObj.asymmetricKeyType !== "ec" ||
      pubKeyObj.asymmetricKeyDetails?.namedCurve !== EC_CURVE
    ) {
      return false;
    }

    const privateKeyPem = decryptPrivateKey(encryptedPrivateKey, wrappingSecret);
    const privKeyObj = crypto.createPrivateKey(privateKeyPem);
    return (
      privKeyObj.asymmetricKeyType === "ec" &&
      privKeyObj.asymmetricKeyDetails?.namedCurve === EC_CURVE
    );
  } catch {
    return false;
  }
}

/**
 * Sign a SHA-256 payload hash using the signer's encrypted ECDSA P-256 private key.
 *
 * @param {string} payloadHash - 64-character hex SHA-256 digest
 * @param {string} encryptedPrivateKey - AES-256-GCM wrapped PKCS8 private key
 * @param {string} [wrappingSecret]
 * @returns {string} Base64-encoded DER ECDSA signature
 */
function signHashWithPrivateKey(
  payloadHash,
  encryptedPrivateKey,
  wrappingSecret = env.JWT_SECRET
) {
  if (!payloadHash || typeof payloadHash !== "string") {
    throw new Error("Payload SHA-256 hash is required for signing.");
  }

  const privateKeyPem = decryptPrivateKey(encryptedPrivateKey, wrappingSecret);
  const signer = crypto.createSign("SHA256");
  signer.update(payloadHash, "utf8");
  signer.end();
  return signer.sign(privateKeyPem, "base64");
}

/**
 * Verify an ECDSA P-256 signature against a payload SHA-256 hash and SPKI PEM public key.
 *
 * @param {string} payloadHash
 * @param {string} signature - Base64-encoded DER ECDSA signature
 * @param {string} publicKeyPem - SPKI PEM ECDSA P-256 public key
 * @returns {boolean}
 */
function verifySignatureWithPublicKey(payloadHash, signature, publicKeyPem) {
  try {
    if (!payloadHash || !signature || !publicKeyPem) return false;
    const pubKeyObj = crypto.createPublicKey(publicKeyPem);
    if (
      pubKeyObj.asymmetricKeyType !== "ec" ||
      pubKeyObj.asymmetricKeyDetails?.namedCurve !== EC_CURVE
    ) {
      return false;
    }

    const verifier = crypto.createVerify("SHA256");
    verifier.update(String(payloadHash), "utf8");
    verifier.end();
    return verifier.verify(pubKeyObj, String(signature), "base64");
  } catch {
    return false;
  }
}

module.exports = {
  KEY_ALGORITHM,
  EC_CURVE,
  generateEncryptedKeyPair,
  decryptPrivateKey,
  isEcdsaP256KeyPair,
  signHashWithPrivateKey,
  verifySignatureWithPublicKey,
};
