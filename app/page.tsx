"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

interface StatsData {
  items_reunited: number;
  active_reports: number;
  total_matches: number;
  avg_match_confidence: number;
  median_recovery_hours: number;
}

interface FeedItem {
  id: string;
  type: "lost" | "found";
  title: string;
  description: string;
  location: string;
  category: string;
  status: string;
  event_time: string;
}

export default function HomePage() {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [filter, setFilter] = useState<"all" | "lost" | "found">("all");
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = "FindIt — Campus Recovery Hub";
    apiFetch<StatsData>("/api/stats").then(setStats).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    const q = filter === "all" ? "" : `?type=${filter}`;
    apiFetch<FeedItem[]>(`/api/feed${q}`).then(setFeed).catch((e) => setError(e.message));
  }, [filter]);

  return (
    <>
      <section className="hero-band" aria-labelledby="hero-heading">
        <div>
          <h1 id="hero-heading" className="hero-title" tabIndex={-1}>
            Multi-Agent Recovery Pipeline
          </h1>
          <p className="hero-subtitle">
            Autonomous AI agents connect lost reports with found items and verify ownership securely.
          </p>
          <div className="row-actions">
            <Link href="/report-lost" className="btn btn-secondary">
              + Report Lost Item
            </Link>
            <Link href="/report-found" className="btn btn-secondary">
              + Report Found Item
            </Link>
          </div>
        </div>
        <ol className="pipeline-steps" aria-label="Recovery pipeline steps">
          <li className="pipeline-step">1. IntakeAgent — Vision &amp; text extraction</li>
          <li className="pipeline-step">2. MatchingAgent — 5-factor 0–100 scoring</li>
          <li className="pipeline-step">3. VerificationAgent — Hidden-detail Q&amp;A</li>
          <li className="pipeline-step">4. CoordinatorAgent — Handover &amp; alerts</li>
        </ol>
      </section>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      <section className="kpi-strip" aria-label="Platform statistics">
        <article className="kpi-card">
          <span className="kpi-label">Items Reunited</span>
          <strong className="kpi-value">{stats ? stats.items_reunited : "—"}</strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Active Reports</span>
          <strong className="kpi-value">{stats ? stats.active_reports : "—"}</strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Avg Match Confidence</span>
          <strong className="kpi-value">{stats ? `${stats.avg_match_confidence}%` : "—"}</strong>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median Recovery Time</span>
          <strong className="kpi-value">{stats ? `${stats.median_recovery_hours}h` : "—"}</strong>
        </article>
      </section>

      <section className="card" aria-labelledby="feed-heading">
        <div className="item-header">
          <h2 id="feed-heading" style={{ margin: 0 }}>
            Recent Campus Reports
          </h2>
          <div className="field" style={{ minWidth: "160px" }}>
            <label htmlFor="feed-type" className="skip-link">
              Filter by report type
            </label>
            <select
              id="feed-type"
              value={filter}
              onChange={(e) => setFilter(e.target.value as "all" | "lost" | "found")}
            >
              <option value="all">All Reports</option>
              <option value="lost">Lost Only</option>
              <option value="found">Found Only</option>
            </select>
          </div>
        </div>

        <div className="stack-list">
          {feed.length === 0 ? (
            <p className="empty-state">No reports yet. Submit a lost or found item to get started.</p>
          ) : (
            feed.map((item) => (
              <article key={item.id} className="item-card">
                <div className="item-header">
                  <strong>
                    {item.title} ({item.type.toUpperCase()})
                  </strong>
                  <span className="tag">{item.status}</span>
                </div>
                <p style={{ margin: "0.25rem 0" }}>{item.description}</p>
                <small className="field-hint">
                  {item.category} &bull; {item.location} &bull;{" "}
                  {new Date(item.event_time).toLocaleString()}
                </small>
              </article>
            ))
          )}
        </div>
      </section>
    </>
  );
}
