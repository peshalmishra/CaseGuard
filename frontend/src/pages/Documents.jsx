import ComingSoon from "../components/ComingSoon";

const icon = (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
  </svg>
);

export default function Documents() {
  return (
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
  );
}
