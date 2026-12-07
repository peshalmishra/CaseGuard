import { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/client";
import { useAuth } from "../context/AuthContext";

export default function Login() {
  const { login, verifyMfaLogin, isLoading } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState("login"); // 'login' | 'mfa' | 'forgot' | 'reset'
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaToken, setMfaToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");

  // Password reset state
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    const result = await login(email, password);
    if (result.success) {
      navigate("/dashboard", { replace: true });
    } else if (result.mfaRequired) {
      setMfaToken(result.mfaToken);
      setMfaCode("");
      setMode("mfa");
    } else {
      setError(result.error || "Login failed. Please try again.");
    }
  };

  const handleMfaSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const result = await verifyMfaLogin(mfaToken, mfaCode);
    if (result.success) {
      navigate("/dashboard", { replace: true });
    } else {
      setError(result.error || "Verification failed.");
    }
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const res = await api.post("/auth/forgot-password", { email });
      setInfoMsg(
        res.data?.data?.message ||
          "If an account with that email exists, password reset instructions have been generated."
      );
      setMode("reset");
    } catch (err) {
      setError(err.response?.data?.error || "Unable to process reset request.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const res = await api.post("/auth/reset-password", {
        token: resetToken,
        newPassword,
      });
      setInfoMsg(res.data?.data?.message || "Password reset successfully. Please sign in.");
      setResetToken("");
      setNewPassword("");
      setPassword("");
      setMode("login");
    } catch (err) {
      setError(err.response?.data?.error || "Password reset failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-charcoal-900 via-navy-900 to-charcoal-800 flex items-center justify-center p-4">
      <div className="w-full max-w-md animate-fade-in">
        {/* Brand */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-accent-500 shadow-lg mb-4">
            <svg className="w-8 h-8 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
            </svg>
          </div>
          <h1 className="text-3xl font-bold text-white tracking-tight">CaseGuard</h1>
          <p className="text-charcoal-300 mt-1 text-sm">Legal Evidence & Case Management</p>
        </div>

        {/* Card */}
        <div className="bg-white/5 backdrop-blur-md border border-white/10 rounded-xl2 p-8 shadow-2xl">
          {mode === "login" && (
            <>
              <h2 className="text-white font-semibold text-lg mb-1">Sign in to your account</h2>
              <p className="text-charcoal-300 text-sm mb-6">
                Access is restricted to authorized personnel. Sessions are httpOnly-cookie protected and audited.
              </p>

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-charcoal-200 mb-1.5">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    placeholder="officer@caseguard.gov"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white placeholder-charcoal-400 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500 focus:border-transparent transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="login-password" className="block text-sm font-medium text-charcoal-200">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setInfoMsg("");
                        setMode("forgot");
                      }}
                      className="text-xs text-accent-300 hover:text-accent-200"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white placeholder-charcoal-400 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500 focus:border-transparent transition-colors"
                  />
                </div>

                {infoMsg && (
                  <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-3 py-2 text-emerald-300 text-sm">
                    {infoMsg}
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-red-300 text-sm"
                  >
                    {error}
                  </div>
                )}

                <button
                  id="login-submit-btn"
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-2.5 px-4 bg-accent-500 hover:bg-accent-600 text-white font-semibold rounded-lg text-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed mt-2"
                >
                  {isLoading ? "Signing in..." : "Sign In"}
                </button>
              </form>
            </>
          )}

          {mode === "mfa" && (
            <>
              <h2 className="text-white font-semibold text-lg mb-1">Two-Factor Verification</h2>
              <p className="text-charcoal-300 text-sm mb-6">
                Enter the 6-digit TOTP code from your authenticator app for <span className="text-white font-medium">{email}</span>.
              </p>

              <form onSubmit={handleMfaSubmit} className="space-y-4">
                <div>
                  <label htmlFor="mfa-code" className="block text-sm font-medium text-charcoal-200 mb-1.5">
                    6-Digit Authenticator Code
                  </label>
                  <input
                    id="mfa-code"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="000000"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                    autoFocus
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white text-center tracking-[0.4em] font-mono text-lg placeholder-charcoal-400 focus:outline-none focus:ring-2 focus:ring-accent-500"
                  />
                </div>

                {error && (
                  <div role="alert" className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-red-300 text-sm">
                    {error}
                  </div>
                )}

                <button
                  id="mfa-verify-btn"
                  type="submit"
                  disabled={isLoading || mfaCode.length !== 6}
                  className="w-full py-2.5 px-4 bg-accent-500 hover:bg-accent-600 text-white font-semibold rounded-lg text-sm transition-colors disabled:opacity-60"
                >
                  {isLoading ? "Verifying..." : "Verify & Sign In"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setMfaToken("");
                    setMfaCode("");
                    setMode("login");
                  }}
                  className="w-full text-xs text-charcoal-300 hover:text-white py-1"
                >
                  ← Back to Sign In
                </button>
              </form>
            </>
          )}

          {mode === "forgot" && (
            <>
              <h2 className="text-white font-semibold text-lg mb-1">Reset Password</h2>
              <p className="text-charcoal-300 text-sm mb-6">
                Request a one-time password reset token, or ask an Administrator to reset your credentials.
              </p>

              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-charcoal-200 mb-1.5">
                    Account Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="officer@caseguard.gov"
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white placeholder-charcoal-400 text-sm"
                  />
                </div>

                {error && (
                  <div role="alert" className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-red-300 text-sm">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-accent-500 hover:bg-accent-600 text-white font-semibold rounded-lg text-sm"
                >
                  {submitting ? "Requesting..." : "Request Reset Token"}
                </button>

                <div className="flex justify-between text-xs text-charcoal-300 pt-1">
                  <button type="button" onClick={() => setMode("login")} className="hover:text-white">
                    ← Back to Sign In
                  </button>
                  <button type="button" onClick={() => setMode("reset")} className="text-accent-300 hover:text-accent-200">
                    Have a reset token?
                  </button>
                </div>
              </form>
            </>
          )}

          {mode === "reset" && (
            <>
              <h2 className="text-white font-semibold text-lg mb-1">Set New Password</h2>
              <p className="text-charcoal-300 text-sm mb-6">
                Enter your one-time reset token and choose a new password (min 8 characters).
              </p>

              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-charcoal-200 mb-1.5">
                    Reset Token
                  </label>
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token"
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white placeholder-charcoal-400 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-charcoal-200 mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2.5 bg-white/10 border border-white/20 rounded-lg text-white placeholder-charcoal-400 text-sm"
                  />
                </div>

                {infoMsg && (
                  <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-3 py-2 text-emerald-300 text-sm">
                    {infoMsg}
                  </div>
                )}

                {error && (
                  <div role="alert" className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-red-300 text-sm">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-accent-500 hover:bg-accent-600 text-white font-semibold rounded-lg text-sm"
                >
                  {submitting ? "Updating..." : "Reset Password"}
                </button>

                <button
                  type="button"
                  onClick={() => setMode("login")}
                  className="w-full text-xs text-charcoal-300 hover:text-white py-1"
                >
                  ← Back to Sign In
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-center text-charcoal-400 text-xs mt-6">
          © 2026 CaseGuard — Law Enforcement Use Only
        </p>
      </div>
    </div>
  );
}
