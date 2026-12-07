import { useCallback, useEffect, useState } from "react";
import api from "../api/client";
import { ROLE_LABELS, formatRoleLabel, useAuth } from "../context/AuthContext";

const ROLE_OPTIONS = Object.keys(ROLE_LABELS);

const INITIAL_CREATE = {
  name: "",
  email: "",
  password: "",
  role: "INVESTIGATING_OFFICER",
  badgeNumber: "",
  department: "",
};

export default function Users() {
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  // Filters
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(INITIAL_CREATE);
  const [submitting, setSubmitting] = useState(false);

  // Edit modal
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    role: "INVESTIGATING_OFFICER",
    badgeNumber: "",
    department: "",
    isActive: true,
  });

  // Admin reset password modal
  const [resetUser, setResetUser] = useState(null);
  const [resetPassword, setResetPassword] = useState("");

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 15 };
      if (q.trim()) params.q = q.trim();
      if (roleFilter) params.role = roleFilter;
      if (activeFilter) params.isActive = activeFilter;

      const res = await api.get("/users", { params });
      const data = res.data?.data;
      setUsers(data?.items || []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load users.");
    } finally {
      setLoading(false);
    }
  }, [page, q, roleFilter, activeFilter]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setError("");
    setFeedback("");
    setSubmitting(true);
    try {
      await api.post("/users", {
        ...createForm,
        badgeNumber: createForm.badgeNumber.trim() || null,
        department: createForm.department.trim() || null,
      });
      setCreateOpen(false);
      setCreateForm(INITIAL_CREATE);
      setFeedback("User created successfully.");
      await fetchUsers();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to create user.");
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (u) => {
    setEditingUser(u);
    setEditForm({
      name: u.name || "",
      email: u.email || "",
      role: u.role || "INVESTIGATING_OFFICER",
      badgeNumber: u.badgeNumber || "",
      department: u.department || "",
      isActive: Boolean(u.isActive),
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setError("");
    setFeedback("");
    setSubmitting(true);
    try {
      await api.put(`/users/${editingUser.id}`, {
        name: editForm.name,
        email: editForm.email,
        role: editForm.role,
        badgeNumber: editForm.badgeNumber.trim() || null,
        department: editForm.department.trim() || null,
        isActive: editForm.isActive,
      });
      setEditingUser(null);
      setFeedback("User updated successfully.");
      await fetchUsers();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to update user.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (u) => {
    setError("");
    setFeedback("");
    try {
      await api.patch(`/users/${u.id}/status`, { isActive: !u.isActive });
      setFeedback(
        `User ${u.email} ${!u.isActive ? "reactivated" : "deactivated"}.`
      );
      await fetchUsers();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to update user status.");
    }
  };

  const handleAdminResetPassword = async (e) => {
    e.preventDefault();
    if (!resetUser) return;
    setError("");
    setFeedback("");
    setSubmitting(true);
    try {
      await api.post(`/users/${resetUser.id}/reset-password`, {
        newPassword: resetPassword,
      });
      setFeedback(`Password reset for ${resetUser.email}.`);
      setResetUser(null);
      setResetPassword("");
    } catch (err) {
      setError(err.response?.data?.error || "Failed to reset password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">User Administration</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Create accounts, assign RBAC roles, reset passwords, and deactivate access ({total} users).
          </p>
        </div>

        <button
          type="button"
          id="create-user-btn"
          onClick={() => {
            setError("");
            setCreateOpen(true);
          }}
          className="btn-primary"
        >
          + Create User
        </button>
      </div>

      {/* Filters */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Search name, email, badge, department..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          />

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Roles</option>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {formatRoleLabel(r)}
              </option>
            ))}
          </select>

          <select
            value={activeFilter}
            onChange={(e) => {
              setActiveFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border-gray-200 text-sm"
          >
            <option value="">All Account States</option>
            <option value="true">Active Only</option>
            <option value="false">Deactivated Only</option>
          </select>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-sm text-gray-500">Loading users...</div>
        ) : users.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-500">No matching users found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-xs">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-gray-500 uppercase">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-500 uppercase">Role</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-500 uppercase">Badge / Dept</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-500 uppercase">MFA</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-500 uppercase">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-500 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-100">
                {users.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  return (
                    <tr key={u.id} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3">
                        <p className="text-sm font-semibold text-gray-900">{u.name}</p>
                        <p className="text-gray-500">{u.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="badge bg-navy-50 text-navy-700 font-semibold">
                          {formatRoleLabel(u.role)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-600">
                        <p className="font-mono">{u.badgeNumber || "—"}</p>
                        <p className="text-gray-400">{u.department || "—"}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`badge ${
                            u.mfaEnabled
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-gray-100 text-gray-500"
                          }`}
                        >
                          {u.mfaEnabled ? "Enabled" : "Off"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`badge ${
                            u.isActive
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-700"
                          }`}
                        >
                          {u.isActive ? "Active" : "Deactivated"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="text-navy-600 hover:underline font-semibold"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetUser(u);
                            setResetPassword("");
                          }}
                          className="text-amber-700 hover:underline font-semibold"
                        >
                          Reset Password
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className={`font-semibold hover:underline ${
                              u.isActive ? "text-red-600" : "text-emerald-700"
                            }`}
                          >
                            {u.isActive ? "Deactivate" : "Reactivate"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-gray-100 bg-gray-50/50 text-xs">
            <span className="text-gray-500">
              Page {page} of {totalPages} ({total} total)
            </span>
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

      {/* Create User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl2 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-lg font-bold text-gray-900">Create User Account</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-gray-400">
                ✕
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Full Name *"
                value={createForm.name}
                onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <input
                type="email"
                required
                placeholder="Email *"
                value={createForm.email}
                onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Initial Password (min 8 chars) *"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <select
                value={createForm.role}
                onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Badge #"
                  value={createForm.badgeNumber}
                  onChange={(e) => setCreateForm({ ...createForm, badgeNumber: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
                <input
                  type="text"
                  placeholder="Department"
                  value={createForm.department}
                  onChange={(e) => setCreateForm({ ...createForm, department: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting ? "Creating..." : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl2 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-lg font-bold text-gray-900">Edit User</h3>
              <button type="button" onClick={() => setEditingUser(null)} className="text-gray-400">
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <input
                type="email"
                required
                value={editForm.email}
                onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <select
                value={editForm.role}
                onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                disabled={editingUser.id === currentUser?.id}
                className="w-full rounded-lg border-gray-300 text-sm disabled:bg-gray-100"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Badge #"
                  value={editForm.badgeNumber}
                  onChange={(e) => setEditForm({ ...editForm, badgeNumber: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
                <input
                  type="text"
                  placeholder="Department"
                  value={editForm.department}
                  onChange={(e) => setEditForm({ ...editForm, department: e.target.value })}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingUser(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl2 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-lg font-bold text-gray-900">Reset User Password</h3>
              <button type="button" onClick={() => setResetUser(null)} className="text-gray-400">
                ✕
              </button>
            </div>
            <p className="text-xs text-gray-600">
              Setting a new password for <strong>{resetUser.email}</strong> will revoke all active sessions and clear any login lockout.
            </p>
            <form onSubmit={handleAdminResetPassword} className="space-y-3">
              <input
                type="password"
                required
                minLength={8}
                placeholder="New temporary password (min 8 chars)"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setResetUser(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting ? "Resetting..." : "Reset Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
