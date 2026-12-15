import { useCallback, useEffect, useState } from "react";
import api from "../api/client";
import { formatRoleLabel, useAuth } from "../context/AuthContext";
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
  const { user, can } = useAuth();
  const [versions, setVersions] = useState([]);
  const [selectedVersionNumber, setSelectedVersionNumber] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  // Verification state (file + chain + signatures)
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState(initialVerification);

  // Signature panel state
  const [signingVersion, setSigningVersion] = useState(null);
  const [verifyingSig, setVerifyingSig] = useState(false);
  const [sigVerifyResult, setSigVerifyResult] = useState(null);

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
      const loaded = res.data?.data?.versions || [];
      setVersions(loaded);
      setSelectedVersionNumber((prev) => {
        if (prev && loaded.some((v) => v.versionNumber === prev)) return prev;
        return loaded[0]?.versionNumber || null;
      });
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load version history.");
    } finally {
      setLoading(false);
    }
  }, [documentItem?.id]);

  useEffect(() => {
    setVerification(initialVerification);
    setSigVerifyResult(null);
    setActionMsg("");
    setSelectedVersionNumber(documentItem?.currentVersion || null);
    if (documentItem?.id) {
      loadVersions();
    }
  }, [documentItem?.id, documentItem?.currentVersion, initialVerification, loadVersions]);

  if (!documentItem) return null;

  const typeMeta = DOCUMENT_TYPE_META[documentItem.documentType] || DOCUMENT_TYPE_META.OTHER;
  const activeVersion =
    versions.find((v) => v.versionNumber === selectedVersionNumber) || versions[0] || null;

  const displayedSignatures =
    sigVerifyResult && activeVersion && sigVerifyResult.versionNumber === activeVersion.versionNumber
      ? sigVerifyResult.signatures || []
      : activeVersion?.signatures || [];

  const activeSigStatus =
    sigVerifyResult && activeVersion && sigVerifyResult.versionNumber === activeVersion.versionNumber
      ? sigVerifyResult.status
      : activeVersion?.signaturesStatus ||
        (displayedSignatures.length === 0
          ? "UNSIGNED"
          : displayedSignatures.every((s) => s.valid)
          ? "VALID"
          : "INVALID");

  const alreadySignedActive = Boolean(
    user && displayedSignatures.some((s) => s.signerId === user.id)
  );

  const handleVerify = async (versionNumber = null) => {
    setVerifying(true);
    setError("");
    setActionMsg("");
    try {
      const res = await api.post(
        `/documents/${documentItem.id}/verify`,
        versionNumber ? { versionNumber } : {}
      );
      const result = res.data?.data;
      setVerification(result);
      await loadVersions();
      if (onUpdated) onUpdated(documentItem.id, result);
    } catch (err) {
      setError(err.response?.data?.error || "Integrity verification failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handleSignVersion = async (versionNumber) => {
    if (!versionNumber) return;
    setSigningVersion(versionNumber);
    setError("");
    setActionMsg("");
    try {
      await api.post(`/documents/${documentItem.id}/versions/${versionNumber}/sign`, {});
      setSelectedVersionNumber(versionNumber);
      setSigVerifyResult(null);
      setActionMsg(`Document v${versionNumber} digitally signed with ECDSA P-256.`);
      await loadVersions();
      if (onUpdated) onUpdated(documentItem.id, null);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to digitally sign document version.");
    } finally {
      setSigningVersion(null);
    }
  };

  const handleVerifySignature = async (versionNumber) => {
    if (!versionNumber) return;
    setVerifyingSig(true);
    setError("");
    setActionMsg("");
    try {
      const res = await api.get(
        `/documents/${documentItem.id}/versions/${versionNumber}/verify-signature`
      );
      const result = res.data?.data;
      setSelectedVersionNumber(versionNumber);
      setSigVerifyResult(result);
    } catch (err) {
      setError(err.response?.data?.error || "Signature verification failed.");
    } finally {
      setVerifyingSig(false);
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
    setActionMsg("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("reason", reason.trim());

      const res = await api.post(`/documents/${documentItem.id}/versions`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      const newVerNum = res.data?.data?.version?.versionNumber;
      setFile(null);
      setReason("");
      setVerification(null);
      setSigVerifyResult(null);
      if (newVerNum) setSelectedVersionNumber(newVerNum);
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
                  Decrypts AES-256-GCM payload on disk, re-hashes SHA-256, checks version chain, and verifies ECDSA P-256 signatures.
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
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-sm font-bold tracking-wide">
                    {verification.status === "MATCH" ? "VERIFIED — MATCH" : "TAMPERED — MISMATCH"}
                  </span>
                  <div className="flex items-center gap-3 text-xs font-mono">
                    <span>Chain: {verification.chainValid ? "INTACT" : "BROKEN"}</span>
                    <span>Signatures: {verification.signaturesStatus || "UNSIGNED"}</span>
                  </div>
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

          {/* Digital Signatures Panel (ECDSA P-256) */}
          <div
            data-testid="digital-signature-panel"
            className="rounded-xl border border-navy-200 p-4 bg-navy-50/30 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs font-semibold text-navy-800 uppercase tracking-wider">
                    Digital Signatures (ECDSA P-256)
                  </p>
                  {activeVersion && (
                    <span className="px-2 py-0.5 rounded bg-navy-500 text-white text-[11px] font-mono">
                      v{activeVersion.versionNumber}
                    </span>
                  )}
                  <span
                    className={`badge text-[11px] font-bold ${
                      activeSigStatus === "VALID"
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : activeSigStatus === "INVALID"
                        ? "bg-red-100 text-red-800 border border-red-300"
                        : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {activeSigStatus === "VALID"
                      ? "Valid"
                      : activeSigStatus === "INVALID"
                      ? "Invalid"
                      : "Unsigned"}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  Signs the version SHA-256 digest with your server-wrapped ECDSA P-256 keypair.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeVersion && (
                  <button
                    type="button"
                    onClick={() => handleVerifySignature(activeVersion.versionNumber)}
                    disabled={verifyingSig}
                    className="btn-secondary text-xs py-1.5 px-2.5 whitespace-nowrap"
                  >
                    {verifyingSig ? "Checking..." : "Verify Signature"}
                  </button>
                )}
                {can("document:sign") && activeVersion && (
                  <button
                    type="button"
                    data-testid="sign-document-btn"
                    onClick={() => handleSignVersion(activeVersion.versionNumber)}
                    disabled={
                      signingVersion === activeVersion.versionNumber || alreadySignedActive
                    }
                    className="btn-primary text-xs py-1.5 px-3 whitespace-nowrap disabled:opacity-50"
                  >
                    {signingVersion === activeVersion.versionNumber
                      ? "Signing..."
                      : alreadySignedActive
                      ? "Signed"
                      : "Sign Document"}
                  </button>
                )}
              </div>
            </div>

            {displayedSignatures.length === 0 ? (
              <p className="text-xs text-gray-500 italic">
                No digital signatures recorded for{" "}
                {activeVersion ? `v${activeVersion.versionNumber}` : "this version"} yet.
              </p>
            ) : (
              <div className="space-y-2">
                {displayedSignatures.map((sig) => (
                  <div
                    key={sig.id}
                    className={`rounded-lg border p-3 text-xs space-y-1 bg-white ${
                      sig.valid ? "border-emerald-200" : "border-red-300 bg-red-50/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <span className="font-semibold text-gray-900">
                          {sig.signer?.name || "Unknown Signer"}
                        </span>
                        {sig.signer?.role && (
                          <span className="text-gray-500 ml-1.5">
                            · {formatRoleLabel(sig.signer.role)}
                          </span>
                        )}
                        {sig.signer?.badgeNumber && (
                          <span className="text-gray-400 font-mono ml-1.5">
                            ({sig.signer.badgeNumber})
                          </span>
                        )}
                      </div>
                      <span
                        data-testid={`signature-status-${sig.id}`}
                        className={`badge font-bold ${
                          sig.valid
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : "bg-red-100 text-red-800 border border-red-300"
                        }`}
                      >
                        {sig.valid ? "Valid" : "Invalid"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-gray-500 flex-wrap gap-2">
                      <span>Signed: {new Date(sig.signedAt).toLocaleString()}</span>
                      <span className="font-mono">{sig.algorithm}</span>
                    </div>

                    <p className="text-[11px] font-mono text-gray-400 break-all">
                      Hash: {sig.payloadHash}
                    </p>

                    {!sig.valid && sig.reason && (
                      <p className="text-[11px] font-medium text-red-700 pt-0.5">
                        {sig.reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {actionMsg && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
              {actionMsg}
            </div>
          )}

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
                {versions.map((ver) => {
                  const verSigs = ver.signatures || [];
                  const verSignedByMe = Boolean(
                    user && verSigs.some((s) => s.signerId === user.id)
                  );
                  const isSelected = activeVersion?.versionNumber === ver.versionNumber;
                  return (
                    <div
                      key={ver.id}
                      className={`rounded-xl border p-3.5 space-y-2 bg-white ${
                        isSelected ? "border-navy-400 ring-1 ring-navy-200" : "border-gray-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-navy-500 text-white text-xs font-mono font-semibold">
                            v{ver.versionNumber}
                          </span>
                          <span className="text-xs font-medium text-gray-800">
                            {ver.originalFilename || "document"}
                          </span>
                          {verSigs.length > 0 && (
                            <span
                              className={`badge text-[10px] font-bold ${
                                ver.signaturesStatus === "VALID"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-red-100 text-red-800"
                              }`}
                            >
                              {ver.signaturesStatus === "VALID"
                                ? `${verSigs.length} Valid Sig`
                                : "Invalid Sig"}
                            </span>
                          )}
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

                      <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                        <span className="text-[11px] text-gray-500">
                          Author: {ver.author?.name || "Unknown"}
                        </span>
                        <div className="flex gap-3">
                          <button
                            type="button"
                            onClick={() => handleVerifySignature(ver.versionNumber)}
                            className="text-xs font-medium text-navy-600 hover:underline"
                          >
                            Signatures ({verSigs.length})
                          </button>
                          {can("document:sign") && !verSignedByMe && (
                            <button
                              type="button"
                              onClick={() => handleSignVersion(ver.versionNumber)}
                              disabled={signingVersion === ver.versionNumber}
                              className="text-xs font-semibold text-accent-600 hover:underline"
                            >
                              {signingVersion === ver.versionNumber
                                ? "Signing..."
                                : `Sign v${ver.versionNumber}`}
                            </button>
                          )}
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
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
