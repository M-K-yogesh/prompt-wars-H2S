"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

interface BreakdownItem {
  factor: string;
  points: number;
  max: number;
  reason?: string;
}

interface MatchItem {
  id: string;
  score: number;
  status: string;
  breakdown: BreakdownItem[];
  found_item: {
    id: string;
    title: string;
    description: string;
    location: string;
    has_image: boolean;
  } | null;
}

interface DashboardReport {
  id: string;
  type: "lost" | "found";
  title: string;
  status: string;
}

export default function MatchesPage() {
  const [lostReports, setLostReports] = useState<DashboardReport[]>([]);
  const [selectedLostId, setSelectedLostId] = useState("");
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [error, setError] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = "FindIt — My Matches";
    headingRef.current?.focus();
    apiFetch<{ reports: DashboardReport[] }>("/api/dashboard")
      .then((d) => {
        const lost = d.reports.filter((r) => r.type === "lost");
        setLostReports(lost);
        if (lost.length > 0) setSelectedLostId(lost[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!selectedLostId) return;
    apiFetch<MatchItem[]>(`/api/matches?lostId=${encodeURIComponent(selectedLostId)}`)
      .then(setMatches)
      .catch((e) => setError(e.message));
  }, [selectedLostId]);

  return (
    <section className="card" aria-labelledby="matches-heading">
      <h1 id="matches-heading" ref={headingRef} tabIndex={-1}>
        My Matches
      </h1>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {lostReports.length === 0 ? (
        <p className="empty-state">
          You have no lost reports yet. <Link href="/report-lost">Report a lost item</Link>.
        </p>
      ) : (
        <>
          <div className="field" style={{ maxWidth: "360px", marginBottom: "1rem" }}>
            <label htmlFor="select-lost">Select lost report</label>
            <select
              id="select-lost"
              value={selectedLostId}
              onChange={(e) => setSelectedLostId(e.target.value)}
            >
              {lostReports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title} ({r.status})
                </option>
              ))}
            </select>
          </div>

          <div className="stack-list">
            {matches.length === 0 ? (
              <p className="empty-state">No matches above threshold yet for this report.</p>
            ) : (
              matches.map((m) => (
                <article key={m.id} className="match-card">
                  <div className="item-header">
                    <strong>
                      Match #{m.id.slice(-6)} — {Math.round(m.score)} / 100
                    </strong>
                    <span className="tag">{m.status}</span>
                  </div>

                  {m.found_item && (
                    <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start", flexWrap: "wrap" }}>
                      {m.found_item.has_image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/items/${m.found_item.id}/image`}
                          alt={`Photo of ${m.found_item.title}`}
                          className="thumb-box"
                          loading="lazy"
                          width={120}
                          height={90}
                        />
                      ) : (
                        <div className="thumb-box" aria-hidden="true">
                          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#4338ca" strokeWidth="1.5">
                            <rect x="3" y="5" width="18" height="14" rx="2" />
                            <circle cx="8.5" cy="10.5" r="1.5" />
                            <path d="M21 15l-5-5L5 19" />
                          </svg>
                        </div>
                      )}
                      <div>
                        <p style={{ margin: "0 0 0.25rem", fontWeight: 700 }}>{m.found_item.title}</p>
                        <p style={{ margin: "0 0 0.25rem" }}>{m.found_item.description}</p>
                        <small className="field-hint">Location: {m.found_item.location}</small>
                      </div>
                    </div>
                  )}

                  <div className="breakdown-grid">
                    {m.breakdown.map((b) => {
                      const pct = Math.round((b.points / b.max) * 100);
                      return (
                        <div key={b.factor} className="factor-row">
                          <div className="factor-label">
                            <span>{b.factor}</span>
                            <span>
                              {b.points} / {b.max}
                            </span>
                          </div>
                          <div
                            className="progress-track"
                            role="progressbar"
                            aria-label={`${b.factor} score`}
                            aria-valuemin={0}
                            aria-valuemax={b.max}
                            aria-valuenow={b.points}
                          >
                            <div className="progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="row-actions">
                    <Link href={`/verify/${m.id}`} className="btn btn-primary">
                      {m.status === "VERIFIED" ? "Arrange Handover" : "Verify Ownership"}
                    </Link>
                  </div>
                </article>
              ))
            )}
          </div>
        </>
      )}
    </section>
  );
}
