import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/client";
import { useAuth } from "../context/AuthContext";
import { CASE_STATUS_META } from "../utils/caseConstants";

// Stat card component
function StatCard({ label, value, color, icon, to }) {
  const content = (
    <div className="card card-hover">
      <div className="flex items-start justify-between mb-4">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${color}`}>
          {icon}
        </div>
      </div>
      <p className="text-2xl font-bold text-gray-900">{value}</p>
      <p className="text-sm text-gray-500 mt-0.5">{label}</p>
    </div>
  );

  return to ? <Link to={to}>{content}</Link> : content;
}

// Activity item
function ActivityItem({ action, caseNumber, actorName, time, entityType }) {
  const typeColors = {
    CASE: "bg-blue-100 text-blue-700",
    EVIDENCE: "bg-purple-100 text-purple-700",
    DOCUMENT: "bg-amber-100 text-amber-700",
    USER: "bg-emerald-100 text-emerald-700",
  };
  return (
    <div className="flex items-start gap-3 py-3 border-b border-gray-50 last:border-0">
      <span className={`badge mt-0.5 ${typeColors[entityType] || "bg-gray-100 text-gray-600"}`}>
        {entityType}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-gray-800">
          <span className="font-medium">{action.replace(/_/g, " ")}</span>
          {caseNumber ? ` · ${caseNumber}` : ""}
          {actorName ? ` by ${actorName}` : ""}
        </p>
        <p className="text-xs text-gray-400 mt-0.5">{new Date(time).toLocaleString()}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user, can, hasRole, roleLabel } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [loadingStats, setLoadingStats] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .get("/dashboard/stats")
      .then((res) => {
        if (!cancelled && res.data?.success) {
          setDashboard(res.data.data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingStats(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const quickActions = [
    { label: "New Case", permission: "case:create", path: "/cases", style: "bg-navy-500 text-white hover:bg-navy-600" },
    { label: "Upload Document", permission: "document:upload", path: "/documents", style: "bg-accent-500 text-white hover:bg-accent-600" },
    { label: "Register Evidence", permission: "evidence:upload", path: "/evidence", style: "bg-charcoal-700 text-white hover:bg-charcoal-800" },
    { label: "Verify Ledger", permission: "ledger:verify", path: "/search", style: "bg-emerald-600 text-white hover:bg-emerald-700" },
    ...(hasRole("AUDITOR", "ADMIN")
      ? [{ label: "Verify Audit Chain", permission: "audit:view", path: "/audit", style: "bg-navy-600 text-white hover:bg-navy-700" }]
      : []),
  ].filter((a) => can(a.permission));

  const counts = dashboard?.counts || {};
  const formatCount = (n) => (loadingStats ? "..." : n ?? 0);

  const stats = [
    {
      label: "Active Cases",
      value: formatCount(counts.activeCases),
      to: "/cases",
      color: "bg-navy-500/10 text-navy-500",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776" /></svg>,
    },
    {
      label: "Evidence Items",
      value: formatCount(counts.evidence),
      to: "/evidence",
      color: "bg-purple-100 text-purple-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-2.25-1.313M21 7.5v2.25m0-2.25l-2.25 1.313M3 7.5l2.25-1.313M3 7.5l2.25 1.313M3 7.5v2.25m9 3l2.25-1.313M12 12.75l-2.25-1.313M12 12.75V15m0 6.75l2.25-1.313M12 21.75V19.5m0 2.25l-2.25-1.313m0-16.875L12 2.25l2.25 1.313M21 14.25v2.25l-9 5.25-9-5.25v-2.25" /></svg>,
    },
    {
      label: "Documents",
      value: formatCount(counts.documents),
      to: "/documents",
      color: "bg-amber-100 text-amber-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" /></svg>,
    },
    {
      label: "Audit Events (24h)",
      value: formatCount(counts.auditEvents24h),
      color: "bg-emerald-100 text-emerald-600",
      icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" /></svg>,
    },
  ];

  const statusEntries = Object.entries(dashboard?.casesByStatus || {});

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">
            Welcome back, {user?.name?.split(" ")[0]}
          </h2>
          <p className="text-gray-500 text-sm mt-1">
            {user?.badgeNumber ? `Badge ${user.badgeNumber} · ` : ""}
            {user?.department || "CaseGuard"} ·{" "}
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
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </div>

      {/* Content Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Recent Activity */}
        <div className="lg:col-span-2 card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-gray-900">Recent Activity</h3>
            <span className="text-xs text-emerald-700 font-medium">Live Audit Feed</span>
          </div>
          {loadingStats ? (
            <p className="text-sm text-gray-500 py-6">Loading recent audit activity...</p>
          ) : (dashboard?.recentActivity || []).length === 0 ? (
            <p className="text-sm text-gray-500 py-6">No recent audit events recorded yet.</p>
          ) : (
            <div className="space-y-0 text-sm">
              {dashboard.recentActivity.map((item) => (
                <ActivityItem
                  key={item.id}
                  action={item.action}
                  caseNumber={item.caseNumber}
                  actorName={item.actor?.name}
                  time={item.createdAt}
                  entityType={item.entityType}
                />
              ))}
            </div>
          )}
        </div>

        {/* Case Lifecycle Breakdown & Module Status */}
        <div className="card space-y-5">
          <div>
            <h3 className="font-semibold text-gray-900 mb-3">Cases by Stage</h3>
            {statusEntries.length === 0 ? (
              <p className="text-xs text-gray-500">No cases in your current scope.</p>
            ) : (
              <div className="space-y-2">
                {statusEntries.map(([status, count]) => {
                  const meta = CASE_STATUS_META[status] || {
                    label: status,
                    badge: "bg-gray-100 text-gray-700",
                  };
                  return (
                    <div key={status} className="flex items-center justify-between text-xs">
                      <span className={`badge ${meta.badge}`}>{meta.label}</span>
                      <span className="font-semibold text-gray-900">{count}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-gray-100 pt-4">
            <h3 className="font-semibold text-gray-900 mb-3">Module Status</h3>
            <div className="space-y-2.5">
              {[
                { name: "Auth & RBAC", dev: "Stage 2", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
                { name: "Cases", dev: "Stage 3", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
                { name: "Documents", dev: "Stage 4", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
                { name: "Audit Log", dev: "Stage 5", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
                { name: "Search", dev: "Stage 0", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
                { name: "Evidence", dev: "MVP", status: "Active", badge: "bg-emerald-100 text-emerald-700" },
              ].map((m) => (
                <div key={m.name} className="flex items-center justify-between text-xs">
                  <div>
                    <span className="font-medium text-gray-800">{m.name}</span>
                    <span className="text-gray-400 ml-1.5">· {m.dev}</span>
                  </div>
                  <span className={`badge ${m.badge}`}>{m.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
