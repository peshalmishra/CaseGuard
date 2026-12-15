import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../api/client";

const LEDGER_ENTITY_TYPES = [
  "CASE",
  "DOCUMENT_VERSION",
  "EVIDENCE",
  "EVIDENCE_TRANSFER",
  "DIGITAL_SIGNATURE",
  "AUDIT_LOG",
];

export default function Ledger() {
  const [searchParams] = useSearchParams();
  const [blocks, setBlocks] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  // Filters
  const [entityTypeFilter, setEntityTypeFilter] = useState(searchParams.get("entityType") || "");
  const [q, setQ] = useState(searchParams.get("entityId") || "");

  // Verification states
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainResult, setChainResult] = useState(null);
  const [blockVerifyMap, setBlockVerifyMap] = useState({});
  const [anchoringCheckpoint, setAnchoringCheckpoint] = useState(false);

  const fetchBlocks = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 20 };
      if (entityTypeFilter) params.entityType = entityTypeFilter;
      if (q.trim()) params.q = q.trim();

      const res = await api.get("/ledger/blocks", { params });
      const data = res.data?.data;
      setBlocks(data?.items || []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load ledger blocks.");
    } finally {
      setLoading(false);
    }
  }, [page, entityTypeFilter, q]);

  useEffect(() => {
    fetchBlocks();
  }, [fetchBlocks]);

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    setError("");
    setActionMsg("");
    try {
      const res = await api.get("/ledger/verify-chain");
      setChainResult(res.data?.data || null);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to verify ledger chain.");
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleVerifyBlock = async (blockId) => {
    setError("");
    try {
      const res = await api.get(`/ledger/blocks/${blockId}/verify`);
      setBlockVerifyMap((prev) => ({ ...prev, [blockId]: res.data?.data }));
    } catch (err) {
      setError(err.response?.data?.error || "Failed to verify block.");
    }
  };

  const handleAnchorCheckpoint = async () => {
    setAnchoringCheckpoint(true);
    setError("");
    setActionMsg("");
    try {
      const res = await api.post("/ledger/checkpoint", {});
      const blk = res.data?.data?.block;
      setActionMsg(`Anchored audit checkpoint block #${blk?.blockIndex || ""}.`);
      await fetchBlocks();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to anchor audit checkpoint.");
    } finally {
      setAnchoringCheckpoint(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Ledger Explorer</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Append-only SHA-256 anchored blocks across documents, signatures, custody transfers, and audit checkpoints ({total} blocks).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAnchorCheckpoint}
            disabled={anchoringCheckpoint}
            className="btn-secondary text-xs"
          >
            {anchoringCheckpoint ? "Anchoring..." : "Anchor Audit Checkpoint"}
          </button>
          <button
            type="button"
            id="verify-ledger-chain-btn"
            onClick={handleVerifyChain}
            disabled={verifyingChain}
            className="btn-primary text-xs"
          >
            {verifyingChain ? "Verifying Chain..." : "Verify Ledger Chain"}
          </button>
        </div>
      </div>

      {/* Chain Verification Banner */}
      {chainResult && (
        <div
          data-testid="ledger-chain-result"
          className={`rounded-xl2 p-5 border shadow-sm ${
            chainResult.valid
              ? "bg-emerald-50 border-emerald-300 text-emerald-950"
              : "bg-red-50 border-red-300 text-red-950"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                  chainResult.valid
                    ? "bg-emerald-600 text-white"
                    : "bg-red-600 text-white"
                }`}
              >
                {chainResult.valid ? "LEDGER CHAIN INTACT" : "LEDGER CHAIN BROKEN"}
              </span>
              <span className="text-sm font-semibold">
                {chainResult.verifiedCount} / {chainResult.totalBlocks} blocks verified
              </span>
            </div>
            {!chainResult.valid && (
              <span className="text-xs font-mono font-semibold text-red-700">
                Broken at block #{chainResult.brokenBlockIndex}
              </span>
            )}
          </div>
          <p className="text-xs mt-2">
            {chainResult.valid
              ? "Every LedgerBlock's blockHash, metadataHash, and previousBlockHash link verified from genesis (#1) to tip."
              : chainResult.reason}
          </p>
          {!chainResult.valid && (
            <div className="mt-2 p-2.5 rounded bg-white/80 border border-red-200 text-[11px] font-mono break-all">
              <p>Expected: {chainResult.expectedHash}</p>
              <p>Actual: {chainResult.actualHash}</p>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Search entity ID, block hash, data hash, signer..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="sm:col-span-2 rounded-lg border-gray-200 text-sm"
          />
          <select
            value={entityTypeFilter}
            onChange={(e) => {
              setEntityTypeFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Ledger Entity Types</option>
            {LEDGER_ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {actionMsg}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Blocks List */}
      <div className="space-y-3">
        {loading ? (
          <div className="card p-12 text-center text-sm text-gray-500">Loading ledger blocks...</div>
        ) : blocks.length === 0 ? (
          <div className="card p-12 text-center text-sm text-gray-500">
            No ledger blocks match your filters.
          </div>
        ) : (
          blocks.map((blk) => {
            const blkCheck = blockVerifyMap[blk.id];
            return (
              <div key={blk.id} className="card card-hover space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded bg-navy-500 text-white text-xs font-mono font-bold">
                      Block #{blk.index}
                    </span>
                    <span className="badge bg-navy-50 text-navy-700 font-semibold">
                      {blk.entityType}
                    </span>
                    <span className="badge bg-amber-50 text-amber-800 border border-amber-200 font-mono">
                      {blk.action}
                    </span>
                    {blkCheck && (
                      <span
                        className={`badge font-bold ${
                          blkCheck.valid
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : "bg-red-100 text-red-800 border border-red-300"
                        }`}
                      >
                        {blkCheck.valid ? "BLOCK VALID" : "BLOCK INVALID"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs text-gray-400">
                      {new Date(blk.timestamp).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleVerifyBlock(blk.id)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      Verify Block
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono bg-gray-50 p-3 rounded-lg break-all text-gray-600">
                  <p>
                    <span className="text-gray-400">Entity ID:</span> {blk.entityId}
                  </p>
                  <p>
                    <span className="text-gray-400">Signer:</span> {blk.signer || "SYSTEM"}
                  </p>
                  <p>
                    <span className="text-gray-400">Data Hash:</span> {blk.dataHash}
                  </p>
                  <p>
                    <span className="text-gray-400">Meta Hash:</span> {blk.metadataHash || "LEGACY"}
                  </p>
                  <p>
                    <span className="text-gray-400">Prev Hash:</span> {blk.previousBlockHash}
                  </p>
                  <p>
                    <span className="text-gray-400">Block Hash:</span> {blk.blockHash}
                  </p>
                </div>

                {blkCheck && !blkCheck.valid && (
                  <p className="text-xs font-semibold text-red-700">{blkCheck.reason}</p>
                )}
              </div>
            );
          })
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2">
            <p className="text-xs text-gray-500">
              Page {page} of {totalPages} ({total} blocks)
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn-secondary px-3 py-1 text-xs disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="btn-secondary px-3 py-1 text-xs disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
