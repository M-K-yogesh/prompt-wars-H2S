"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (pathname === "/login") return;
    apiFetch<{ unread_count: number }>("/api/dashboard")
      .then((d) => setUnreadCount(d.unread_count || 0))
      .catch(() => {});
  }, [pathname]);

  async function handleLogout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    router.push("/login");
    router.refresh();
  }

  const navItems = [
    { href: "/", label: "Feed & KPIs" },
    { href: "/matches", label: "My Matches" },
    { href: "/report-lost", label: "Report Lost" },
    { href: "/report-found", label: "Report Found" },
    { href: "/notifications", label: "Notifications", badge: unreadCount },
  ];

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="site-header">
        <div className="container header-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true">FI</span>
            <span>
              <span className="brand-title">FindIt</span>
              <span className="brand-subtitle">Campus Recovery Hub</span>
            </span>
          </Link>

          {pathname !== "/login" && (
            <>
              <nav className="primary-nav" aria-label="Primary navigation">
                {navItems.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`nav-link${active ? " is-active" : ""}`}
                      aria-current={active ? "page" : undefined}
                    >
                      {item.label}
                      {item.badge && item.badge > 0 ? (
                        <span className="badge">{item.badge}</span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>
              <button type="button" onClick={handleLogout} className="btn-link">
                Log out
              </button>
            </>
          )}
        </div>
      </header>

      <main id="main-content" className="container main-layout" tabIndex={-1}>
        {children}
      </main>

      <footer className="site-footer">
        <div className="container">
          <p>Powered by Next.js, MongoDB Atlas &amp; Google Gemini</p>
        </div>
      </footer>
    </>
  );
}
