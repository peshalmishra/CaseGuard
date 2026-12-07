import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

// Map route paths to page titles
const PAGE_TITLES = {
  "/dashboard": "Dashboard",
  "/cases":     "Case Management",
  "/documents": "Documents",
  "/evidence":  "Evidence",
  "/search":    "Search",
  "/audit":     "Audit Log",
  "/users":     "User Administration",
  "/security":  "Account Security & MFA",
};

export default function Navbar() {
  const { user, logout, roleLabel } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  const pageTitle = location.pathname.startsWith("/cases/")
    ? "Case Details"
    : PAGE_TITLES[location.pathname] || "CaseGuard";

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <header className="h-navbar bg-white border-b border-gray-200 shadow-navbar flex items-center justify-between px-6 flex-shrink-0 z-10">
      {/* ── Left: Page Title ── */}
      <div>
        <h1 className="text-lg font-semibold text-gray-900">{pageTitle}</h1>
      </div>

      {/* ── Right: Role Badge + Actions + User Menu ── */}
      <div className="flex items-center gap-3">
        {/* Active Role Badge */}
        {user?.role && (
          <div
            data-testid="navbar-role-badge"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-accent-500" />
            <span className="text-xs font-semibold text-amber-800 tracking-wide uppercase">
              {roleLabel}
            </span>
          </div>
        )}

        {/* System status indicator */}
        <div className="hidden lg:flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse-subtle" />
          <span className="text-xs font-medium text-emerald-700">System Online</span>
        </div>

        {/* User menu */}
        {user && (
          <div className="relative">
            <button
              id="user-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              aria-expanded={menuOpen}
              aria-haspopup="true"
            >
              {/* Avatar */}
              <div className="w-7 h-7 rounded-full bg-navy-500 flex items-center justify-center text-white text-xs font-bold">
                {user.avatarInitials}
              </div>
              <div className="hidden md:block text-left">
                <p className="text-sm font-medium text-gray-900 leading-tight">{user.name}</p>
                <p className="text-2xs text-gray-500 leading-tight">{roleLabel}</p>
              </div>
              {/* Chevron */}
              <svg
                className={`w-4 h-4 text-gray-400 transition-transform duration-150 ${menuOpen ? "rotate-180" : ""}`}
                fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
              </svg>
            </button>

            {/* Dropdown */}
            {menuOpen && (
              <div
                className="absolute right-0 top-full mt-1 w-60 bg-white rounded-xl shadow-lg border border-gray-100 py-1 z-50 animate-fade-in"
                role="menu"
              >
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-sm font-semibold text-gray-900">{user.name}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{user.email}</p>
                  <p className="text-2xs font-semibold text-amber-700 uppercase mt-1">{roleLabel}</p>
                </div>
                <button
                  id="security-menu-item"
                  role="menuitem"
                  className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  onClick={() => {
                    setMenuOpen(false);
                    navigate("/security");
                  }}
                >
                  Security & MFA
                </button>
                <button
                  id="logout-menu-item"
                  role="menuitem"
                  className="w-full text-left px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 transition-colors"
                  onClick={handleLogout}
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
