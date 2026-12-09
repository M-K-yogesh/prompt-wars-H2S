"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

interface NotificationItem {
  id: string;
  message: string;
  read: boolean;
  created_at: string;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [error, setError] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  async function load() {
    try {
      const data = await apiFetch<NotificationItem[]>("/api/notifications");
      setItems(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load notifications.");
    }
  }

  useEffect(() => {
    document.title = "FindIt — Notifications";
    headingRef.current?.focus();
    load();
  }, []);

  async function markRead(id: string) {
    try {
      await apiFetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to mark read.");
    }
  }

  return (
    <section className="card" aria-labelledby="notif-heading">
      <h1 id="notif-heading" ref={headingRef} tabIndex={-1}>
        Notifications
      </h1>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      <div className="stack-list" aria-live="polite">
        {items.length === 0 ? (
          <p className="empty-state">No notifications yet.</p>
        ) : (
          items.map((n) => (
            <article key={n.id} className={`notif-card${n.read ? "" : " notif-unread"}`}>
              <div className="item-header">
                <strong>{n.read ? "Read" : "Unread"}</strong>
                <small className="field-hint">{new Date(n.created_at).toLocaleString()}</small>
              </div>
              <p style={{ margin: "0.25rem 0" }}>{n.message}</p>
              {!n.read && (
                <button type="button" className="btn btn-secondary" onClick={() => markRead(n.id)}>
                  Mark Read
                </button>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
