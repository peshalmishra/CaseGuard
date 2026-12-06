import { useCallback, useEffect, useState } from "react";
import api from "../api/client";
import { formatRoleLabel } from "../context/AuthContext";

const ENTITY_TYPES = ["USER", "CASE", "DOCUMENT", "EVIDENCE"];

export default function Audit() {
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [q, setQ] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityTypeFilter, setEntityTypeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Chain verification
  const [verifying, setVerifying] = useState(false);
  const [chainResult, setChainResult] = useState(null);

  const fetchAuditLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 20 };
      if (q.trim()) params.q = q.trim();
      if (actionFilter.trim()) params.action = actionFilter.trim();
      if (entityTypeFilter) params.entityType = entityTypeFilter;
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;

      const res = await api.get("/audit", { params });
      const data = res.data?.data;
      setEntries(data?.items || []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load audit logs.");
    } finally {
      setLoading(false);
    }
  }, [page, q, actionFilter, entityTypeFilter, fromDate, toDate]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    setError("");
    try {
      const res = await api.get("/audit/verify-chain");
      setChainResult(res.data?.data || null);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to verify audit hash chain.");
    } finally {
      setVerifying(false);
    }
  };

  const clearFilters = () => {
    setQ("");
    setActionFilter("");
    setEntityTypeFilter("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Tamper-Evident Audit Trail</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Append-only hash-chained compliance log ({total} recorded events).
          </p>
        </div>

        <button
          type="button"
          id="verify-audit-chain-btn"
          onClick={handleVerifyChain}
          disabled={verifying}
          className="btn-primary"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
          </svg>
          {verifying ? "Walking Hash Chain..." : "Verify Audit Chain"}
        </button>
      </div>

      {/* Chain Verification Result */}
      {chainResult && (
        <div
          data-testid="audit-chain-result"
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
                {chainResult.valid ? "CHAIN INTACT" : "CHAIN BROKEN"}
              </span>
              <span className="text-sm font-semibold">
                {chainResult.verifiedCount} / {chainResult.totalEntries} entries verified
              </span>
            </div>
            {!chainResult.valid && (
              <span className="text-xs font-mono font-semibold text-red-700">
                First broken link: sequence #{chainResult.brokenSequence} (index {chainResult.brokenAtIndex})
              </span>
            )}
          </div>

          <p className="text-xs mt-2">
            {chainResult.valid
              ? "Every audit entry's SHA-256 entryHash and prevHash link matches from genesis to latest."
              : chainResult.reason}
          </p>

          {!chainResult.valid && (
            <div className="mt-3 p-3 rounded-lg bg-white/80 border border-red-200 text-[11px] font-mono space-y-1 break-all">
              <p>Broken Entry ID: {chainResult.brokenEntryId}</p>
              <p>Expected Hash: {chainResult.expectedHash}</p>
              <p>Actual Hash: {chainResult.actualHash}</p>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <input
            type="text"
            placeholder="Search action, entity, IP..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="lg:col-span-2 rounded-lg border-gray-200 text-sm"
          />

          <input
            type="text"
            placeholder="Action (e.g. USER_LOGIN)"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          />

          <select
            value={entityTypeFilter}
            onChange={(e) => {
              setEntityTypeFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Entity Types</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            title="From date"
            className="rounded-lg border-gray-200 text-sm"
          />

          <div className="flex gap-2">
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              title="To date"
              className="w-full rounded-lg border-gray-200 text-sm"
            />
            {(q || actionFilter || entityTypeFilter || fromDate || toDate) && (
              <button type="button" onClick={clearFilters} className="btn-secondary px-3 text-xs">
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-sm text-gray-500">Loading audit entries...</div>
        ) : entries.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-500">No audit entries match filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Seq
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Timestamp
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Action
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Actor
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Entity / Case
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">
                    Hash Chain
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-100 text-xs">
                {entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-gray-50/70">
                    <td className="px-4 py-3 font-mono font-semibold text-navy-600">
                      #{entry.sequence}
                    </td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`badge ${
                          entry.action.includes("FAILED") ||
                          entry.action.includes("TAMPER") ||
                          entry.action.includes("LOCKED")
                            ? "bg-red-100 text-red-800"
                            : "bg-navy-50 text-navy-700"
                        }`}
                      >
                        {entry.action}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {entry.user ? (
                        <div>
                          <p className="font-medium text-gray-900">{entry.user.name}</p>
                          <p className="text-[11px] text-gray-400">
                            {formatRoleLabel(entry.user.role)}
                          </p>
                        </div>
                      ) : (
                        <span className="text-gray-400">System / Anonymous</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-800">
                        {entry.entityType}:{" "}
                        <span className="font-mono text-[11px] text-gray-500">
                          {entry.entityId.slice(0, 14)}
                          {entry.entityId.length > 14 ? "..." : ""}
                        </span>
                      </p>
                      {entry.case && (
                        <p className="text-[11px] font-mono text-navy-600">
                          {entry.case.caseNumber}
                        </p>
                      )}
                      {entry.metadata && (
                        <p className="text-[11px] text-gray-400 truncate max-w-xs" title={JSON.stringify(entry.metadata)}>
                          {JSON.stringify(entry.metadata)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-gray-500">
                      <p title={entry.entryHash}>H: {entry.entryHash?.slice(0, 14)}...</p>
                      <p title={entry.prevHash || ""}>
                        P: {entry.prevHash ? `${entry.prevHash.slice(0, 14)}...` : "GENESIS"}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-gray-100 bg-gray-50/50">
            <p className="text-xs text-gray-500">
              Page {page} of {totalPages} ({total} total)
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
