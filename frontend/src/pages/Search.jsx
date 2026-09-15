import ComingSoon from "../components/ComingSoon";

const icon = (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803a7.5 7.5 0 0010.607 10.607z" />
  </svg>
);

export default function Search() {
  return (
    <ComingSoon
      title="Global Search"
      description="Full-text search across all cases, documents, and evidence. Semantic AI search and advanced filters for rapid discovery."
      owner="Dev 5 — Search Module"
      icon={icon}
      features={[
        "Full-text search across all entity types",
        "Filter by type (case, document, evidence)",
        "Date range and status filters",
        "Semantic / vector search via AI service",
        "Search result ranking and relevance scoring",
        "Saved searches and search history",
      ]}
    />
  );
}
