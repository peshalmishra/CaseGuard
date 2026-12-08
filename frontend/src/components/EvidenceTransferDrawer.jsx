import { useCallback, useEffect, useState } from "react";
import api from "../api/client";
import { formatRoleLabel, useAuth } from "../context/AuthContext";
import { EVIDENCE_STATUS_META, EVIDENCE_TYPE_META } from "../utils/evidenceConstants";

export default function EvidenceTransferDrawer({ evidenceItem, onClose, onUpdated }) {
  const { can } = useAuth();
  const [chain, setChain] = useState([]);
  const [chainValid, setChainValid] = useState(true);
  const [custodians, setCustodians] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Transfer form
  const [toUserId, setToUserId] = useState("");
  const [toLocation, setToLocation] = useState("");
  const [newStatus, setNewStatus] = useState("SECURED");
  const [reason, setReason] = useState("");
  const [conditionNotes, setConditionNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadChain = useCallback(async () => {
    if (!evidenceItem?.id) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.get(`/evidence/${evidenceItem.id}/chain-of-custody`);
      const data = res.data?.data;
      setChain(data?.chain || []);
      setChainValid(Boolean(data?.chainValid));
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load custody chain.");
    } finally {
      setLoading(false);
    }
  }, [evidenceItem?.id]);

  useEffect(() => {
    if (!evidenceItem?.id) return;
    loadChain();
    if (can("evidence:transfer")) {
      api
        .get("/evidence/custodians")
        .then((res) => {
          const users = res.data?.data?.users || [];
          setCustodians(users);
          if (users.length > 0 && !toUserId) setToUserId(users[0].id);
        })
        .catch(() => {});
    }
  }, [evidenceItem?.id, can, loadChain]);

  if (!evidenceItem) return null;

  const typeMeta = EVIDENCE_TYPE_META[evidenceItem.type] || EVIDENCE_TYPE_META.PHYSICAL;

  const handleTransferSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await api.post(`/evidence/${evidenceItem.id}/chain-of-custody`, {
        toUserId,
        toLocation: toLocation.trim() || null,
        newStatus,
        reason: reason.trim(),
        conditionNotes: conditionNotes.trim() || null,
      });
      setReason("");
      setConditionNotes("");
      setToLocation("");
      await loadChain();
      if (onUpdated) onUpdated();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to record custody transfer.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col animate-slide-in">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-start justify-between gap-4 bg-navy-500 text-white">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-white/15">
                {evidenceItem.evidenceNumber}
              </span>
              <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
            </div>
            <h3 className="text-lg font-bold mt-1">{evidenceItem.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white text-lg leading-none"
            aria-label="Close custody drawer"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Chain status */}
          <div
            className={`rounded-xl p-3.5 border flex items-center justify-between ${
              chainValid
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            <div>
              <p className="text-xs font-bold uppercase tracking-wider">
                {chainValid ? "CUSTODY CHAIN INTACT" : "CUSTODY CHAIN BROKEN"}
              </p>
              <p className="text-xs mt-0.5">
                Current Custodian: <strong>{evidenceItem.currentCustodian?.name || "Unassigned"}</strong>
              </p>
            </div>
            <span className="text-xs font-mono">{chain.length} transfers</span>
          </div>

          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Transfer Form */}
          {can("evidence:transfer") && (
            <form
              onSubmit={handleTransferSubmit}
              className="rounded-xl border border-gray-200 p-4 space-y-3"
            >
              <h4 className="text-sm font-semibold text-gray-900">Record Custody Transfer</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Transfer To *
                  </label>
                  <select
                    value={toUserId}
                    onChange={(e) => setToUserId(e.target.value)}
                    required
                    className="w-full rounded-lg border-gray-300 text-xs"
                  >
                    {custodians.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({formatRoleLabel(u.role)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    New Status
                  </label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value)}
                    className="w-full rounded-lg border-gray-300 text-xs"
                  >
                    {Object.entries(EVIDENCE_STATUS_META).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <input
                type="text"
                value={toLocation}
                onChange={(e) => setToLocation(e.target.value)}
                placeholder="Destination vault / lab / courtroom location"
                className="w-full rounded-lg border-gray-300 text-xs"
              />
              <input
                type="text"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Transfer reason * (e.g. Ballistics lab analysis)"
                className="w-full rounded-lg border-gray-300 text-xs"
              />
              <input
                type="text"
                value={conditionNotes}
                onChange={(e) => setConditionNotes(e.target.value)}
                placeholder="Tamper seal / condition notes (optional)"
                className="w-full rounded-lg border-gray-300 text-xs"
              />
              <button
                type="submit"
                disabled={submitting}
                className="btn-primary text-xs w-full justify-center"
              >
                {submitting ? "Recording Transfer..." : "Append Custody Transfer"}
              </button>
            </form>
          )}

          {/* Transfer Timeline */}
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-gray-900">Chain of Custody History</h4>
            {loading ? (
              <p className="text-xs text-gray-500">Loading transfers...</p>
            ) : chain.length === 0 ? (
              <p className="text-xs text-gray-500">
                No transfers recorded yet; item remains with collecting officer.
              </p>
            ) : (
              <div className="space-y-3">
                {chain.map((tr, idx) => (
                  <div
                    key={tr.id}
                    className="rounded-xl border border-gray-200 p-3.5 space-y-1.5 bg-white text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-navy-700">
                        #{idx + 1}: {tr.fromUser?.name} → {tr.toUser?.name}
                      </span>
                      <span className="text-gray-400">
                        {new Date(tr.transferredAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-gray-700">{tr.reason}</p>
                    {(tr.fromLocation || tr.toLocation) && (
                      <p className="text-gray-500">
                        Location: {tr.fromLocation || "—"} → {tr.toLocation || "—"}
                      </p>
                    )}
                    {tr.conditionNotes && (
                      <p className="text-gray-500">Condition: {tr.conditionNotes}</p>
                    )}
                    <div className="text-[10px] font-mono text-gray-400 bg-gray-50 p-2 rounded break-all">
                      <p>Entry: {tr.entryHash}</p>
                      <p>Prev: {tr.prevHash}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
