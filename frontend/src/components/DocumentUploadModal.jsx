import { useEffect, useState } from "react";
import api from "../api/client";
import { DOCUMENT_TYPE_META } from "../utils/documentConstants";

export default function DocumentUploadModal({
  isOpen,
  onClose,
  onUploaded,
  fixedCaseId = null,
}) {
  const [cases, setCases] = useState([]);
  const [caseId, setCaseId] = useState(fixedCaseId || "");
  const [title, setTitle] = useState("");
  const [documentType, setDocumentType] = useState("REPORT");
  const [description, setDescription] = useState("");
  const [isConfidential, setIsConfidential] = useState(false);
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    if (fixedCaseId) {
      setCaseId(fixedCaseId);
      return;
    }
    api
      .get("/cases", { params: { limit: 100 } })
      .then((res) => {
        const items = res.data?.data?.items || [];
        setCases(items);
        if (items.length > 0 && !caseId) {
          setCaseId(items[0].id);
        }
      })
      .catch(() => {});
  }, [isOpen, fixedCaseId]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!caseId) {
      setError("Please select a case.");
      return;
    }
    if (!file) {
      setError("Please choose a file to upload.");
      return;
    }

    setError("");
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (title.trim()) formData.append("title", title.trim());
      formData.append("documentType", documentType);
      if (description.trim()) formData.append("description", description.trim());
      formData.append("isConfidential", String(isConfidential));

      const res = await api.post(`/cases/${caseId}/documents`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      setTitle("");
      setDescription("");
      setIsConfidential(false);
      setFile(null);
      if (onUploaded) onUploaded(res.data?.data);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to upload document.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl2 shadow-2xl max-w-lg w-full p-6 space-y-4 animate-fade-in">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <div>
            <h3 className="text-lg font-bold text-gray-900">Upload Encrypted Document</h3>
            <p className="text-xs text-gray-500">
              SHA-256 hashed on upload and stored AES-256-GCM encrypted.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 text-sm"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {!fixedCaseId && (
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Case *</label>
              <select
                value={caseId}
                onChange={(e) => setCaseId(e.target.value)}
                required
                className="w-full rounded-lg border-gray-300 text-sm"
              >
                <option value="">Select a case...</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              File * (PDF, DOCX, XLSX, PNG, JPG, TXT, JSON — max 25 MB)
            </label>
            <input
              type="file"
              required
              onChange={(e) => {
                const selected = e.target.files?.[0] || null;
                setFile(selected);
                if (selected && !title) {
                  setTitle(selected.name);
                }
              }}
              className="w-full text-xs text-gray-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-navy-50 file:text-navy-700 hover:file:bg-navy-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Document title"
                className="w-full rounded-lg border-gray-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Type</label>
              <select
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
                className="w-full rounded-lg border-gray-300 text-sm"
              >
                {Object.entries(DOCUMENT_TYPE_META).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description or chain context..."
              className="w-full rounded-lg border-gray-300 text-sm"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isConfidential}
              onChange={(e) => setIsConfidential(e.target.checked)}
              className="rounded border-gray-300 text-navy-600 focus:ring-navy-500"
            />
            Mark as confidential
          </label>

          {error && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="btn-primary">
              {submitting ? "Encrypting & Uploading..." : "Upload v1"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
