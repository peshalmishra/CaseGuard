import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "../api/client";
import { formatRoleLabel, useAuth } from "../context/AuthContext";
import {
  EVIDENCE_STATUS_META,
  EVIDENCE_TYPE_META,
  downloadEvidenceFile,
  formatEvidenceBytes,
} from "../utils/evidenceConstants";

export default function EvidenceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, can } = useAuth();

  const [evidence, setEvidence] = useState(null);
  const [custody, setCustody] = useState(null);
  const [verifyReport, setVerifyReport] = useState(null);
  const [custodians, setCustodians] = useState([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  // Edit metadata state
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "",
    description: "",
    status: "COLLECTED",
    storageLocation: "",
    notes: "",
  });

  // Transfer initiation state
  const [toUserId, setToUserId] = useState("");
  const [toLocation, setToLocation] = useState("");
  const [newStatus, setNewStatus] = useState("SECURED");
  const [reason, setReason] = useState("");
  const [conditionNotes, setConditionNotes] = useState("");
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [processingTransfer, setProcessingTransfer] = useState(false);

  const loadEvidenceDetail = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [evRes, custodyRes, verifyRes] = await Promise.all([
        api.get(`/evidence/${id}`),
        api.get(`/evidence/${id}/custody`),
        api.get(`/evidence/${id}/custody/verify`),
      ]);
      const ev = evRes.data?.data?.evidence;
      setEvidence(ev);
      setCustody(custodyRes.data?.data);
      setVerifyReport(verifyRes.data?.data);
      if (ev) {
        setEditForm({
          title: ev.title || "",
          description: ev.description || "",
          status: ev.status || "COLLECTED",
          storageLocation: ev.storageLocation || "",
          notes: ev.notes || "",
        });
      }
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load evidence details.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadEvidenceDetail();
  }, [loadEvidenceDetail]);

  useEffect(() => {
    if (!can("evidence:transfer")) return;
    api
      .get("/evidence/custodians")
      .then((res) => {
        const users = res.data?.data?.users || [];
        setCustodians(users);
      })
      .catch(() => {});
  }, [can]);

  useEffect(() => {
    if (!evidence || custodians.length === 0) return;
    const eligible = custodians.filter(
      (u) => u.id !== (evidence.currentCustodianId || evidence.collectedById)
    );
    if (eligible.length > 0 && (!toUserId || toUserId === evidence.currentCustodianId)) {
      setToUserId(eligible[0].id);
    }
  }, [evidence, custodians, toUserId]);

  const handleFullVerify = async () => {
    setVerifying(true);
    setError("");
    setActionMsg("");
    try {
      const [custodyVerifyRes, fullVerifyRes] = await Promise.all([
        api.get(`/evidence/${id}/custody/verify`),
        can("evidence:verify") ? api.post(`/evidence/${id}/verify`, {}) : Promise.resolve(null),
      ]);
      const cv = custodyVerifyRes.data?.data;
      const fv = fullVerifyRes?.data?.data;
      setVerifyReport({
        ...cv,
        ...(fv ? { fileIntegrityValid: fv.fileIntegrityValid, fullStatus: fv.status } : {}),
      });
      setActionMsg(
        cv?.valid && (!fv || fv.verified)
          ? "Custody chain and cryptographic integrity verified."
          : "Verification detected a custody gap, chain break, or hash mismatch."
      );
    } catch (err) {
      setError(err.response?.data?.error || "Verification failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setError("");
    setActionMsg("");
    try {
      await api.put(`/evidence/${id}`, {
        title: editForm.title.trim(),
        description: editForm.description.trim(),
        status: editForm.status,
        storageLocation: editForm.storageLocation.trim() || null,
        notes: editForm.notes.trim() || null,
      });
      setEditing(false);
      setActionMsg("Evidence metadata updated.");
      await loadEvidenceDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to update evidence.");
    }
  };

  const handleDispose = async () => {
    setError("");
    setActionMsg("");
    try {
      await api.delete(`/evidence/${id}`);
      setActionMsg("Evidence marked as DISPOSED.");
      await loadEvidenceDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to dispose evidence.");
    }
  };

  const handleInitiateTransfer = async (e) => {
    e.preventDefault();
    setError("");
    setActionMsg("");
    setSubmittingTransfer(true);
    try {
      await api.post(`/evidence/${id}/transfer`, {
        toUserId,
        toLocation: toLocation.trim() || null,
        newStatus,
        reason: reason.trim(),
        conditionNotes: conditionNotes.trim() || null,
      });
      setReason("");
      setConditionNotes("");
      setToLocation("");
      setActionMsg("Custody transfer initiated and signed. Awaiting receiver acceptance.");
      await loadEvidenceDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to initiate custody transfer.");
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleAcceptTransfer = async (transferId) => {
    setError("");
    setActionMsg("");
    setProcessingTransfer(true);
    try {
      await api.post(`/evidence/${id}/transfers/${transferId}/accept`, {});
      setActionMsg("Custody transfer accepted and co-signed with ECDSA P-256.");
      await loadEvidenceDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to accept custody transfer.");
    } finally {
      setProcessingTransfer(false);
    }
  };

  const handleRejectTransfer = async (transferId) => {
    setError("");
    setActionMsg("");
    setProcessingTransfer(true);
    try {
      await api.post(`/evidence/${id}/transfers/${transferId}/reject`, {});
      setActionMsg("Pending custody transfer rejected.");
      await loadEvidenceDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to reject custody transfer.");
    } finally {
      setProcessingTransfer(false);
    }
  };

  if (loading) {
    return <div className="p-12 text-center text-sm text-gray-500">Loading evidence detail...</div>;
  }

  if (!evidence) {
    return (
      <div className="max-w-3xl mx-auto card text-center space-y-3">
        <p className="text-sm font-semibold text-red-600">{error || "Evidence not found."}</p>
        <Link to="/evidence" className="btn-secondary inline-flex">
          ← Back to Evidence
        </Link>
      </div>
    );
  }

  const typeMeta = EVIDENCE_TYPE_META[evidence.type] || EVIDENCE_TYPE_META.PHYSICAL;
  const statusMeta = EVIDENCE_STATUS_META[evidence.status] || {
    label: evidence.status,
    badge: "bg-gray-100 text-gray-700",
  };
  const timeline = custody?.timeline || custody?.chain || evidence.transfers || [];
  const pendingTransfer = custody?.pendingTransfer || evidence.pendingTransfer || null;
  const currentCustodianId = evidence.currentCustodianId || evidence.collectedById;
  const canInitiateTransfer =
    can("evidence:transfer") &&
    evidence.status !== "DISPOSED" &&
    !pendingTransfer &&
    (user?.role === "ADMIN" || user?.id === currentCustodianId);

  const isDesignatedReceiver = Boolean(pendingTransfer && user?.id === pendingTransfer.toUserId);
  const canRejectPending = Boolean(
    pendingTransfer &&
      (isDesignatedReceiver ||
        user?.role === "ADMIN" ||
        user?.id === pendingTransfer.fromUserId ||
        user?.id === pendingTransfer.initiatedById)
  );
  const custodyValid = verifyReport ? Boolean(verifyReport.valid) : Boolean(custody?.chainValid);
  const eligibleRecipients = custodians.filter((u) => u.id !== currentCustodianId);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 text-xs font-medium text-navy-600">
            <button type="button" onClick={() => navigate("/evidence")} className="hover:underline">
              ← Back to Evidence
            </button>
            {evidence.case && (
              <>
                <span className="text-gray-300">/</span>
                <Link to={`/cases/${evidence.case.id}`} className="hover:underline font-mono">
                  Case {evidence.case.caseNumber}
                </Link>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5 flex-wrap mt-2">
            <span className="text-xs font-mono px-2.5 py-1 rounded bg-navy-500 text-white font-semibold">
              {evidence.evidenceNumber}
            </span>
            <h2 className="text-2xl font-bold text-gray-900">{evidence.title}</h2>
            <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
            <span className={`badge ${statusMeta.badge}`}>{statusMeta.label}</span>
            <span
              data-testid="custody-verification-badge"
              className={`badge font-bold ${
                custodyValid
                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                  : "bg-red-100 text-red-800 border border-red-300"
              }`}
            >
              {custodyValid ? "Custody Verified" : "Chain Gap / Break Detected"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleFullVerify}
            disabled={verifying}
            className="btn-primary text-xs"
          >
            {verifying ? "Verifying..." : "Verify Custody & Integrity"}
          </button>
          {evidence.hasFile && (
            <button
              type="button"
              onClick={() =>
                downloadEvidenceFile(evidence.id, evidence.evidenceNumber).catch((err) =>
                  setError(err.response?.data?.error || "Download failed.")
                )
              }
              className="btn-secondary text-xs"
            >
              Download Encrypted File
            </button>
          )}
          {can("evidence:modify") && evidence.status !== "DISPOSED" && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="btn-secondary text-xs"
            >
              {editing ? "Cancel Edit" : "Edit Metadata"}
            </button>
          )}
          {can("evidence:delete") && evidence.status !== "DISPOSED" && (
            <button
              type="button"
              onClick={handleDispose}
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
            >
              Mark Disposed
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {actionMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {actionMsg}
        </div>
      )}

      {/* Verification Status Summary */}
      {verifyReport && (
        <div
          className={`rounded-xl p-4 border space-y-2 ${
            custodyValid
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-sm font-bold">
              {custodyValid
                ? "CHAIN OF CUSTODY INTACT — CONTINUOUS & VERIFIED"
                : "CUSTODY INTEGRITY FAILURE DETECTED"}
            </span>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span>Hash Chain: {verifyReport.chainValid ? "INTACT" : "BROKEN"}</span>
              <span>Continuity: {verifyReport.continuityValid ? "NO GAPS" : "GAP DETECTED"}</span>
              <span>Signatures: {verifyReport.signaturesValid ? "VALID" : "INVALID"}</span>
            </div>
          </div>
          <p className="text-xs">{verifyReport.details}</p>
          {verifyReport.anomalies?.length > 0 && (
            <ul className="list-disc list-inside text-xs space-y-1 pt-1">
              {verifyReport.anomalies.map((a, idx) => (
                <li key={`${a.type}-${idx}`}>
                  <span className="font-mono font-semibold">{a.type}</span>: {a.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Metadata + Pending Transfer + Initiate Transfer */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Metadata & Edit */}
        <div className="lg:col-span-2 space-y-6">
          <div className="card space-y-4">
            {editing ? (
              <form onSubmit={handleSaveEdit} className="space-y-3">
                <h3 className="font-semibold text-gray-900">Edit Evidence Metadata</h3>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={editForm.title}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">Status</label>
                    <select
                      value={editForm.status}
                      onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                      className="w-full rounded-lg border-gray-300 text-sm"
                    >
                      {Object.entries(EVIDENCE_STATUS_META).map(([k, meta]) => (
                        <option key={k} value={k}>
                          {meta.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Storage Location
                    </label>
                    <input
                      type="text"
                      value={editForm.storageLocation}
                      onChange={(e) =>
                        setEditForm({ ...editForm, storageLocation: e.target.value })
                      }
                      className="w-full rounded-lg border-gray-300 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={editForm.description}
                    onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={editForm.notes}
                    onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="btn-secondary text-xs"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary text-xs">
                    Save Changes
                  </button>
                </div>
              </form>
            ) : (
              <>
                <h3 className="font-semibold text-gray-900">Item Record & Integrity Metadata</h3>
                <p className="text-sm text-gray-700 leading-relaxed">{evidence.description}</p>
                {evidence.notes && (
                  <p className="text-xs text-gray-600 bg-gray-50 p-3 rounded-lg border border-gray-100">
                    <strong>Notes:</strong> {evidence.notes}
                  </p>
                )}

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-gray-100">
                  <div>
                    <dt className="text-gray-500">Collected By</dt>
                    <dd className="font-semibold text-gray-900">
                      {evidence.collectedBy?.name} ({formatRoleLabel(evidence.collectedBy?.role)})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Collection Time</dt>
                    <dd className="font-medium text-gray-900">
                      {new Date(evidence.collectionDate).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Collection Location</dt>
                    <dd className="font-medium text-gray-900">
                      {evidence.collectionLocation || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Current Custodian</dt>
                    <dd className="font-semibold text-navy-700">
                      {evidence.currentCustodian?.name || "Unassigned"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Current Storage Location</dt>
                    <dd className="font-medium text-gray-900">
                      {evidence.storageLocation || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Encrypted Attachment</dt>
                    <dd className="font-medium text-gray-900">
                      {evidence.hasFile
                        ? `${evidence.mimeType || "file"} · ${formatEvidenceBytes(evidence.size)}`
                        : "Physical / Metadata only"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-gray-500">SHA-256 Digest</dt>
                    <dd className="font-mono text-[11px] text-gray-700 break-all bg-gray-50 p-2 rounded mt-1">
                      {evidence.sha256Hash || "—"}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </div>

          {/* Append-Only Custody Timeline */}
          <div className="card space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">Append-Only Chain of Custody Timeline</h3>
              <span className="text-xs font-mono text-gray-500">
                {timeline.length} {timeline.length === 1 ? "transfer" : "transfers"}
              </span>
            </div>

            <div className="space-y-4">
              {/* Genesis collection event */}
              <div className="border-l-2 border-navy-500 pl-4 pb-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-navy-700">
                    Genesis · Collected at Scene
                  </span>
                  <span className="text-xs text-gray-400">
                    {new Date(evidence.collectionDate).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-gray-700 mt-0.5">
                  Collected by <strong>{evidence.collectedBy?.name}</strong>
                  {evidence.collectionLocation ? ` at ${evidence.collectionLocation}` : ""}.
                </p>
              </div>

              {timeline.map((tr, idx) => {
                const trAnomaly = verifyReport?.anomalies?.find((a) => a.transferId === tr.id);
                const statusBadge =
                  tr.status === "ACCEPTED"
                    ? "bg-emerald-100 text-emerald-800"
                    : tr.status === "PENDING"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-gray-200 text-gray-600";

                return (
                  <div
                    key={tr.id}
                    className={`rounded-xl border p-4 space-y-2 text-xs ${
                      trAnomaly
                        ? "border-red-300 bg-red-50/40"
                        : tr.status === "PENDING"
                        ? "border-amber-300 bg-amber-50/40"
                        : "border-gray-200 bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-navy-50 text-navy-700 font-mono font-semibold">
                          #{idx + 1}
                        </span>
                        <span className={`badge ${statusBadge}`}>{tr.status}</span>
                        <span className="font-semibold text-gray-900">
                          {tr.fromUser?.name} → {tr.toUser?.name}
                        </span>
                      </div>
                      <span className="text-gray-400">
                        {new Date(tr.transferredAt).toLocaleString()}
                      </span>
                    </div>

                    <p className="text-gray-700">
                      <strong>Reason:</strong> {tr.reason}
                    </p>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-gray-500">
                      <span>
                        <strong>Where:</strong> {tr.fromLocation || "—"} → {tr.toLocation || "—"}
                      </span>
                      {tr.newStatus && (
                        <span>
                          <strong>Status Set:</strong> {tr.newStatus}
                        </span>
                      )}
                      {tr.acceptedAt && (
                        <span>
                          <strong>Accepted:</strong> {new Date(tr.acceptedAt).toLocaleString()}
                        </span>
                      )}
                    </div>

                    {tr.conditionNotes && (
                      <p className="text-gray-600">
                        <strong>Condition / Seal:</strong> {tr.conditionNotes}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <span
                        className={`badge text-[10px] ${
                          tr.signature
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        {tr.signature ? "Initiator ECDSA Signed" : "Unsigned (Legacy)"}
                      </span>
                      <span
                        className={`badge text-[10px] ${
                          tr.receiverSignature
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : tr.status === "PENDING"
                            ? "bg-amber-50 text-amber-700 border border-amber-200"
                            : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        {tr.receiverSignature
                          ? "Receiver ECDSA Co-signed"
                          : tr.status === "PENDING"
                          ? "Awaiting Receiver Signature"
                          : "No Receiver Sig"}
                      </span>
                    </div>

                    <div className="text-[10px] font-mono text-gray-400 bg-gray-50 p-2 rounded break-all space-y-0.5">
                      <p>Hash: {tr.entryHash}</p>
                      <p>Prev: {tr.prevHash}</p>
                    </div>

                    {trAnomaly && (
                      <p className="text-xs font-semibold text-red-700">
                        Anomaly ({trAnomaly.type}): {trAnomaly.reason}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Pending Acceptance + Transfer Initiation Form */}
        <div className="space-y-6">
          {pendingTransfer && (
            <div className="card border-amber-300 bg-amber-50/60 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-amber-900">Pending Custody Handoff</h3>
                <span className="badge bg-amber-200 text-amber-900">PENDING</span>
              </div>
              <p className="text-xs text-amber-900">
                <strong>{pendingTransfer.fromUser?.name}</strong> initiated transfer to{" "}
                <strong>{pendingTransfer.toUser?.name}</strong>.
              </p>
              <p className="text-xs text-gray-700">
                <strong>Reason:</strong> {pendingTransfer.reason}
              </p>
              {pendingTransfer.toLocation && (
                <p className="text-xs text-gray-700">
                  <strong>Destination:</strong> {pendingTransfer.toLocation}
                </p>
              )}

              <div className="flex flex-col gap-2 pt-1">
                {isDesignatedReceiver ? (
                  <button
                    type="button"
                    data-testid="accept-transfer-btn"
                    onClick={() => handleAcceptTransfer(pendingTransfer.id)}
                    disabled={processingTransfer}
                    className="btn-primary text-xs w-full justify-center"
                  >
                    {processingTransfer ? "Signing..." : "Accept & Sign Custody"}
                  </button>
                ) : (
                  <p className="text-[11px] font-medium text-amber-800">
                    Waiting for {pendingTransfer.toUser?.name} to accept and sign receipt.
                  </p>
                )}

                {canRejectPending && (
                  <button
                    type="button"
                    onClick={() => handleRejectTransfer(pendingTransfer.id)}
                    disabled={processingTransfer}
                    className="btn-secondary text-xs w-full justify-center text-red-700 border-red-200"
                  >
                    Reject / Cancel Transfer
                  </button>
                )}
              </div>
            </div>
          )}

          {canInitiateTransfer ? (
            <form onSubmit={handleInitiateTransfer} className="card space-y-3">
              <h3 className="text-sm font-bold text-gray-900">Initiate Custody Transfer</h3>
              <p className="text-xs text-gray-500">
                Signed with your ECDSA P-256 key. Custody moves only after the receiver accepts.
              </p>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Transfer To (Receiver) *
                </label>
                <select
                  required
                  value={toUserId}
                  onChange={(e) => setToUserId(e.target.value)}
                  className="w-full rounded-lg border-gray-300 text-xs"
                >
                  {eligibleRecipients.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({formatRoleLabel(u.role)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Destination Location
                </label>
                <input
                  type="text"
                  value={toLocation}
                  onChange={(e) => setToLocation(e.target.value)}
                  placeholder="Vault B-14, Forensics Bench #2, Courtroom 4..."
                  className="w-full rounded-lg border-gray-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Status on Acceptance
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

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Transfer Reason *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Ballistics striation analysis"
                  className="w-full rounded-lg border-gray-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Condition / Tamper Seal Notes
                </label>
                <input
                  type="text"
                  value={conditionNotes}
                  onChange={(e) => setConditionNotes(e.target.value)}
                  placeholder="Optional tamper-evident seal # & condition"
                  className="w-full rounded-lg border-gray-300 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={submittingTransfer || !toUserId}
                className="btn-primary text-xs w-full justify-center"
              >
                {submittingTransfer ? "Signing & Initiating..." : "Initiate & Sign Transfer"}
              </button>
            </form>
          ) : (
            <div className="card space-y-2 text-xs text-gray-600">
              <h3 className="text-sm font-bold text-gray-900">Transfer Controls</h3>
              {evidence.status === "DISPOSED" ? (
                <p>Disposed evidence cannot be transferred.</p>
              ) : pendingTransfer ? (
                <p>A custody transfer is currently pending receiver acceptance.</p>
              ) : (
                <p>
                  Only the current custodian (<strong>{evidence.currentCustodian?.name}</strong>) or
                  an Administrator can initiate a transfer.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
