import api from "../api/client";

export const EVIDENCE_TYPE_META = {
  PHYSICAL: { label: "Physical", badge: "bg-blue-100 text-blue-800 border border-blue-200" },
  DIGITAL: { label: "Digital", badge: "bg-cyan-100 text-cyan-800 border border-cyan-200" },
  BIOLOGICAL: { label: "Biological", badge: "bg-rose-100 text-rose-800 border border-rose-200" },
  DOCUMENTARY: { label: "Documentary", badge: "bg-indigo-100 text-indigo-800 border border-indigo-200" },
  TESTIMONIAL: { label: "Testimonial", badge: "bg-amber-100 text-amber-800 border border-amber-200" },
  WEAPON: { label: "Weapon", badge: "bg-red-100 text-red-800 border border-red-200" },
  CONTRABAND: { label: "Contraband", badge: "bg-purple-100 text-purple-800 border border-purple-200" },
};

export const EVIDENCE_STATUS_META = {
  COLLECTED: { label: "Collected", badge: "bg-blue-100 text-blue-800" },
  SECURED: { label: "Secured", badge: "bg-emerald-100 text-emerald-800" },
  IN_LAB_ANALYSIS: { label: "In Lab Analysis", badge: "bg-amber-100 text-amber-800" },
  IN_COURT: { label: "In Court", badge: "bg-purple-100 text-purple-800" },
  RETURNED: { label: "Returned", badge: "bg-gray-100 text-gray-700" },
  DISPOSED: { label: "Disposed", badge: "bg-gray-200 text-gray-500" },
};

export async function downloadEvidenceFile(evidenceId, fallbackName = "evidence") {
  const res = await api.get(`/evidence/${evidenceId}/download`, {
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

export function formatEvidenceBytes(bytes) {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
