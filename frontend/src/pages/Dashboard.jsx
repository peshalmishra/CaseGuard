import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

// Stat card component
function StatCard({ label, value, change, color, icon }) {
  return (
    <div className="card card-hover">
      <div className="flex items-start justify-between mb-4">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${color}`}>
          {icon}
        </div>
        {change && (
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
            change > 0 ? "text-emerald-700 bg-emerald-50" : "text-red-700 bg-red-50"
          }`}>
            {change > 0 ? "+" : ""}{change}%
          </span>
        )}
      </div>
      <p className="text-2xl font-bold text-gray-900">{value}</p>
      <p className="text-sm text-gray-500 mt-0.5">{label}</p>
    </div>
  );
}

// Activity item
function ActivityItem({ action, time, type }) {
  const typeColors = {
    case:     "bg-blue-100 text-blue-700",
    evidence: "bg-purple-100 text-purple-700",
    document: "bg-amber-100 text-amber-700",
  };
  return (
    <div className="flex items-start gap-3 py-3 border-b border-gray-50 last:border-0">
      <span className={`badge mt-0.5 ${typeColors[type] || "bg-gray-100 text-gray-600"}`}>
        {type}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-gray-800">{action}</p>
        <p className="text-xs text-gray-400 mt-0.5">{time}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user, can, roleLabel } = useAuth();

  const quickActions = [
    { label: "New Case", permission: "case:create", path: "/cases", style: "bg-navy-500 text-white hover:bg-navy-600" },
    { label: "Upload Document", permission: "document:upload", path: "/documents", style: "bg-accent-500 text-white hover:bg-accent-600" },
    { label: "Register Evidence", permission: "evidence:upload", path: "/evidence", style: "bg-charcoal-700 text-white hover:bg-charcoal-800" },
    { label: "Verify Ledger", permission: "ledger:verify", path: "/search", style: "bg-emerald-600 text-white hover:bg-emerald-700" },
  ].filter((a) => can(a.permission));

  const stats = [
    {
      label: "Active Cases",
      value: "—",
      change: null,
      color: "bg-navy-500/10 text-navy-500",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776" /></svg>,
    },
    {
      label: "Evidence Items",
      value: "—",
      change: null,
      color: "bg-purple-100 text-purple-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-2.25-1.313M21 7.5v2.25m0-2.25l-2.25 1.313M3 7.5l2.25-1.313M3 7.5l2.25 1.313M3 7.5v2.25m9 3l2.25-1.313M12 12.75l-2.25-1.313M12 12.75V15m0 6.75l2.25-1.313M12 21.75V19.5m0 2.25l-2.25-1.313m0-16.875L12 2.25l2.25 1.313M21 14.25v2.25l-9 5.25-9-5.25v-2.25" /></svg>,
    },
    {
      label: "Documents",
      value: "—",
      change: null,
      color: "bg-amber-100 text-amber-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" /></svg>,
    },
    {
      label: "Audit Events (24h)",
      value: "—",
      change: null,
      color: "bg-emerald-100 text-emerald-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" /></svg>,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">
            Good morning, {user?.name?.split(" ")[0]} 👋
          </h2>
          <p className="text-gray-500 text-sm mt-1">
            {user?.badgeNumber ? `Badge ${user.badgeNumber} · ` : ""}{user?.department || "CaseGuard"} ·{" "}
            <span className="font-medium text-navy-600">{roleLabel}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {quickActions.map((action) => (
            <Link
              key={action.label}
              to={action.path}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${action.style}`}
            >
              {action.label}
            </Link>
          ))}
          <span className="badge-active">System Operational</span>
          <span className="text-xs text-gray-400">
            {new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
          </span>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => <StatCard key={s.label} {...s} />)}
      </div>

      {/* Content Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Recent Activity */}
        <div className="lg:col-span-2 card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-gray-900">Recent Activity</h3>
            <span className="text-xs text-gray-400">Live feed coming soon</span>
          </div>
          <div className="space-y-0 text-sm">
            {[
              { action: "Activity feed will display case updates, evidence logs, and document changes in real time.", time: "Once backend modules are connected", type: "case" },
              { action: "Evidence chain-of-custody events will appear here with blockchain tx hashes.", time: "Dev 4 — Evidence module", type: "evidence" },
              { action: "Document upload and review events will appear here.", time: "Dev 3 — Documents module", type: "document" },
            ].map((a, i) => <ActivityItem key={i} {...a} />)}
          </div>
        </div>

        {/* Quick Stats / Info */}
        <div className="card">
          <h3 className="font-semibold text-gray-900 mb-4">Module Status</h3>
          <div className="space-y-3">
            {[
              { name: "Auth",      dev: "Stage 2", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
              { name: "Cases",     dev: "Dev 2",   status: "Scaffold", badge: "bg-amber-100 text-amber-700" },
              { name: "Documents", dev: "Dev 3",   status: "Scaffold", badge: "bg-amber-100 text-amber-700" },
              { name: "Evidence",  dev: "Dev 4",   status: "Scaffold", badge: "bg-amber-100 text-amber-700" },
              { name: "Search",    dev: "Dev 5",   status: "Active", badge: "bg-emerald-100 text-emerald-700" },
            ].map((m) => (
              <div key={m.name} className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
                <div>
                  <p className="text-sm font-medium text-gray-800">{m.name}</p>
                  <p className="text-xs text-gray-400">{m.dev}</p>
                </div>
                <span className={`badge ${m.badge}`}>{m.status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Dev info banner */}
      <div className="flex items-start gap-3 bg-navy-500/5 border border-navy-500/20 rounded-xl p-4">
        <svg className="w-5 h-5 text-navy-500 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
        </svg>
        <div>
          <p className="text-sm font-semibold text-navy-700">Skeleton Mode — Data will populate once backend modules are wired up.</p>
          <p className="text-xs text-navy-600/70 mt-0.5">All stats show "—" until real API endpoints return data. See <code className="font-mono bg-navy-500/10 px-1 rounded">/docs/api-conventions.md</code> for how to connect.</p>
        </div>
      </div>
    </div>
  );
}
