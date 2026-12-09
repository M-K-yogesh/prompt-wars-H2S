"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiFetch, compressImageToJpeg } from "@/src/lib/client-api";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 2 * 1024 * 1024;

export function ReportForm({ type }: { type: "lost" | "found" }) {
  const isFound = type === "found";
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [hiddenDetails, setHiddenDetails] = useState("");
  const [location, setLocation] = useState("");
  const [eventTime, setEventTime] = useState(() => new Date().toISOString().slice(0, 16));
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [imageError, setImageError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ id: string; status: string; matches: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = isFound ? "FindIt — Report Found Item" : "FindIt — Report Lost Item";
    headingRef.current?.focus();
  }, [isFound]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setImageError("");
    setPreviewUrl("");
    setImageFile(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED.has(file.type)) {
      setImageError("Only JPEG, PNG, or WebP images are allowed.");
      return;
    }
    try {
      const compressed = await compressImageToJpeg(file);
      if (compressed.size > MAX_BYTES) {
        setImageError("Image must be 2 MB or smaller.");
        return;
      }
      setImageFile(compressed);
      setPreviewUrl(URL.createObjectURL(compressed));
    } catch {
      setImageError("Could not process image.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setResult(null);
    setLoading(true);
    try {
      const fd = new FormData();
      fd.set("title", title);
      if (category) fd.set("category", category);
      fd.set("description", description);
      fd.set("location", location);
      fd.set("event_time", new Date(eventTime).toISOString());
      if (isFound) fd.set("hidden_details", hiddenDetails);
      if (imageFile) fd.set("image", imageFile);

      const data = await apiFetch<{ item: { id: string; status: string }; matches: unknown[] }>(
        isFound ? "/api/found" : "/api/lost",
        { method: "POST", body: fd }
      );
      setResult({ id: data.item.id, status: data.item.status, matches: data.matches.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card" aria-labelledby="report-heading">
      <h1 id="report-heading" ref={headingRef} tabIndex={-1}>
        {isFound ? "Report a Found Item" : "Report a Lost Item"}
      </h1>

      {error && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: "0.75rem" }}>
          {error}
        </div>
      )}
      {result && (
        <div className="banner banner-success" role="status" aria-live="polite" style={{ marginBottom: "0.75rem" }}>
          Report #{result.id} saved ({result.status}). Automatic matches found: {result.matches}.{" "}
          <Link href="/matches">View My Matches</Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="form-grid">
        <div className="field">
          <label htmlFor="rep-title">Item title *</label>
          <input id="rep-title" type="text" required aria-required="true" minLength={2} maxLength={150}
            value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="field">
          <label htmlFor="rep-cat">Category *</label>
          <select id="rep-cat" required aria-required="true" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Select category…</option>
            <option value="electronics">Electronics</option>
            <option value="wallet">Wallet</option>
            <option value="keys">Keys</option>
            <option value="bag">Bag</option>
            <option value="clothing">Clothing</option>
            <option value="accessories">Accessories</option>
            <option value="documents">Documents</option>
            <option value="bottle">Bottle</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div className="field field-full">
          <label htmlFor="rep-desc">Description *</label>
          <textarea id="rep-desc" required aria-required="true" minLength={5} maxLength={2000}
            value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        {isFound && (
          <div className="field field-full">
            <label htmlFor="rep-hidden">Hidden verification details (private) *</label>
            <textarea id="rep-hidden" required aria-required="true" minLength={3} maxLength={1000}
              aria-describedby="hidden-help"
              value={hiddenDetails} onChange={(e) => setHiddenDetails(e.target.value)} />
            <small id="hidden-help" className="field-hint">
              Never shown publicly. Used only to generate ownership questions.
            </small>
          </div>
        )}

        <div className="field">
          <label htmlFor="rep-loc">{isFound ? "Found location *" : "Last seen location *"}</label>
          <input id="rep-loc" type="text" required aria-required="true" minLength={2} maxLength={200}
            value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>

        <div className="field">
          <label htmlFor="rep-time">{isFound ? "Date & time found *" : "Date & time lost *"}</label>
          <input id="rep-time" type="datetime-local" required aria-required="true"
            value={eventTime} onChange={(e) => setEventTime(e.target.value)} />
        </div>

        <div className="field field-full">
          <label htmlFor="rep-img">
            Item photo {isFound ? "*" : "(optional)"} (JPEG/PNG/WebP, max 2 MB)
          </label>
          <input id="rep-img" type="file" required={isFound} aria-required={isFound}
            accept="image/jpeg,image/png,image/webp" aria-describedby="img-err" onChange={handleFileChange} />
          {imageError && <span id="img-err" className="field-error" role="alert">{imageError}</span>}
          {previewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt={`Preview of ${title || "uploaded item"}`} className="thumb-box" />
          )}
        </div>

        <div className="field field-full">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? "Analyzing & Matching…" : isFound ? "Submit Found Report" : "Submit Lost Report"}
          </button>
        </div>
      </form>
    </section>
  );
}
