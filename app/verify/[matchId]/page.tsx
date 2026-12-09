"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/src/lib/client-api";

interface Question {
  id: number;
  text: string;
}

export default function VerifyMatchPage() {
  const params = useParams<{ matchId: string }>();
  const matchId = params.matchId;
  const [status, setStatus] = useState("VERIFYING");
  const [attempts, setAttempts] = useState(0);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState("");
  const [pickupInfo, setPickupInfo] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = "FindIt — Ownership Verification";
    headingRef.current?.focus();
    if (!matchId) return;
    apiFetch<{
      status: string;
      attempts: number;
      max_attempts: number;
      questions: Question[];
    }>(`/api/matches/${encodeURIComponent(matchId)}/verify/start`, { method: "POST" })
      .then((d) => {
        setStatus(d.status);
        setAttempts(d.attempts);
        setMaxAttempts(d.max_attempts);
        setQuestions(d.questions);
      })
      .catch((e) => setError(e.message));
  }, [matchId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setFeedback("");
    setLoading(true);
    try {
      const payload = questions.map((q) => ({
        question_id: q.id,
        answer: answers[q.id] || "",
      }));
      const res = await apiFetch<{
        result: string;
        confidence: number;
        attempts: number;
        match_status: string;
        message: string;
      }>(`/api/matches/${encodeURIComponent(matchId)}/verify/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: payload }),
      });
      setAttempts(res.attempts);
      setStatus(res.match_status);
      setFeedback(
        `${res.result.toUpperCase()} (${Math.round(res.confidence * 100)}% confidence) — ${res.message}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleHandover() {
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{ match_status: string; pickup_instructions: string }>(
        `/api/matches/${encodeURIComponent(matchId)}/handover`,
        { method: "POST" }
      );
      setStatus(res.match_status);
      setPickupInfo(res.pickup_instructions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Handover failed.");
    } finally {
      setLoading(false);
    }
  }

  const locked = attempts >= maxAttempts && status !== "VERIFIED" && status !== "RETURNED";

  return (
    <section className="card" aria-labelledby="verify-heading">
      <h1 id="verify-heading" ref={headingRef} tabIndex={-1}>
        Ownership Verification
      </h1>
      <p className="field-hint">
        Status: <strong>{status}</strong> &bull; Attempts: <strong>{attempts} / {maxAttempts}</strong>
      </p>

      {error && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: "0.75rem" }}>
          {error}
        </div>
      )}
      {feedback && (
        <div className="banner banner-info" role="status" aria-live="polite" style={{ marginBottom: "0.75rem" }}>
          {feedback}
        </div>
      )}
      {pickupInfo && (
        <div className="banner banner-success" role="status" aria-live="polite" style={{ marginBottom: "0.75rem" }}>
          <strong>Pickup Instructions:</strong> {pickupInfo}
        </div>
      )}

      {locked ? (
        <div className="banner banner-error" role="alert">
          Maximum verification attempts (3 / 3) reached. Please visit the Campus Lost &amp; Found Desk with a photo ID.
        </div>
      ) : status === "VERIFIED" ? (
        <div className="row-actions">
          <button type="button" className="btn btn-primary" onClick={handleHandover} disabled={loading}>
            Arrange Handover
          </button>
        </div>
      ) : status === "RETURNED" ? (
        <p className="banner banner-success">This item has been returned.</p>
      ) : (
        <form onSubmit={handleSubmit} className="stack-list">
          {questions.map((q) => (
            <div key={q.id} className="field">
              <label htmlFor={`q-${q.id}`}>
                Q{q.id}: {q.text}
              </label>
              <input
                id={`q-${q.id}`}
                type="text"
                required
                aria-required="true"
                value={answers[q.id] || ""}
                onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
              />
            </div>
          ))}
          {questions.length > 0 && (
            <div>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? "Evaluating…" : "Submit Answers"}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
