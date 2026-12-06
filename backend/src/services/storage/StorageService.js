/**
 * services/storage/StorageService.js — Abstract Storage Interface
 *
 * Allows LocalEncryptedStorage to be swapped for S3/KMS-backed storage later
 * without changing route or service callers.
 */

class StorageService {
  /**
   * Encrypt and persist a plaintext Buffer.
   * @param {Buffer} _buffer
   * @param {{ storagePath: string }} _options
   * @returns {Promise<{ storagePath: string, iv: string, authTag: string, size: number, sha256: string }>}
   */
  async put(_buffer, _options) {
    throw new Error("StorageService.put() not implemented");
  }

  /**
   * Read and decrypt a stored object back into plaintext Buffer.
   * @param {string} _storagePath
   * @param {{ iv: string, authTag: string }} _encryptionMeta
   * @returns {Promise<Buffer>}
   */
  async get(_storagePath, _encryptionMeta) {
    throw new Error("StorageService.get() not implemented");
  }

  /**
   * Delete a stored object.
   * @param {string} _storagePath
   * @returns {Promise<void>}
   */
  async delete(_storagePath) {
    throw new Error("StorageService.delete() not implemented");
  }

  /**
   * Check whether a stored object exists.
   * @param {string} _storagePath
   * @returns {Promise<boolean>}
   */
  async exists(_storagePath) {
    throw new Error("StorageService.exists() not implemented");
  }
}

module.exports = StorageService;
