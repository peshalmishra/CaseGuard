/**
 * services/ledger/LedgerService.js — Abstract Blockchain / Ledger Interface
 *
 * CaseGuard programs against this interface so PostgreSQL hash-chained storage
 * (PostgresLedger) can later be swapped for an external blockchain or Quorum/Besu
 * anchoring adapter without altering domain services.
 */

class LedgerService {
  /**
   * Append an immutable anchored block for an entity event.
   * @param {object} _payload
   * @param {object} [_options]
   * @returns {Promise<object>}
   */
  async anchor(_payload, _options = {}) {
    throw new Error("LedgerService.anchor() must be implemented by subclass.");
  }

  /**
   * Verify a single anchored block by ID (or blockHash).
   * @param {string} _blockId
   * @returns {Promise<object>}
   */
  async verify(_blockId) {
    throw new Error("LedgerService.verify() must be implemented by subclass.");
  }

  /**
   * Walk the entire ledger chain from genesis to tip and verify links + hashes.
   * @returns {Promise<object>}
   */
  async verifyChain() {
    throw new Error("LedgerService.verifyChain() must be implemented by subclass.");
  }

  /**
   * Retrieve all anchored blocks associated with a specific entity.
   * @param {string} _entityType
   * @param {string} _entityId
   * @returns {Promise<object[]>}
   */
  async getByEntity(_entityType, _entityId) {
    throw new Error("LedgerService.getByEntity() must be implemented by subclass.");
  }
}

module.exports = { LedgerService };
