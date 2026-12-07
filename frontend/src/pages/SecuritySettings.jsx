import { useState } from "react";
import api from "../api/client";
import { useAuth } from "../context/AuthContext";

export default function SecuritySettings() {
  const { user, refreshMe } = useAuth();

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [pwError, setPwError] = useState("");

  // MFA state
  const [mfaSetup, setMfaSetup] = useState(null);
  const [mfaCode, setMfaCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaMsg, setMfaMsg] = useState("");
  const [mfaError, setMfaError] = useState("");

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setPwMsg("");
    setPwError("");
    if (newPassword !== confirmPassword) {
      setPwError("New passwords do not match.");
      return;
    }

    setPwLoading(true);
    try {
      const res = await api.put("/auth/me/password", {
        currentPassword,
        newPassword,
      });
      setPwMsg(res.data?.data?.message || "Password updated successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPwError(err.response?.data?.error || "Failed to update password.");
    } finally {
      setPwLoading(false);
    }
  };

  const handleStartMfaSetup = async () => {
    setMfaMsg("");
    setMfaError("");
    setMfaLoading(true);
    try {
      const res = await api.post("/auth/mfa/setup", {});
      setMfaSetup(res.data?.data || null);
      setMfaCode("");
    } catch (err) {
      setMfaError(err.response?.data?.error || "Failed to initiate MFA setup.");
    } finally {
      setMfaLoading(false);
    }
  };

  const handleEnableMfa = async (e) => {
    e.preventDefault();
    setMfaMsg("");
    setMfaError("");
    setMfaLoading(true);
    try {
      await api.post("/auth/mfa/enable", { code: mfaCode });
      setMfaSetup(null);
      setMfaCode("");
      setMfaMsg("Multi-factor authentication is now enabled.");
      await refreshMe();
    } catch (err) {
      setMfaError(err.response?.data?.error || "Invalid verification code.");
    } finally {
      setMfaLoading(false);
    }
  };

  const handleDisableMfa = async (e) => {
    e.preventDefault();
    setMfaMsg("");
    setMfaError("");
    setMfaLoading(true);
    try {
      await api.post("/auth/mfa/disable", {
        password: disablePassword,
        code: disableCode,
      });
      setDisablePassword("");
      setDisableCode("");
      setMfaMsg("Multi-factor authentication has been disabled.");
      await refreshMe();
    } catch (err) {
      setMfaError(err.response?.data?.error || "Unable to disable MFA.");
    } finally {
      setMfaLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Account Security & MFA</h2>
        <p className="text-sm text-gray-500 mt-0.5">
          Manage your password and TOTP two-factor authentication. Sessions use httpOnly cookies.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Change Password */}
        <div className="card space-y-4">
          <div>
            <h3 className="text-base font-bold text-gray-900">Change Password</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Updating your password revokes all other active sessions.
            </p>
          </div>

          <form onSubmit={handlePasswordChange} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border-gray-300 text-sm"
              />
            </div>

            {pwMsg && (
              <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {pwMsg}
              </p>
            )}
            {pwError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {pwError}
              </p>
            )}

            <button type="submit" disabled={pwLoading} className="btn-primary text-xs">
              {pwLoading ? "Updating..." : "Update Password"}
            </button>
          </form>
        </div>

        {/* Multi-Factor Authentication */}
        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900">
                Multi-Factor Authentication (TOTP)
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Require a 6-digit authenticator code on sign-in.
              </p>
            </div>
            <span
              className={`badge font-semibold ${
                user?.mfaEnabled
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {user?.mfaEnabled ? "MFA Enabled" : "MFA Disabled"}
            </span>
          </div>

          {mfaMsg && (
            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              {mfaMsg}
            </p>
          )}
          {mfaError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {mfaError}
            </p>
          )}

          {!user?.mfaEnabled ? (
            !mfaSetup ? (
              <button
                type="button"
                onClick={handleStartMfaSetup}
                disabled={mfaLoading}
                className="btn-primary text-xs"
              >
                {mfaLoading ? "Generating..." : "Set Up Authenticator App"}
              </button>
            ) : (
              <form onSubmit={handleEnableMfa} className="space-y-3">
                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-2 text-xs">
                  <p className="font-semibold text-gray-800">
                    1. Add this key to Google Authenticator / Authy / 1Password:
                  </p>
                  <p className="font-mono text-sm font-bold text-navy-700 break-all bg-white px-2.5 py-1.5 rounded border border-gray-200">
                    {mfaSetup.manualEntryKey}
                  </p>
                  <p className="text-[11px] text-gray-500 break-all">
                    URI: <span className="font-mono">{mfaSetup.otpauthUri}</span>
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    2. Enter 6-digit verification code to activate
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    className="w-full rounded-lg border-gray-300 text-sm font-mono tracking-widest"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={mfaLoading || mfaCode.length !== 6}
                    className="btn-primary text-xs"
                  >
                    {mfaLoading ? "Activating..." : "Verify & Enable MFA"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMfaSetup(null)}
                    className="btn-secondary text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handleDisableMfa} className="space-y-3 border-t border-gray-100 pt-3">
              <p className="text-xs font-semibold text-gray-700">Disable MFA</p>
              <div>
                <label className="block text-xs text-gray-600 mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  className="w-full rounded-lg border-gray-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-600 mb-1">Current 6-Digit Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  className="w-full rounded-lg border-gray-300 text-sm font-mono tracking-widest"
                />
              </div>
              <button
                type="submit"
                disabled={mfaLoading}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
              >
                {mfaLoading ? "Disabling..." : "Disable MFA"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
