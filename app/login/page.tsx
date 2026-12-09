"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expiredNotice, setExpiredNotice] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("expired") === "1") {
      setExpiredNotice(true);
    }
  }, []);

  useEffect(() => {
    document.title = mode === "login" ? "FindIt — Log in" : "FindIt — Create account";
    headingRef.current?.focus();
  }, [mode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "register") {
        await apiFetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, email, password }),
        });
      } else {
        await apiFetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDemo() {
    setError("");
    setLoading(true);
    try {
      await apiFetch("/api/auth/demo", { method: "POST" });
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="auth-shell" aria-labelledby="auth-heading">
      <div className="auth-card">
        <div className="auth-benefits" aria-hidden="true">
          <div>
            <div className="brand">
              <span className="brand-mark">FI</span>
              <div>
                <span className="brand-title">FindIt</span>
                <span className="brand-subtitle" style={{ color: "#e0e7ff" }}>
                  Campus Recovery Hub
                </span>
              </div>
            </div>
          </div>
          <ul style={{ margin: 0, paddingLeft: "1.25rem", display: "grid", gap: "0.75rem" }}>
            <li>AI-matched in seconds</li>
            <li>Ownership verified securely</li>
            <li>Alerts when it&apos;s found</li>
          </ul>
        </div>

        <div className="auth-form-pane">
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={`auth-tab${mode === "login" ? " is-active" : ""}`}
              onClick={() => { setMode("login"); setError(""); }}
            >
              Log in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={`auth-tab${mode === "register" ? " is-active" : ""}`}
              onClick={() => { setMode("register"); setError(""); }}
            >
              Create account
            </button>
          </div>

          <h1 id="auth-heading" ref={headingRef} tabIndex={-1}>
            {mode === "login" ? "Log in to FindIt" : "Create your account"}
          </h1>

          {expiredNotice && (
            <div className="banner banner-error" role="alert" style={{ marginBottom: "0.75rem" }}>
              Your session expired. Please log in again.
            </div>
          )}

          {error && (
            <div className="banner banner-error" role="alert" style={{ marginBottom: "0.75rem" }}>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="stack-list">
            {mode === "register" && (
              <div className="field">
                <label htmlFor="auth-name">Full name</label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  aria-required="true"
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="auth-email">Email</label>
              <input
                id="auth-email"
                type="email"
                required
                aria-required="true"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
              />
            </div>

            <div className="field">
              <label htmlFor="auth-password">Password</label>
              <div className="password-wrap">
                <input
                  id="auth-password"
                  type={showPw ? "text" : "password"}
                  required
                  aria-required="true"
                  minLength={8}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  aria-describedby="pw-rules"
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-pressed={showPw}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw((v) => !v)}
                >
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
              <small id="pw-rules" className="field-hint">
                Minimum 8 characters (max 128).
              </small>
            </div>

            <div className="row-actions">
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleDemo} disabled={loading}>
                Try demo account
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
