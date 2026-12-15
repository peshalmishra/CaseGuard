import { Routes, Route, Navigate } from "react-router-dom";
import AppLayout from "./layouts/AppLayout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Cases from "./pages/Cases";
import CaseDetail from "./pages/CaseDetail";
import Documents from "./pages/Documents";
import Evidence from "./pages/Evidence";
import EvidenceDetail from "./pages/EvidenceDetail";
import Search from "./pages/Search";
import Audit from "./pages/Audit";
import Ledger from "./pages/Ledger";
import Users from "./pages/Users";
import SecuritySettings from "./pages/SecuritySettings";
import { useAuth } from "./context/AuthContext";

function ProtectedRoute({ permission, roles, children }) {
  const { isAuthenticated, can, hasRole } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  if (permission && !can(permission)) {
    return <Navigate to="/dashboard" replace />;
  }
  if (roles && !hasRole(...roles)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

function App() {
  const { isAuthenticated, isInitializing } = useAuth();

  if (isInitializing) {
    return (
      <div className="min-h-screen bg-charcoal-900 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-charcoal-200">Verifying session...</p>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      {/* Public routes */}
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/dashboard" replace /> : <Login />}
      />

      {/* Protected routes — wrapped in the app shell */}
      <Route
        path="/"
        element={
          isAuthenticated ? <AppLayout /> : <Navigate to="/login" replace />
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route
          path="cases"
          element={
            <ProtectedRoute permission="case:view">
              <Cases />
            </ProtectedRoute>
          }
        />
        <Route
          path="cases/:id"
          element={
            <ProtectedRoute permission="case:view">
              <CaseDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="documents"
          element={
            <ProtectedRoute permission="document:view">
              <Documents />
            </ProtectedRoute>
          }
        />
        <Route
          path="evidence"
          element={
            <ProtectedRoute permission="evidence:view">
              <Evidence />
            </ProtectedRoute>
          }
        />
        <Route
          path="evidence/:id"
          element={
            <ProtectedRoute permission="evidence:view">
              <EvidenceDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="search"
          element={
            <ProtectedRoute permission="case:view">
              <Search />
            </ProtectedRoute>
          }
        />
        <Route
          path="audit"
          element={
            <ProtectedRoute roles={["AUDITOR", "ADMIN"]}>
              <Audit />
            </ProtectedRoute>
          }
        />
        <Route
          path="ledger"
          element={
            <ProtectedRoute permission="ledger:verify">
              <Ledger />
            </ProtectedRoute>
          }
        />
        <Route
          path="users"
          element={
            <ProtectedRoute roles={["ADMIN"]} permission="user:manage">
              <Users />
            </ProtectedRoute>
          }
        />
        <Route path="security" element={<SecuritySettings />} />
      </Route>

      {/* Fallback */}
      <Route
        path="*"
        element={<Navigate to={isAuthenticated ? "/dashboard" : "/login"} replace />}
      />
    </Routes>
  );
}

export default App;
