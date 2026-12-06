import { useState, useEffect, useMemo } from "react";
import api from "../api/client";

// Status / Priority badge colors
const statusBadges = {
  // Use theme status colors (defined in tailwind.config.js)
  // Each badge has a light background, dark text, and subtle border for contrast
  UNDER_INVESTIGATION: "bg-status-pending/10 text-status-pending border border-status-pending/30",
  OPEN: "bg-status-active/10 text-status-active border border-status-active/30",
  EVIDENCE_REVIEW: "bg-status-review/10 text-status-review border border-status-review/30",
  CLOSED: "bg-status-closed/10 text-status-closed border border-status-closed/30",
  SECURED: "bg-status-active/10 text-status-active border border-status-active/30",
  IN_LAB_ANALYSIS: "bg-status-pending/10 text-status-pending border border-status-pending/30",
};


const priorityBadges = {
  CRITICAL: "text-rose-400 bg-rose-500/10 border-rose-500/30",
  HIGH: "text-orange-400 bg-orange-500/10 border-orange-500/30",
  MEDIUM: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  LOW: "text-slate-400 bg-slate-500/10 border-slate-500/30",
};

export default function Search() {
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState("all"); // 'all' | 'case' | 'document' | 'evidence'
  const [semanticMode, setSemanticMode] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [results, setResults] = useState([]);
  const [counts, setCounts] = useState({ all: 0, cases: 0, documents: 0, evidence: 0 });
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [recentSearches, setRecentSearches] = useState([
    "Armed Robbery First Metro",
    "Ballistics Report",
    "Timer Circuit Board",
    "Counterfeit Syndicate",
  ]);

  // Execute Search
  const fetchSearchResults = async (searchQuery = query, tab = activeTab, semantic = semanticMode) => {
    setLoading(true);
    try {
      const params = {
        q: searchQuery,
        type: tab,
        semantic: semantic,
      };
      if (statusFilter) params.status = statusFilter;
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;

      const res = await api.get("/search", { params });
      if (res.data?.success) {
        setResults(res.data.data.results || []);
        setCounts(res.data.data.counts || { all: 0, cases: 0, documents: 0, evidence: 0 });
      }
    } catch (err) {
      console.error("Search fetch failed:", err);
    } finally {
      setLoading(false);
    }
  };

  // Initial load
  useEffect(() => {
    fetchSearchResults();
  }, [activeTab, semanticMode, statusFilter, fromDate, toDate]);

  // Autocomplete fetch on query change
  useEffect(() => {
    if (!query.trim()) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.get("/search/suggest", { params: { q: query } });
        if (res.data?.success) {
          setSuggestions(res.data.data.suggestions || []);
        }
      } catch (err) {
        // silent fail for suggestions
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [query]);

  // Handle Search Submission
  const handleSearchSubmit = (e) => {
    if (e) e.preventDefault();
    setShowSuggestions(false);
    if (query.trim() && !recentSearches.includes(query.trim())) {
      setRecentSearches((prev) => [query.trim(), ...prev.slice(0, 4)]);
    }
    fetchSearchResults(query);
  };

  const handleSelectSuggestion = (label) => {
    setQuery(label);
    setShowSuggestions(false);
    fetchSearchResults(label);
  };

  const clearFilters = () => {
    setQuery("");
    setStatusFilter("");
    setFromDate("");
    setToDate("");
    setSemanticMode(false);
    fetchSearchResults("", activeTab, false);
  };

  // Text Highlighting Helper
  const highlightMatches = (text, highlight) => {
    if (!highlight || !text) return text;
    const parts = text.split(new RegExp(`(${highlight.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, "gi"));
    return parts.map((part, i) =>
      part.toLowerCase() === highlight.toLowerCase() ? (
        <mark key={i} className="bg-amber-500/20 text-amber-300 font-semibold px-0.5 rounded">
          {part}
        </mark>
      ) : (
        part
      )
    );
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-5 bg-navy-500 p-4 rounded-xl">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-white tracking-wide">Global Intelligence Search</h1>

          </div>
          <p className="text-sm text-slate-400 mt-1">
            Federated cross-registry search engine across Cases, Forensics, and Immutable Blockchain Evidence.
          </p>
        </div>

        {/* AI Semantic Search Toggle */}
        <div className="flex items-center gap-3 bg-slate-900 border border-slate-800 p-2 rounded-xl">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${semanticMode ? "bg-cyan-400 animate-pulse" : "bg-slate-600"}`} />
            <span className="text-xs font-medium text-slate-300">AI Vector / Semantic Search</span>
          </div>
          <button
            type="button"
            onClick={() => setSemanticMode(!semanticMode)}
            className={`relative inline-flex h-5 w-10 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
              semanticMode ? "bg-cyan-500" : "bg-slate-700"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                semanticMode ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Main Search Bar & Suggestions */}
      <div className="relative">
        <form onSubmit={handleSearchSubmit} className="relative flex items-center">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => setShowSuggestions(true)}
            placeholder={
              semanticMode
                ? "Ask AI or describe context: e.g., 'Robbery getaway vehicle in western district' or 'accelerant fire residues'..."
                : "Search by Case #, keyword, suspect, ballistic ID, or hash..."
            }
            className={`w-full pl-11 pr-28 py-3.5 bg-slate-900/90 text-slate-100 placeholder-slate-500 rounded-xl border transition-all text-sm shadow-inner focus:outline-none ${
              semanticMode
                ? "border-cyan-500/50 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-500"
                : "border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            }`}
          />
          <button
            type="submit"
            className="absolute right-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs rounded-lg transition-colors shadow flex items-center gap-1.5"
          >
            {loading ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              "Search"
            )}
          </button>
        </form>

        {/* Autocomplete Dropdown */}
        {showSuggestions && suggestions.length > 0 && (
          <div className="absolute z-20 top-full mt-1.5 w-full bg-slate-900 border border-slate-800 rounded-xl shadow-2xl overflow-hidden divide-y divide-slate-800/60">
            {suggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSuggestion(item.label)}
                className="w-full text-left px-4 py-2.5 hover:bg-slate-800/80 flex items-center justify-between text-xs transition-colors"
              >
                <span className="text-slate-200 font-medium">{item.label}</span>
                <span className="capitalize text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                  {item.type}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Recent Query Chips */}
      {recentSearches.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
          <span className="text-slate-500 font-medium">Quick suggestions:</span>
          {recentSearches.map((chip, idx) => (
            <button
              key={idx}
              onClick={() => {
                setQuery(chip);
                fetchSearchResults(chip);
              }}
              className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800 hover:border-slate-700 hover:text-slate-200 transition-colors"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Tabs and Secondary Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl w-fit">
          {[
            { id: "all", label: "All Items", count: counts.all },
            { id: "case", label: "Cases", count: counts.cases },
            { id: "document", label: "Documents", count: counts.documents },
            { id: "evidence", label: "Evidence", count: counts.evidence },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === tab.id ? "bg-blue-500/50 text-white" : "bg-slate-800 text-slate-400"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Additional Filters */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-700"
          >
            <option value="">Status: All</option>
            <option value="OPEN">Open</option>
            <option value="UNDER_INVESTIGATION">Under Investigation</option>
            <option value="EVIDENCE_REVIEW">Evidence Review</option>
            <option value="SECURED">Secured</option>
            <option value="CLOSED">Closed</option>
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-700"
            title="Start Date"
          />

          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-700"
            title="End Date"
          />

          {(query || statusFilter || fromDate || toDate) && (
            <button
              onClick={clearFilters}
              className="text-xs text-rose-400 hover:text-rose-300 underline underline-offset-4 ml-1"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Results Container */}
      <div className="space-y-3">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-16 space-y-3">
            <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-slate-400">Scanning indexed ledgers and registry...</p>
          </div>
        ) : results.length === 0 ? (
          <div className="p-12 text-center rounded-xl bg-slate-900/40 border border-slate-800/80 space-y-2">
            <svg
              className="w-10 h-10 mx-auto text-slate-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h3 className="text-sm font-semibold text-slate-300">No records found</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              No matching cases, documents, or evidence matched your criteria. Try adjusting keywords or clearing date filters.
            </p>
          </div>
        ) : (
          results.map((item) => (
            <div
              key={item.id}
              className="p-4 rounded-xl bg-slate-900/70 border border-slate-800/80 hover:border-slate-700 transition-all hover:shadow-lg space-y-2.5"
            >
              {/* Row Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border ${
                      item.type === "case"
                        ? "bg-blue-500/10 text-blue-400 border-blue-500/30"
                        : item.type === "document"
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                        : "bg-purple-500/10 text-purple-400 border-purple-500/30"
                    }`}
                  >
                    {item.type}
                  </span>

                  <h3 className="text-sm font-bold text-slate-100 hover:text-blue-400 transition-colors cursor-pointer">
                    {highlightMatches(item.title, query)}
                  </h3>

                  {(item.caseNumber || item.evidenceNumber) && (
                    <span className="text-xs font-mono text-slate-400">
                      ({item.caseNumber || item.evidenceNumber})
                    </span>
                  )}
                </div>

                {/* Score & Mode Indicator */}
                <div className="flex items-center gap-2">
                  {item._score !== undefined && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700/60">
                      Match Score: {item._score.toFixed(1)}
                    </span>
                  )}
                  {item.status && (
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        statusBadges[item.status] || "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {item.status.replace(/_/g, " ")}
                    </span>
                  )}
                  {item.priority && (
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        priorityBadges[item.priority] || ""
                      }`}
                    >
                      {item.priority}
                    </span>
                  )}
                </div>
              </div>

              {/* Description / Summary */}
              <p className="text-xs text-slate-400 leading-relaxed">
                {highlightMatches(item.description || item.summary || "", query)}
              </p>

              {/* Entity Specific Meta */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1 border-t border-slate-800/40">
                {item.assignedOfficer && (
                  <span>
                    Officer: <strong className="text-slate-400">{item.assignedOfficer}</strong> ({item.badgeNumber})
                  </span>
                )}
                {item.caseTitle && (
                  <span>
                    Linked Case: <span className="text-slate-400 font-medium">{item.caseTitle}</span>
                  </span>
                )}
                {item.documentType && (
                  <span>
                    Format: <span className="text-slate-400 uppercase font-mono">{item.documentType}</span> ({item.fileSize})
                  </span>
                )}
                {item.storageLocation && (
                  <span>
                    Location: <span className="text-slate-400">{item.storageLocation}</span>
                  </span>
                )}
                {item.chainOfCustodyCount !== undefined && (
                  <span>
                    Custody Events: <strong className="text-cyan-400">{item.chainOfCustodyCount}</strong>
                  </span>
                )}
                {item.blockchainHash && (
                  <span className="font-mono text-[10px] text-slate-400">
                    Chain Hash: {item.blockchainHash.slice(0, 14)}...
                  </span>
                )}
                <span className="ml-auto text-slate-500 text-[10px]">
                  Logged: {new Date(item.createdAt).toLocaleDateString()}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
