import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/client";
import EvidenceTransferDrawer from "../components/EvidenceTransferDrawer";
import { useAuth } from "../context/AuthContext";
import {
  EVIDENCE_STATUS_META,
  EVIDENCE_TYPE_META,
  downloadEvidenceFile,
} from "../utils/evidenceConstants";

const INITIAL_FORM = {
  caseId: "",
  title: "",
  evidenceNumber: "",
  type: "PHYSICAL",
  collectionDate: "",
  collectionLocation: "",
  storageLocation: "",
  description: "",
  notes: "",
};

export default function Evidence() {
  const { can } = useAuth();

  const [items, setItems] = useState([]);
  const [cases, setCases] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Drawer & verification
  const [drawerEvidence, setDrawerEvidence] = useState(null);
  const [verifyingId, setVerifyingId] = useState(null);
  const [verifyResults, setVerifyResults] = useState({});

  const fetchEvidence = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { limit: 50 };
      if (q.trim()) params.q = q.trim();
      if (typeFilter) params.type = typeFilter;
      if (statusFilter) params.status = statusFilter;

      const res = await api.get("/evidence", { params });
      const data = res.data?.data;
      setItems(data?.items || []);
      setTotal(data?.total || 0);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load evidence items.");
    } finally {
      setLoading(false);
    }
  }, [q, typeFilter, statusFilter]);

  useEffect(() => {
    fetchEvidence();
  }, [fetchEvidence]);

  useEffect(() => {
    if (!createOpen) return;
    api
      .get("/cases", { params: { limit: 100 } })
      .then((res) => {
        const list = res.data?.data?.items || [];
        setCases(list);
        if (list.length > 0 && !form.caseId) {
          setForm((prev) => ({ ...prev, caseId: list[0].id }));
        }
      })
      .catch(() => {});
  }, [createOpen]);

  const handleRegisterEvidence = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("caseId", form.caseId);
        fd.append("title", form.title);
        fd.append("type", form.type);
        fd.append("description", form.description);
        if (form.evidenceNumber.trim()) fd.append("evidenceNumber", form.evidenceNumber.trim());
        if (form.collectionDate) fd.append("collectionDate", new Date(form.collectionDate).toISOString());
        if (form.collectionLocation.trim()) fd.append("collectionLocation", form.collectionLocation.trim());
        if (form.storageLocation.trim()) fd.append("storageLocation", form.storageLocation.trim());
        if (form.notes.trim()) fd.append("notes", form.notes.trim());

        await api.post("/evidence", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
      } else {
        await api.post("/evidence", {
          caseId: form.caseId,
          title: form.title,
          type: form.type,
          description: form.description,
          ...(form.evidenceNumber.trim() ? { evidenceNumber: form.evidenceNumber.trim() } : {}),
          ...(form.collectionDate ? { collectionDate: new Date(form.collectionDate).toISOString() } : {}),
          ...(form.collectionLocation.trim() ? { collectionLocation: form.collectionLocation.trim() } : {}),
          ...(form.storageLocation.trim() ? { storageLocation: form.storageLocation.trim() } : {}),
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        });
      }

      setCreateOpen(false);
      setForm(INITIAL_FORM);
      setFile(null);
      await fetchEvidence();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to register evidence.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (ev) => {
    setVerifyingId(ev.id);
    setError("");
    try {
      const res = await api.post(`/evidence/${ev.id}/verify`, {});
      setVerifyResults((prev) => ({ ...prev, [ev.id]: res.data?.data }));
    } catch (err) {
      setError(err.response?.data?.error || "Failed to verify evidence integrity.");
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Evidence & Chain of Custody</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {total} {total === 1 ? "item" : "items"} tracked with SHA-256 hashing and hash-chained custody transfers.
          </p>
        </div>

        {can("evidence:upload") && (
          <button
            type="button"
            id="register-evidence-btn"
            onClick={() => {
              setError("");
              setCreateOpen(true);
            }}
            className="btn-primary"
          >
            + Register Evidence
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Search evidence #, title, location..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="rounded-lg border-gray-200 text-sm"
          />

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Evidence Types</option>
            {Object.entries(EVIDENCE_TYPE_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Statuses</option>
            {Object.entries(EVIDENCE_STATUS_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* List */}
      <div className="space-y-3">
        {loading ? (
          <div className="card p-12 text-center text-sm text-gray-500">Loading evidence...</div>
        ) : items.length === 0 ? (
          <div className="card p-12 text-center text-sm text-gray-500">
            No evidence items match your filters.
          </div>
        ) : (
          items.map((ev) => {
            const typeMeta = EVIDENCE_TYPE_META[ev.type] || EVIDENCE_TYPE_META.PHYSICAL;
            const statusMeta = EVIDENCE_STATUS_META[ev.status] || {
              label: ev.status,
              badge: "bg-gray-100 text-gray-700",
            };
            const verification = verifyResults[ev.id];

            return (
              <div key={ev.id} className="card card-hover space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link
                        to={`/evidence/${ev.id}`}
                        className="text-xs font-mono px-2 py-0.5 rounded bg-navy-500 text-white hover:bg-navy-600"
                      >
                        {ev.evidenceNumber}
                      </Link>
                      <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
                      <span className={`badge ${statusMeta.badge}`}>{statusMeta.label}</span>
                      {ev.pendingTransfer && (
                        <span className="badge bg-amber-100 text-amber-800 border border-amber-300 font-semibold">
                          Pending Acceptance
                        </span>
                      )}
                      {verification && (
                        <span
                          className={`badge font-bold ${
                            verification.status === "MATCH"
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                              : "bg-red-100 text-red-800 border border-red-300"
                          }`}
                        >
                          {verification.status === "MATCH" ? "VERIFIED" : "TAMPERED"}
                        </span>
                      )}
                      <Link
                        to={`/evidence/${ev.id}`}
                        className="text-base font-bold text-gray-900 hover:text-navy-600"
                      >
                        {ev.title}
                      </Link>
                    </div>

                    <p className="text-xs text-gray-600">{ev.description}</p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                      {ev.case && (
                        <Link
                          to={`/cases/${ev.case.id}`}
                          className="font-mono text-navy-600 hover:underline"
                        >
                          {ev.case.caseNumber}
                        </Link>
                      )}
                      <span>
                        Custodian: <strong>{ev.currentCustodian?.name || ev.collectedBy?.name}</strong>
                      </span>
                      {ev.storageLocation && <span>· {ev.storageLocation}</span>}
                      {ev.sha256Hash && (
                        <span className="font-mono text-[11px] text-gray-400">
                          SHA-256: {ev.sha256Hash.slice(0, 16)}...
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {ev.hasFile && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadEvidenceFile(ev.id, ev.evidenceNumber).catch((err) =>
                            setError(err.response?.data?.error || "Download failed.")
                          )
                        }
                        className="btn-secondary text-xs py-1.5 px-3"
                      >
                        Download File
                      </button>
                    )}
                    <Link
                      to={`/evidence/${ev.id}`}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      View Detail
                    </Link>
                    <button
                      type="button"
                      onClick={() => setDrawerEvidence(ev)}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      Custody ({ev._count?.transfers ?? 0})
                    </button>
                    {can("evidence:verify") && (
                      <button
                        type="button"
                        onClick={() => handleVerify(ev)}
                        disabled={verifyingId === ev.id}
                        className="btn-primary text-xs py-1.5 px-3"
                      >
                        {verifyingId === ev.id ? "Verifying..." : "Verify Integrity"}
                      </button>
                    )}
                  </div>
                </div>

                {verification && (
                  <div
                    className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                      verification.status === "MATCH"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : "bg-red-50 border-red-200 text-red-900"
                    }`}
                  >
                    <span className="font-semibold">
                      {verification.status === "MATCH"
                        ? "VERIFIED (MATCH)"
                        : "TAMPERED (MISMATCH)"}
                    </span>{" "}
                    — {verification.details}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Register Evidence Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl2 shadow-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-lg font-bold text-gray-900">Register New Evidence</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-gray-400">
                ✕
              </button>
            </div>
            <form onSubmit={handleRegisterEvidence} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Case *</label>
                <select
                  required
                  value={form.caseId}
                  onChange={(e) => setForm({ ...form, caseId: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                >
                  <option value="">Select case...</option>
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.caseNumber} — {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Evidence Title *"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                >
                  {Object.entries(EVIDENCE_TYPE_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Auto (e.g. E-001 per case)"
                  value={form.evidenceNumber}
                  onChange={(e) => setForm({ ...form, evidenceNumber: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm font-mono"
                />
                <input
                  type="datetime-local"
                  value={form.collectionDate}
                  onChange={(e) => setForm({ ...form, collectionDate: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                  title="Collection Date/Time"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Collection Location"
                  value={form.collectionLocation}
                  onChange={(e) => setForm({ ...form, collectionLocation: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
                <input
                  type="text"
                  placeholder="Storage Location (e.g. Vault B-14)"
                  value={form.storageLocation}
                  onChange={(e) => setForm({ ...form, storageLocation: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>
              <textarea
                rows={2}
                required
                placeholder="Description of item & condition *"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Optional Digital Evidence File (AES-256-GCM Encrypted)
                </label>
                <input
                  type="file"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-navy-50 file:text-navy-700"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting ? "Registering..." : "Register Evidence"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custody Chain Drawer */}
      <EvidenceTransferDrawer
        evidenceItem={drawerEvidence}
        onClose={() => setDrawerEvidence(null)}
        onUpdated={() => fetchEvidence()}
      />
    </div>
  );
}
