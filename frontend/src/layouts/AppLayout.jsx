import { Outlet } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import Navbar from "../components/Navbar";

/**
 * AppLayout — The main authenticated shell.
 *
 * Layout:
 *   ┌─────────────────────────────────────────┐
 *   │  Navbar (fixed top, full width)          │
 *   ├──────────────┬──────────────────────────┤
 *   │  Sidebar     │  Page Content (Outlet)    │
 *   │  (fixed left)│  (scrollable)             │
 *   └──────────────┴──────────────────────────┘
 */
export default function AppLayout() {
  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* ── Sidebar ── */}
      <Sidebar />

      {/* ── Main Content Area ── */}
      <div className="flex flex-col flex-1 overflow-hidden">
        <Navbar />
        <main className="flex-1 overflow-y-auto">
          {/* Page-level padding */}
          <div className="p-6 lg:p-8 animate-fade-in">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
