import api from "../api/client";

export const DOCUMENT_TYPE_META = {
  REPORT: {
    label: "Report",
    badge: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  WARRANT: {
    label: "Warrant",
    badge: "bg-amber-100 text-amber-800 border border-amber-200",
  },
  AFFIDAVIT: {
    label: "Affidavit",
    badge: "bg-indigo-100 text-indigo-800 border border-indigo-200",
  },
  FORENSIC_LAB: {
    label: "Forensic Lab",
    badge: "bg-purple-100 text-purple-800 border border-purple-200",
  },
  COURT_FILING: {
    label: "Court Filing",
    badge: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  PHOTO: {
    label: "Photo",
    badge: "bg-cyan-100 text-cyan-800 border border-cyan-200",
  },
  OTHER: {
    label: "Other",
    badge: "bg-gray-100 text-gray-700 border border-gray-200",
  },
};

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function downloadDocumentFile(documentId, versionNumber, fallbackName = "document") {
  const params = versionNumber ? { version: versionNumber } : {};
  const res = await api.get(`/documents/${documentId}/download`, {
    params,
    responseType: "blob",
  });

  const disposition = res.headers["content-disposition"] || "";
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackName;

  const url = window.URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}
