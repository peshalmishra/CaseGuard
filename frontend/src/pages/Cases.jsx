import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../api/client";
import { useAuth } from "../context/AuthContext";
import { CASE_PRIORITY_META, CASE_STATUS_META } from "../utils/caseConstants";

const INITIAL_FORM = {
  title: "",
  crimeType: "",
  caseNumber: "",
  priority: "MEDIUM",
  incidentDate: "",
  location: "",
  description: "",
  tags: "",
};

export default function Cases() {
  const { can } = useAuth();
  const navigate = useNavigate();

  const [cases, setCases] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [crimeTypeFilter, setCrimeTypeFilter] = useState("");

  // Create Case modal
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const fetchCases = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 10 };
      if (q.trim()) params.q = q.trim();
      if (statusFilter) params.status = statusFilter;
      if (priorityFilter) params.priority = priorityFilter;
      if (crimeTypeFilter.trim()) params.crimeType = crimeTypeFilter.trim();

      const res = await api.get("/cases", { params });
      const data = res.data?.data;
      setCases(data?.items || []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load cases.");
    } finally {
      setLoading(false);
    }
  }, [page, q, statusFilter, priorityFilter, crimeTypeFilter]);

  useEffect(() => {
    fetchCases();
  }, [fetchCases]);

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);
    try {
      const payload = {
        title: form.title,
        crimeType: form.crimeType,
        priority: form.priority,
        ...(form.caseNumber.trim() ? { caseNumber: form.caseNumber.trim() } : {}),
        ...(form.incidentDate ? { incidentDate: form.incidentDate } : {}),
        ...(form.location.trim() ? { location: form.location.trim() } : {}),
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        tags: form.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      };

      const res = await api.post("/cases", payload);
      const created = res.data?.data?.case;
      setShowCreate(false);
      setForm(INITIAL_FORM);
      if (created?.id) {
        navigate(`/cases/${created.id}`);
      } else {
        fetchCases();
      }
    } catch (err) {
      setFormError(err.response?.data?.error || "Failed to create case.");
    } finally {
      setSubmitting(false);
    }
  };

  const clearFilters = () => {
    setQ("");
    setStatusFilter("");
    setPriorityFilter("");
    setCrimeTypeFilter("");
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Case Registry</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {total} {total === 1 ? "case" : "cases"} accessible under your role and assignments.
          </p>
        </div>

        {can("case:create") && (
          <button
            type="button"
            id="new-case-btn"
            onClick={() => {
              setFormError("");
              setShowCreate(true);
            }}
            className="btn-primary"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            New Case
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <input
            type="text"
            placeholder="Search case #, title, location..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="lg:col-span-2 rounded-lg border-gray-200 text-sm focus:border-navy-500 focus:ring-navy-500"
          />

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm focus:border-navy-500 focus:ring-navy-500"
          >
            <option value="">All Statuses</option>
            {Object.entries(CASE_STATUS_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm focus:border-navy-500 focus:ring-navy-500"
          >
            <option value="">All Priorities</option>
            {Object.entries(CASE_PRIORITY_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Crime type..."
              value={crimeTypeFilter}
              onChange={(e) => {
                setCrimeTypeFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border-gray-200 text-sm focus:border-navy-500 focus:ring-navy-500"
            />
            {(q || statusFilter || priorityFilter || crimeTypeFilter) && (
              <button type="button" onClick={clearFilters} className="btn-secondary px-3">
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-sm text-gray-500">Loading cases...</div>
        ) : cases.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-sm font-semibold text-gray-700">No matching cases found</p>
            <p className="text-xs text-gray-500">
              Adjust your search filters or create a new case if permitted by your role.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Case
                  </th>
                  <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Crime Type
                  </th>
                  <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Priority
                  </th>
                  <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Records
                  </th>
                  <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-100">
                {cases.map((c) => {
                  const statusMeta = CASE_STATUS_META[c.status] || {
                    label: c.status,
                    badge: "bg-gray-100 text-gray-700",
                  };
                  const priorityMeta = CASE_PRIORITY_META[c.priority] || {
                    label: c.priority,
                    badge: "bg-gray-100 text-gray-700",
                  };
                  return (
                    <tr key={c.id} className="hover:bg-gray-50/70 transition-colors">
                      <td className="px-5 py-4">
                        <Link
                          to={`/cases/${c.id}`}
                          className="text-sm font-semibold text-navy-600 hover:text-accent-600"
                        >
                          {c.title}
                        </Link>
                        <p className="text-xs font-mono text-gray-500 mt-0.5">{c.caseNumber}</p>
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-700">{c.crimeType}</td>
                      <td className="px-5 py-4">
                        <span className={`badge ${statusMeta.badge}`}>{statusMeta.label}</span>
                      </td>
                      <td className="px-5 py-4">
                        <span className={`badge ${priorityMeta.badge}`}>{priorityMeta.label}</span>
                      </td>
                      <td className="px-5 py-4 text-xs text-gray-500">
                        <span>{c._count?.documents ?? 0} docs</span>
                        <span className="mx-1.5">·</span>
                        <span>{c._count?.evidence ?? 0} evidence</span>
                        <span className="mx-1.5">·</span>
                        <span>{c.assignments?.length ?? 0} assigned</span>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Link
                          to={`/cases/${c.id}`}
                          className="text-xs font-semibold text-navy-600 hover:text-accent-600"
                        >
                          Open →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-gray-100 bg-gray-50/50">
            <p className="text-xs text-gray-500">
              Page {page} of {totalPages} ({total} total)
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn-secondary px-3 py-1 text-xs disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="btn-secondary px-3 py-1 text-xs disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Case Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl2 shadow-2xl max-w-lg w-full p-6 space-y-4 animate-fade-in">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-lg font-bold text-gray-900">Register New Case</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-gray-400 hover:text-gray-600 text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Armed Robbery at Harbor Credit Union"
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Crime Type *</label>
                  <input
                    type="text"
                    required
                    value={form.crimeType}
                    onChange={(e) => setForm({ ...form, crimeType: e.target.value })}
                    placeholder="e.g. Armed Robbery"
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Case Number (optional)
                  </label>
                  <input
                    type="text"
                    value={form.caseNumber}
                    onChange={(e) => setForm({ ...form, caseNumber: e.target.value })}
                    placeholder="Auto-generated if blank"
                    className="w-full rounded-lg border-gray-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Priority</label>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  >
                    {Object.entries(CASE_PRIORITY_META).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Incident Date</label>
                  <input
                    type="date"
                    value={form.incidentDate}
                    onChange={(e) => setForm({ ...form, incidentDate: e.target.value })}
                    className="w-full rounded-lg border-gray-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Location</label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="Incident address or precinct"
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Summary of incident and initial findings..."
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                  placeholder="Robbery, Firearms, Commercial"
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>

              {formError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting ? "Creating..." : "Create Case"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
