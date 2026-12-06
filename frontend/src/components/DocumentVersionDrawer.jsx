import { useCallback, useEffect, useState } from "react";
import api from "../api/client";
import { useAuth } from "../context/AuthContext";
import {
  DOCUMENT_TYPE_META,
  downloadDocumentFile,
  formatBytes,
} from "../utils/documentConstants";

export default function DocumentVersionDrawer({
  documentItem,
  onClose,
  onUpdated,
  initialVerification = null,
}) {
  const { can } = useAuth();
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Verification state
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState(initialVerification);

  // New version form
  const [file, setFile] = useState(null);
  const [reason, setReason] = useState("");
  const [uploading, setUploading] = useState(false);

  const loadVersions = useCallback(async () => {
    if (!documentItem?.id) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.get(`/documents/${documentItem.id}/versions`);
      setVersions(res.data?.data?.versions || []);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load version history.");
    } finally {
      setLoading(false);
    }
  }, [documentItem?.id]);

  useEffect(() => {
    setVerification(initialVerification);
    if (documentItem?.id) {
      loadVersions();
    }
  }, [documentItem?.id, initialVerification, loadVersions]);

  if (!documentItem) return null;

  const typeMeta = DOCUMENT_TYPE_META[documentItem.documentType] || DOCUMENT_TYPE_META.OTHER;

  const handleVerify = async (versionNumber = null) => {
    setVerifying(true);
    setError("");
    try {
      const res = await api.post(
        `/documents/${documentItem.id}/verify`,
        versionNumber ? { versionNumber } : {}
      );
      const result = res.data?.data;
      setVerification(result);
      if (onUpdated) onUpdated(documentItem.id, result);
    } catch (err) {
      setError(err.response?.data?.error || "Integrity verification failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handleDownload = async (versionNumber, originalFilename) => {
    setError("");
    try {
      await downloadDocumentFile(
        documentItem.id,
        versionNumber,
        originalFilename || `${documentItem.title}-v${versionNumber}`
      );
    } catch (err) {
      setError(err.response?.data?.error || "Download failed (integrity or permission check).");
    }
  };

  const handleNewVersion = async (e) => {
    e.preventDefault();
    if (!file) {
      setError("Please select a file for the new version.");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("reason", reason.trim());

      await api.post(`/documents/${documentItem.id}/versions`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      setFile(null);
      setReason("");
      setVerification(null);
      await loadVersions();
      if (onUpdated) onUpdated(documentItem.id, null);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to upload new version.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col animate-slide-in">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-start justify-between gap-4 bg-navy-500 text-white">
          <div>
            <div className="flex items-center gap-2">
              <span className={`badge ${typeMeta.badge}`}>{typeMeta.label}</span>
              <span className="text-xs font-mono text-charcoal-200">
                v{documentItem.currentVersion}
              </span>
            </div>
            <h3 className="text-lg font-bold mt-1">{documentItem.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white text-lg leading-none"
            aria-label="Close version drawer"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Integrity Action & Result */}
          <div className="rounded-xl border border-gray-200 p-4 bg-gray-50/70 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-gray-800 uppercase tracking-wider">
                  Cryptographic Integrity Check
                </p>
                <p className="text-xs text-gray-500">
                  Decrypts AES-256-GCM payload on disk, re-hashes SHA-256, and checks version chain.
                </p>
              </div>
              {can("document:verify") && (
                <button
                  type="button"
                  onClick={() => handleVerify()}
                  disabled={verifying}
                  className="btn-primary text-xs whitespace-nowrap"
                >
                  {verifying ? "Verifying..." : "Verify Integrity"}
                </button>
              )}
            </div>

            {verification && (
              <div
                data-testid="integrity-result-banner"
                className={`rounded-xl p-3.5 border ${
                  verification.status === "MATCH"
                    ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                    : "bg-red-50 border-red-300 text-red-900"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold tracking-wide">
                    {verification.status === "MATCH" ? "VERIFIED — MATCH" : "TAMPERED — MISMATCH"}
                  </span>
                  <span className="text-xs font-mono">
                    Chain: {verification.chainValid ? "INTACT" : "BROKEN"}
                  </span>
                </div>
                <p className="text-xs mt-1">{verification.details}</p>
                {verification.recordedHash && (
                  <div className="mt-2 space-y-1 text-[11px] font-mono break-all">
                    <p>Recorded: {verification.recordedHash}</p>
                    <p>Computed: {verification.computedHash || "DECRYPTION_FAILED"}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Upload New Version */}
          {can("document:upload") && (
            <form
              onSubmit={handleNewVersion}
              className="rounded-xl border border-gray-200 p-4 space-y-3"
            >
              <h4 className="text-sm font-semibold text-gray-900">
                Append New Version (Immutable)
              </h4>
              <input
                type="file"
                required
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-navy-50 file:text-navy-700"
              />
              <input
                type="text"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for new version (required, e.g., Signed lab addendum)"
                className="w-full rounded-lg border-gray-300 text-xs"
              />
              <button
                type="submit"
                disabled={uploading}
                className="btn-secondary text-xs w-full justify-center"
              >
                {uploading ? "Encrypting New Version..." : "Upload New Version"}
              </button>
            </form>
          )}

          {/* Version History List */}
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-gray-900">Version History</h4>
            {loading ? (
              <p className="text-xs text-gray-500">Loading versions...</p>
            ) : versions.length === 0 ? (
              <p className="text-xs text-gray-500">No versions found.</p>
            ) : (
              <div className="space-y-3">
                {versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="rounded-xl border border-gray-200 p-3.5 space-y-2 bg-white"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-navy-500 text-white text-xs font-mono font-semibold">
                          v{ver.versionNumber}
                        </span>
                        <span className="text-xs font-medium text-gray-800">
                          {ver.originalFilename || "document"}
                        </span>
                      </div>
                      <span className="text-xs text-gray-400">
                        {formatBytes(ver.size)} · {new Date(ver.createdAt).toLocaleString()}
                      </span>
                    </div>

                    {ver.reason && (
                      <p className="text-xs text-gray-600">Reason: {ver.reason}</p>
                    )}

                    <div className="text-[11px] font-mono text-gray-500 space-y-0.5 break-all bg-gray-50 p-2 rounded-lg">
                      <p>SHA-256: {ver.sha256}</p>
                      <p>Prev Hash: {ver.previousHash || "GENESIS (v1)"}</p>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-gray-500">
                        Author: {ver.author?.name || "Unknown"}
                      </span>
                      <div className="flex gap-2">
                        {can("document:verify") && (
                          <button
                            type="button"
                            onClick={() => handleVerify(ver.versionNumber)}
                            className="text-xs font-medium text-emerald-700 hover:underline"
                          >
                            Verify v{ver.versionNumber}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownload(ver.versionNumber, ver.originalFilename)}
                          className="text-xs font-medium text-navy-600 hover:underline"
                        >
                          Download
                        </button>
                      </div>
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
