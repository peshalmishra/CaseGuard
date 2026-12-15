import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../api/client";
import DocumentUploadModal from "../components/DocumentUploadModal";
import DocumentVersionDrawer from "../components/DocumentVersionDrawer";
import EvidenceTransferDrawer from "../components/EvidenceTransferDrawer";
import { formatRoleLabel, useAuth } from "../context/AuthContext";
import {
  CASE_PRIORITY_META,
  CASE_STATUS_META,
  LIFECYCLE_STAGES,
} from "../utils/caseConstants";
import {
  DOCUMENT_TYPE_META,
  downloadDocumentFile,
  formatBytes,
} from "../utils/documentConstants";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "documents", label: "Documents" },
  { id: "evidence", label: "Evidence" },
  { id: "integrity", label: "Integrity" },
  { id: "timeline", label: "Timeline" },
  { id: "participants", label: "Participants" },
];

const ROLE_ON_CASE_OPTIONS = [
  "LEAD_INVESTIGATOR",
  "CO_INVESTIGATOR",
  "FIRST_RESPONDER",
  "EVIDENCE_CUSTODIAN",
  "FORENSIC_LEAD",
  "ASSIGNED_PROSECUTOR",
  "COURT_LIAISON",
];

export default function CaseDetail() {
  const { id } = useParams();
  const { can, hasRole } = useAuth();

  const [caseData, setCaseData] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [assignableUsers, setAssignableUsers] = useState([]);
  const [activeTab, setActiveTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  // Edit metadata
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "",
    crimeType: "",
    priority: "MEDIUM",
    location: "",
    description: "",
  });

  // Status transition
  const [nextStatus, setNextStatus] = useState("");
  const [transitionReason, setTransitionReason] = useState("");

  // Participant assignment
  const [assignUserId, setAssignUserId] = useState("");
  const [roleOnCase, setRoleOnCase] = useState("CO_INVESTIGATOR");

  // Document modals & verification
  const [docUploadOpen, setDocUploadOpen] = useState(false);
  const [drawerDoc, setDrawerDoc] = useState(null);
  const [docVerifyResults, setDocVerifyResults] = useState({});
  const [drawerEvidence, setDrawerEvidence] = useState(null);

  // Joint Case Integrity report
  const [integrityReport, setIntegrityReport] = useState(null);
  const [integrityLoading, setIntegrityLoading] = useState(false);

  const loadCaseIntegrity = useCallback(async () => {
    setIntegrityLoading(true);
    try {
      const res = await api.get(`/verify/case/${id}`);
      setIntegrityReport(res.data?.data || null);
    } catch {
      // Keep non-fatal if verification endpoint fails
    } finally {
      setIntegrityLoading(false);
    }
  }, [id]);

  const loadCaseDetail = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [caseRes, timelineRes] = await Promise.all([
        api.get(`/cases/${id}`),
        api.get(`/cases/${id}/timeline`),
      ]);
      const c = caseRes.data?.data?.case;
      setCaseData(c);
      setTimeline(timelineRes.data?.data?.timeline || []);
      if (c) {
        setEditForm({
          title: c.title || "",
          crimeType: c.crimeType || "",
          priority: c.priority || "MEDIUM",
          location: c.location || "",
          description: c.description || "",
        });
        setNextStatus(c.allowedTransitions?.[0] || "");
      }
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load case details.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadCaseDetail();
    loadCaseIntegrity();
  }, [loadCaseDetail, loadCaseIntegrity]);

  useEffect(() => {
    if (!can("case:assign")) return;
    api
      .get("/cases/assignable-users")
      .then((res) => {
        const users = res.data?.data?.users || [];
        setAssignableUsers(users);
        if (users.length > 0) setAssignUserId(users[0].id);
      })
      .catch(() => {});
  }, [can]);

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setError("");
    setActionMsg("");
    try {
      await api.put(`/cases/${id}`, editForm);
      setEditing(false);
      setActionMsg("Case metadata updated.");
      await loadCaseDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to update case.");
    }
  };

  const handleStatusTransition = async (e) => {
    e.preventDefault();
    if (!nextStatus) return;
    setError("");
    setActionMsg("");
    try {
      await api.patch(`/cases/${id}/status`, {
        status: nextStatus,
        reason: transitionReason.trim() || undefined,
      });
      setTransitionReason("");
      setActionMsg(`Case transitioned to ${CASE_STATUS_META[nextStatus]?.label || nextStatus}.`);
      await loadCaseDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Status transition failed.");
    }
  };

  const handleArchiveCase = async () => {
    setError("");
    setActionMsg("");
    try {
      await api.delete(`/cases/${id}`);
      setActionMsg("Case archived.");
      await loadCaseDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to archive case.");
    }
  };

  const handleAssign = async (e) => {
    e.preventDefault();
    if (!assignUserId) return;
    setError("");
    setActionMsg("");
    try {
      await api.post(`/cases/${id}/assignments`, {
        userId: assignUserId,
        roleOnCase,
      });
      setActionMsg("Participant assigned to case.");
      await loadCaseDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to assign participant.");
    }
  };

  const handleUnassign = async (userId) => {
    setError("");
    setActionMsg("");
    try {
      await api.delete(`/cases/${id}/assignments/${userId}`);
      setActionMsg("Participant removed from case.");
      await loadCaseDetail();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to remove participant.");
    }
  };

  if (loading) {
    return <div className="p-12 text-center text-sm text-gray-500">Loading case details...</div>;
  }

  if (!caseData) {
    return (
      <div className="max-w-3xl mx-auto card text-center space-y-3">
        <p className="text-sm font-semibold text-red-600">{error || "Case not found."}</p>
        <Link to="/cases" className="btn-secondary inline-flex">
          ← Back to Cases
        </Link>
      </div>
    );
  }

  const statusMeta = CASE_STATUS_META[caseData.status] || {
    label: caseData.status,
    badge: "bg-gray-100 text-gray-700",
  };
  const priorityMeta = CASE_PRIORITY_META[caseData.priority] || {
    label: caseData.priority,
    badge: "bg-gray-100 text-gray-700",
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div>
          <Link to="/cases" className="text-xs font-medium text-navy-600 hover:underline">
            ← Back to Cases
          </Link>
          <div className="flex items-center gap-3 flex-wrap mt-2">
            <span className="text-xs font-mono px-2.5 py-1 rounded bg-navy-500 text-white">
              {caseData.caseNumber}
            </span>
            <h2 className="text-2xl font-bold text-gray-900">{caseData.title}</h2>
            <span className={`badge ${statusMeta.badge}`}>{statusMeta.label}</span>
            <span className={`badge ${priorityMeta.badge}`}>{priorityMeta.label}</span>
            {integrityReport && (
              <button
                type="button"
                data-testid="case-integrity-score-badge"
                onClick={() => setActiveTab("integrity")}
                className={`badge font-bold cursor-pointer ${
                  integrityReport.verified && integrityReport.score === 100
                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                    : integrityReport.score >= 70
                    ? "bg-amber-100 text-amber-800 border border-amber-300"
                    : "bg-red-100 text-red-800 border border-red-300"
                }`}
                title="View joint cryptographic integrity checks"
              >
                Integrity: {integrityReport.score}%
              </button>
            )}
          </div>
          <p className="text-sm text-gray-500 mt-1">
            {caseData.crimeType}
            {caseData.location ? ` · ${caseData.location}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {can("case:modify") && caseData.status !== "ARCHIVED" && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="btn-secondary text-xs"
            >
              {editing ? "Cancel Edit" : "Edit Details"}
            </button>
          )}
          {hasRole("ADMIN", "INVESTIGATING_OFFICER") && caseData.status !== "ARCHIVED" && (
            <button
              type="button"
              onClick={handleArchiveCase}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
            >
              Archive Case
            </button>
          )}
        </div>
      </div>

      {/* Feedback */}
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

      {/* Lifecycle Stepper */}
      <div className="card py-4">
        <div className="flex flex-wrap items-center gap-2">
          {LIFECYCLE_STAGES.map((stage, idx) => {
            const active = caseData.status === stage;
            const passed =
              LIFECYCLE_STAGES.indexOf(caseData.status) > idx ||
              caseData.status === "ARCHIVED";
            return (
              <div key={stage} className="flex items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    active
                      ? "bg-accent-500 text-white shadow-sm"
                      : passed
                      ? "bg-navy-500 text-white"
                      : "bg-gray-100 text-gray-500"
                  }`}
                >
                  {CASE_STATUS_META[stage]?.label || stage}
                </span>
                {idx < LIFECYCLE_STAGES.length - 1 && (
                  <span className="text-gray-300 text-xs">→</span>
                )}
              </div>
            );
          })}
        </div>

        {/* Status transition control */}
        {can("case:modify") && caseData.allowedTransitions?.length > 0 && (
          <form
            onSubmit={handleStatusTransition}
            className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-2.5"
          >
            <span className="text-xs font-semibold text-gray-600">Transition Status:</span>
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value)}
              className="rounded-lg border-gray-300 text-xs"
            >
              {caseData.allowedTransitions.map((st) => (
                <option key={st} value={st}>
                  {CASE_STATUS_META[st]?.label || st}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Transition reason (optional)"
              value={transitionReason}
              onChange={(e) => setTransitionReason(e.target.value)}
              className="rounded-lg border-gray-300 text-xs flex-1 min-w-[200px]"
            />
            <button type="submit" className="btn-primary text-xs py-1.5">
              Update Status
            </button>
          </form>
        )}
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200 flex items-center gap-1 overflow-x-auto">
        {TABS.map((tab) => {
          const count =
            tab.id === "documents"
              ? caseData.documents?.length
              : tab.id === "evidence"
              ? caseData.evidence?.length
              : tab.id === "participants"
              ? caseData.assignments?.length
              : tab.id === "timeline"
              ? timeline.length
              : null;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? "border-accent-500 text-navy-600 font-semibold"
                  : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              {tab.label}
              {count !== null && count !== undefined && (
                <span className="ml-1.5 text-xs px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-600">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 card space-y-4">
            {editing ? (
              <form onSubmit={handleSaveEdit} className="space-y-3">
                <h3 className="font-semibold text-gray-900">Edit Case Metadata</h3>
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
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">Crime Type</label>
                    <input
                      type="text"
                      required
                      value={editForm.crimeType}
                      onChange={(e) => setEditForm({ ...editForm, crimeType: e.target.value })}
                      className="w-full rounded-lg border-gray-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">Priority</label>
                    <select
                      value={editForm.priority}
                      onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                      className="w-full rounded-lg border-gray-300 text-sm"
                    >
                      {Object.entries(CASE_PRIORITY_META).map(([key, meta]) => (
                        <option key={key} value={key}>
                          {meta.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Location</label>
                  <input
                    type="text"
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Description</label>
                  <textarea
                    rows={4}
                    value={editForm.description}
                    onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditing(false)} className="btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary">
                    Save Changes
                  </button>
                </div>
              </form>
            ) : (
              <>
                <h3 className="font-semibold text-gray-900">Case Summary</h3>
                <p className="text-sm text-gray-700 leading-relaxed">
                  {caseData.description || "No description recorded."}
                </p>
                {caseData.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {caseData.tags.map((tag) => (
                      <span
                        key={tag}
                        className="text-xs px-2.5 py-0.5 rounded-full bg-navy-50 text-navy-700 border border-navy-100"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="card space-y-3 text-sm">
            <h3 className="font-semibold text-gray-900">Metadata</h3>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-gray-500">Created By</dt>
                <dd className="font-medium text-gray-900">{caseData.createdBy?.name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-500">Incident Date</dt>
                <dd className="font-medium text-gray-900">
                  {caseData.incidentDate
                    ? new Date(caseData.incidentDate).toLocaleDateString()
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-500">Opened</dt>
                <dd className="font-medium text-gray-900">
                  {new Date(caseData.createdAt).toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-500">Last Updated</dt>
                <dd className="font-medium text-gray-900">
                  {new Date(caseData.updatedAt).toLocaleString()}
                </dd>
              </div>
              {caseData.closedAt && (
                <div className="flex justify-between">
                  <dt className="text-gray-500">Closed</dt>
                  <dd className="font-medium text-gray-900">
                    {new Date(caseData.closedAt).toLocaleString()}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}

      {activeTab === "documents" && (
        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-gray-900">Case Documents</h3>
            {can("document:upload") && (
              <button
                type="button"
                onClick={() => setDocUploadOpen(true)}
                className="btn-primary text-xs py-1.5"
              >
                Upload Document
              </button>
            )}
          </div>
          {caseData.documents?.length === 0 ? (
            <p className="text-sm text-gray-500">No documents attached to this case yet.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {caseData.documents.map((doc) => {
                const latest = doc.versions?.[0];
                const typeMeta =
                  DOCUMENT_TYPE_META[doc.documentType] || DOCUMENT_TYPE_META.OTHER;
                const verResult = docVerifyResults[doc.id];
                return (
                  <div key={doc.id} className="py-3 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
                          <p className="text-sm font-semibold text-gray-900">{doc.title}</p>
                          {latest?.signaturesStatus === "VALID" && (
                            <span className="badge bg-emerald-100 text-emerald-800 font-semibold">
                              Signed · Valid
                            </span>
                          )}
                          {latest?.signaturesStatus === "INVALID" && (
                            <span className="badge bg-red-100 text-red-800 font-semibold">
                              Signature Invalid
                            </span>
                          )}
                          {verResult && (
                            <span
                              className={`badge font-bold ${
                                verResult.status === "MATCH"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-red-100 text-red-800"
                              }`}
                            >
                              {verResult.status === "MATCH" ? "VERIFIED" : "TAMPERED"}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">
                          v{doc.currentVersion} · {formatBytes(latest?.size)} · Uploaded by{" "}
                          {doc.uploadedBy?.name}
                        </p>
                        {latest?.sha256 && (
                          <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                            SHA-256: {latest.sha256.slice(0, 24)}...
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            downloadDocumentFile(doc.id, doc.currentVersion, doc.title).catch((err) =>
                              setError(err.response?.data?.error || "Download failed.")
                            )
                          }
                          className="btn-secondary text-xs py-1 px-2.5"
                        >
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setDrawerDoc(doc)}
                          className="btn-secondary text-xs py-1 px-2.5"
                        >
                          Versions
                        </button>
                        {can("document:verify") && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await api.post(`/documents/${doc.id}/verify`, {});
                                setDocVerifyResults((prev) => ({
                                  ...prev,
                                  [doc.id]: res.data?.data,
                                }));
                              } catch (err) {
                                setError(err.response?.data?.error || "Verification failed.");
                              }
                            }}
                            className="btn-primary text-xs py-1 px-2.5"
                          >
                            Verify Integrity
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <DocumentUploadModal
            isOpen={docUploadOpen}
            fixedCaseId={id}
            onClose={() => setDocUploadOpen(false)}
            onUploaded={() => loadCaseDetail()}
          />

          <DocumentVersionDrawer
            documentItem={drawerDoc}
            initialVerification={drawerDoc ? docVerifyResults[drawerDoc.id] || null : null}
            onClose={() => setDrawerDoc(null)}
            onUpdated={(docId, result) => {
              if (result) {
                setDocVerifyResults((prev) => ({ ...prev, [docId]: result }));
              }
              loadCaseDetail();
            }}
          />
        </div>
      )}

      {activeTab === "evidence" && (
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-gray-900">Registered Evidence</h3>
            <Link to="/evidence" className="text-xs font-semibold text-navy-600 hover:underline">
              Open Evidence Vault →
            </Link>
          </div>
          {caseData.evidence?.length === 0 ? (
            <p className="text-sm text-gray-500">No evidence registered for this case yet.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {caseData.evidence.map((ev) => (
                <div key={ev.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-semibold text-navy-600">
                        {ev.evidenceNumber}
                      </span>
                      <p className="text-sm font-semibold text-gray-900">{ev.title}</p>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {ev.type} · Location: {ev.storageLocation || "Unassigned"} · Custodian:{" "}
                      {ev.currentCustodian?.name || ev.collectedBy?.name}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="badge bg-purple-100 text-purple-800">{ev.status}</span>
                    <Link
                      to={`/evidence/${ev.id}`}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      Detail
                    </Link>
                    <button
                      type="button"
                      onClick={() => setDrawerEvidence(ev)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      Custody ({ev._count?.transfers ?? 0})
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <EvidenceTransferDrawer
            evidenceItem={drawerEvidence}
            onClose={() => setDrawerEvidence(null)}
            onUpdated={() => loadCaseDetail()}
          />
        </div>
      )}

      {activeTab === "timeline" && (
        <div className="card space-y-4">
          <h3 className="font-semibold text-gray-900">Derived Activity Timeline</h3>
          {timeline.length === 0 ? (
            <p className="text-sm text-gray-500">No recorded events for this case yet.</p>
          ) : (
            <div className="space-y-4">
              {timeline.map((event) => (
                <div key={event.id} className="flex gap-3 border-l-2 border-navy-200 pl-4 pb-2">
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-gray-900">{event.title}</p>
                      <span className="text-xs text-gray-400">
                        {new Date(event.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 mt-0.5">{event.description}</p>
                    {event.actor && (
                      <p className="text-[11px] text-gray-400 mt-1">
                        Actor: {event.actor.name} ({formatRoleLabel(event.actor.role)})
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "participants" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 card space-y-3">
            <h3 className="font-semibold text-gray-900">Assigned Participants</h3>
            {caseData.assignments?.length === 0 ? (
              <p className="text-sm text-gray-500">No active assignments.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {caseData.assignments.map((a) => (
                  <div key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{a.user?.name}</p>
                      <p className="text-xs text-gray-500">
                        {a.user?.email} · {formatRoleLabel(a.user?.role)}
                        {a.user?.badgeNumber ? ` · Badge ${a.user.badgeNumber}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="badge bg-navy-100 text-navy-800">{a.roleOnCase}</span>
                      {can("case:assign") && (
                        <button
                          type="button"
                          onClick={() => handleUnassign(a.userId)}
                          className="text-xs text-red-600 hover:text-red-800 font-medium"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {can("case:assign") && (
            <div className="card space-y-3 h-fit">
              <h3 className="font-semibold text-gray-900">Assign Participant</h3>
              <form onSubmit={handleAssign} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">User</label>
                  <select
                    value={assignUserId}
                    onChange={(e) => setAssignUserId(e.target.value)}
                    className="w-full rounded-lg border-gray-300 text-xs"
                  >
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({formatRoleLabel(u.role)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Role on Case</label>
                  <select
                    value={roleOnCase}
                    onChange={(e) => setRoleOnCase(e.target.value)}
                    className="w-full rounded-lg border-gray-300 text-xs"
                  >
                    {ROLE_ON_CASE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn-primary w-full justify-center text-xs">
                  Assign to Case
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {activeTab === "integrity" && (
        <div data-testid="case-integrity-panel" className="space-y-6">
          <div className="card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-base font-bold text-gray-900">
                  Joint Cryptographic Integrity Report
                </h3>
                {integrityReport && (
                  <span
                    className={`badge font-bold ${
                      integrityReport.verified
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : "bg-red-100 text-red-800 border border-red-300"
                    }`}
                  >
                    {integrityReport.verified
                      ? `VERIFIED · ${integrityReport.score}%`
                      : `FAILED · ${integrityReport.score}%`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {can("ledger:verify") && (
                  <Link to="/ledger" className="btn-secondary text-xs py-1.5 px-3">
                    Ledger Explorer →
                  </Link>
                )}
                <button
                  type="button"
                  onClick={loadCaseIntegrity}
                  disabled={integrityLoading}
                  className="btn-primary text-xs py-1.5 px-3"
                >
                  {integrityLoading ? "Verifying..." : "Re-verify Case Integrity"}
                </button>
              </div>
            </div>

            {!integrityReport ? (
              <p className="text-xs text-gray-500">
                {integrityLoading ? "Running joint integrity checks..." : "Click Re-verify Case Integrity to inspect."}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {integrityReport.checks?.map((chk) => (
                  <div
                    key={chk.key}
                    className={`rounded-xl border p-3.5 space-y-1 text-xs ${
                      chk.passed
                        ? "bg-emerald-50/60 border-emerald-200"
                        : "bg-red-50 border-red-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-gray-900">{chk.label}</span>
                      <span
                        className={`badge font-bold ${
                          chk.passed
                            ? "bg-emerald-600 text-white"
                            : "bg-red-600 text-white"
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                    <p className="text-gray-600">{chk.details}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {integrityReport?.documents?.length > 0 && (
            <div className="card space-y-3">
              <h4 className="text-sm font-bold text-gray-900">Document Integrity Breakdown</h4>
              <div className="space-y-2.5">
                {integrityReport.documents.map((d) => (
                  <div
                    key={d.entityId}
                    className="rounded-xl border border-gray-200 p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-semibold text-gray-900">{d.title}</span>
                      <span
                        className={`badge font-bold ${
                          d.verified
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-800"
                        }`}
                      >
                        {d.status} ({d.score}%)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {d.checks.map((c) => (
                        <span
                          key={c.key}
                          title={c.details}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            c.passed
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-red-50 text-red-700 border border-red-200"
                          }`}
                        >
                          {c.label}: {c.status}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {integrityReport?.evidence?.length > 0 && (
            <div className="card space-y-3">
              <h4 className="text-sm font-bold text-gray-900">Evidence & Custody Breakdown</h4>
              <div className="space-y-2.5">
                {integrityReport.evidence.map((e) => (
                  <div
                    key={e.entityId}
                    className="rounded-xl border border-gray-200 p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Link
                        to={`/evidence/${e.entityId}`}
                        className="font-semibold text-navy-700 hover:underline"
                      >
                        <span className="font-mono mr-1.5">{e.evidenceNumber}</span>
                        {e.title}
                      </Link>
                      <span
                        className={`badge font-bold ${
                          e.verified
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-800"
                        }`}
                      >
                        {e.status} ({e.score}%)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {e.checks.map((c) => (
                        <span
                          key={c.key}
                          title={c.details}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            c.passed
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-red-50 text-red-700 border border-red-200"
                          }`}
                        >
                          {c.label}: {c.status}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
