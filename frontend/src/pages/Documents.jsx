import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/client";
import DocumentUploadModal from "../components/DocumentUploadModal";
import DocumentVersionDrawer from "../components/DocumentVersionDrawer";
import { useAuth } from "../context/AuthContext";
import {
  DOCUMENT_TYPE_META,
  downloadDocumentFile,
  formatBytes,
} from "../utils/documentConstants";

export default function Documents() {
  const { user, can } = useAuth();

  const [documents, setDocuments] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [q, setQ] = useState("");
  const [documentType, setDocumentType] = useState("");

  // Modals / Drawers / Verification Map
  const [uploadOpen, setUploadOpen] = useState(false);
  const [drawerDoc, setDrawerDoc] = useState(null);
  const [verifyingId, setVerifyingId] = useState(null);
  const [signingId, setSigningId] = useState(null);
  const [verifyResults, setVerifyResults] = useState({});

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { limit: 50 };
      if (q.trim()) params.q = q.trim();
      if (documentType) params.documentType = documentType;
      const res = await api.get("/documents", { params });
      const data = res.data?.data;
      setDocuments(data?.items || []);
      setTotal(data?.total || 0);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  }, [q, documentType]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const handleVerify = async (doc) => {
    setVerifyingId(doc.id);
    setError("");
    try {
      const res = await api.post(`/documents/${doc.id}/verify`, {});
      const result = res.data?.data;
      setVerifyResults((prev) => ({ ...prev, [doc.id]: result }));
    } catch (err) {
      setError(err.response?.data?.error || "Failed to verify document integrity.");
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSign = async (doc) => {
    setSigningId(doc.id);
    setError("");
    try {
      await api.post(`/documents/${doc.id}/versions/${doc.currentVersion}/sign`, {});
      await fetchDocuments();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to digitally sign document.");
    } finally {
      setSigningId(null);
    }
  };

  const handleDownload = async (doc) => {
    setError("");
    try {
      const latest = doc.versions?.[0];
      await downloadDocumentFile(
        doc.id,
        doc.currentVersion,
        latest?.originalFilename || doc.title
      );
    } catch (err) {
      setError(err.response?.data?.error || "Document download failed.");
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Encrypted Document Vault</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {total} {total === 1 ? "document" : "documents"} stored with AES-256-GCM encryption and immutable SHA-256 version chains.
          </p>
        </div>

        {can("document:upload") && (
          <button
            type="button"
            id="upload-document-btn"
            onClick={() => setUploadOpen(true)}
            className="btn-primary"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
            </svg>
            Upload Document
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Search document title or description..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="sm:col-span-2 rounded-lg border-gray-200 text-sm"
          />
          <select
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value)}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Document Types</option>
            {Object.entries(DOCUMENT_TYPE_META).map(([key, meta]) => (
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

      {/* Document List */}
      <div className="space-y-3">
        {loading ? (
          <div className="card p-12 text-center text-sm text-gray-500">Loading documents...</div>
        ) : documents.length === 0 ? (
          <div className="card p-12 text-center space-y-2">
            <p className="text-sm font-semibold text-gray-700">No documents found</p>
            <p className="text-xs text-gray-500">
              Upload an encrypted document to a case or adjust your filters.
            </p>
          </div>
        ) : (
          documents.map((doc) => {
            const typeMeta = DOCUMENT_TYPE_META[doc.documentType] || DOCUMENT_TYPE_META.OTHER;
            const latest = doc.versions?.[0];
            const verification = verifyResults[doc.id];
            const latestSigs = latest?.signatures || [];
            const alreadySigned = Boolean(
              user && latestSigs.some((s) => s.signerId === user.id)
            );

            return (
              <div key={doc.id} className="card card-hover space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
                      <span className="px-2 py-0.5 rounded bg-navy-50 text-navy-700 text-xs font-mono font-semibold">
                        v{doc.currentVersion}
                      </span>
                      {doc.isConfidential && (
                        <span className="badge bg-red-100 text-red-700">Confidential</span>
                      )}
                      {latest?.signaturesStatus === "VALID" && (
                        <span className="badge bg-emerald-100 text-emerald-800 border border-emerald-300 font-semibold">
                          Signed · Valid ({latest.signatureCount})
                        </span>
                      )}
                      {latest?.signaturesStatus === "INVALID" && (
                        <span className="badge bg-red-100 text-red-800 border border-red-300 font-semibold">
                          Signature Invalid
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
                      <h3 className="text-base font-bold text-gray-900">{doc.title}</h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                      {doc.case && (
                        <Link
                          to={`/cases/${doc.case.id}`}
                          className="font-mono text-navy-600 hover:underline"
                        >
                          {doc.case.caseNumber}
                        </Link>
                      )}
                      <span>Uploaded by {doc.uploadedBy?.name || "Officer"}</span>
                      {latest && (
                        <>
                          <span>· {formatBytes(latest.size)}</span>
                          <span className="font-mono text-[11px] text-gray-400">
                            SHA-256: {latest.sha256.slice(0, 16)}...
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownload(doc)}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerDoc(doc)}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      Versions ({doc.currentVersion})
                    </button>
                    {can("document:sign") && (
                      <button
                        type="button"
                        onClick={() => handleSign(doc)}
                        disabled={signingId === doc.id || alreadySigned}
                        className="btn-secondary text-xs py-1.5 px-3 border-accent-300 text-navy-700 disabled:opacity-50"
                      >
                        {signingId === doc.id
                          ? "Signing..."
                          : alreadySigned
                          ? "Signed"
                          : "Sign Document"}
                      </button>
                    )}
                    {can("document:verify") && (
                      <button
                        type="button"
                        onClick={() => handleVerify(doc)}
                        disabled={verifyingId === doc.id}
                        className="btn-primary text-xs py-1.5 px-3"
                      >
                        {verifyingId === doc.id ? "Verifying..." : "Verify Integrity"}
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
                    <div className="flex items-center justify-between font-semibold">
                      <span>
                        {verification.status === "MATCH"
                          ? "VERIFIED (MATCH)"
                          : "TAMPERED (MISMATCH)"}
                      </span>
                      <span>v{verification.versionNumber}</span>
                    </div>
                    <p className="mt-0.5">{verification.details}</p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Upload Dialog */}
      <DocumentUploadModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => fetchDocuments()}
      />

      {/* Version History Drawer */}
      <DocumentVersionDrawer
        documentItem={drawerDoc}
        initialVerification={drawerDoc ? verifyResults[drawerDoc.id] || null : null}
        onClose={() => setDrawerDoc(null)}
        onUpdated={(docId, result) => {
          if (result) {
            setVerifyResults((prev) => ({ ...prev, [docId]: result }));
          }
          fetchDocuments();
        }}
      />
    </div>
  );
}
