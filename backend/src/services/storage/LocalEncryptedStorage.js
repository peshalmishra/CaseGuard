/**
 * services/storage/LocalEncryptedStorage.js — AES-256-GCM Local Disk Storage
 *
 * Stores ONLY AES-256-GCM ciphertext on disk with a unique 12-byte random IV
 * and 16-byte authentication tag per file. Plaintext is never persisted to disk.
 */

const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const StorageService = require("./StorageService");
const { sha256 } = require("../../utils/hash");
const env = require("../../config/env");

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

/**
 * Derive a 32-byte AES-256 key from either a 64-char hex string or arbitrary passphrase.
 * @param {string} rawKey
 * @returns {Buffer}
 */
function deriveAes256Key(rawKey) {
  if (!rawKey || typeof rawKey !== "string") {
    throw new Error("Encryption key is required.");
  }
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

class LocalEncryptedStorage extends StorageService {
  /**
   * @param {object} [options]
   * @param {string} [options.rootDir]
   * @param {string} [options.encryptionKey]
   */
  constructor(options = {}) {
    super();
    this.rootDir = path.resolve(options.rootDir || env.STORAGE_LOCAL_DIR);
    this.key = deriveAes256Key(options.encryptionKey || env.FILE_ENCRYPTION_KEY);
  }

  /**
   * Resolve a relative storagePath safely within rootDir (prevents path traversal).
   * @param {string} relativePath
   * @returns {string}
   */
  resolveSafePath(relativePath) {
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid storagePath.");
    }
    const normalized = relativePath.replace(/^[/\\]+/, "");
    const resolved = path.resolve(this.rootDir, normalized);
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : this.rootDir + path.sep;
    if (resolved !== this.rootDir && !resolved.startsWith(rootWithSep)) {
      throw new Error("Path traversal detected in storagePath.");
    }
    return resolved;
  }

  async put(buffer, { storagePath }) {
    if (!Buffer.isBuffer(buffer)) {
      throw new Error("LocalEncryptedStorage.put expects a Buffer.");
    }

    const fullPath = this.resolveSafePath(storagePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });

    const digest = sha256(buffer);
    const iv = crypto.randomBytes(IV_LENGTH_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });

    const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
    const authTag = cipher.getAuthTag();

    await fs.writeFile(fullPath, ciphertext);

    return {
      storagePath,
      iv: iv.toString("hex"),
      authTag: authTag.toString("hex"),
      size: buffer.length,
      sha256: digest,
    };
  }

  async get(storagePath, { iv, authTag }) {
    if (!iv || !authTag) {
      throw new Error("Missing AES-256-GCM iv or authTag.");
    }

    const fullPath = this.resolveSafePath(storagePath);
    const ciphertext = await fs.readFile(fullPath);

    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      this.key,
      Buffer.from(iv, "hex"),
      { authTagLength: AUTH_TAG_LENGTH_BYTES }
    );
    decipher.setAuthTag(Buffer.from(authTag, "hex"));

    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  async delete(storagePath) {
    const fullPath = this.resolveSafePath(storagePath);
    await fs.unlink(fullPath).catch((err) => {
      if (err.code !== "ENOENT") throw err;
    });
  }

  async exists(storagePath) {
    const fullPath = this.resolveSafePath(storagePath);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

module.exports = {
  LocalEncryptedStorage,
  deriveAes256Key,
};
