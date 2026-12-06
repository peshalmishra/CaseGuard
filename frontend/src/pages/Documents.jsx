import ComingSoon from "../components/ComingSoon";
import { useAuth } from "../context/AuthContext";

const icon = (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
  </svg>
);

export default function Documents() {
  const { can } = useAuth();

  const roleActions = [
    { label: "Upload Document", permission: "document:upload", style: "bg-navy-500 text-white" },
    { label: "Modify Metadata", permission: "document:modify", style: "bg-amber-500 text-white" },
    { label: "Verify Integrity", permission: "document:verify", style: "bg-emerald-600 text-white" },
    { label: "Share Document", permission: "document:share", style: "bg-indigo-600 text-white" },
    { label: "Delete Document", permission: "document:delete", style: "bg-red-600 text-white" },
  ].filter((a) => can(a.permission));

  return (
    <div className="space-y-4">
      {roleActions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {roleActions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold shadow-sm opacity-90 cursor-default ${a.style}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      <ComingSoon
        title="Document Management"
        description="Upload, organize, and retrieve legal documents and reports associated with cases. AI-powered classification coming soon."
        owner="Dev 3 — Documents Module"
        icon={icon}
        features={[
          "Upload documents (PDF, DOCX, images)",
          "Link documents to specific cases",
          "Metadata editing (title, type, author)",
          "Secure download with access logging",
          "AI-powered document classification (via AI service)",
          "Full-text search within documents",
        ]}
      />
    </div>
  );
}
