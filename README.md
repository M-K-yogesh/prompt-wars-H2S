# FindIt — AI-Powered Lost & Found Platform

## 1. Chosen Vertical & Problem Statement

**Vertical:** Campuses, public spaces, and large events.

Lost-item reports and found-item turn-ins are typically logged in disconnected spreadsheets, paper binders, or separate inboxes. Matching them manually is slow, error-prone, and often fails to verify true ownership before returning valuables.

**FindIt** solves this by coordinating five specialized AI agents (`IntakeAgent`, `MatchingAgent`, `VerificationAgent`, `NotificationAgent`, and `CoordinatorAgent`) to automatically analyze lost and found submissions, compute explainable multi-factor matches, quiz claimants on confidential finder-only details, dispatch notifications, and track recovery through handover.

---

## 2. Approach & Multi-Agent Logic

### Agent Architecture

```text
Lost / Found Report (Image + Text + Location + Time)
                       │
                       ▼
               [CoordinatorAgent]
         (State Machine: REPORTED -> MATCHED -> VERIFYING -> VERIFIED -> RETURNED)
          │            │             │              │
          ▼            ▼             ▼              ▼
    [IntakeAgent] [MatchingAgent] [VerificationAgent] [NotificationAgent]
    Gemini Vision  Pre-filter +    Hidden-detail Q&A   In-app Alerts +
    + Keyword      Weighted 0-100  + Gemini / Fuzzy    Flagged Email
    Fallback       Scoring         Evaluation (max 3)
```

### Matching Score Weights (0–100)

| Factor | Weight | Why This Weight |
|---|---:|---|
| **Category** | **25%** | Two items in different categories (e.g., `electronics` vs `clothing`) are almost never the same object; high weight separates true candidates immediately. |
| **Attributes (Color / Brand / Material / Marks)** | **25%** | Visual and physical attributes extracted by `IntakeAgent` capture distinguishing traits even when users phrase titles differently. |
| **Text Similarity** | **20%** | Token overlap, containment, and sequence similarity across titles, descriptions, and summaries catch model numbers and descriptive clues. |
| **Location Proximity** | **15%** | Supports both campus/venue text overlap (e.g., `"Main Library 2nd Floor"` vs `"Main Library"`) and `lat,lng` Haversine distance. |
| **Time Proximity** | **15%** | Items are most likely found shortly after being lost; decays smoothly across the configured window (`TIME_WINDOW_HOURS`, default 336h / 14 days) with a small 6h clock-estimate grace tolerance. |

Matches are only created when the total score meets or exceeds `MATCH_THRESHOLD` (default `50.0`), and every match stores an explainable per-factor `breakdown` JSON.

---

## 3. How the Solution Works (Step-by-Step User Flow)

1. **Report Lost (`POST /api/lost`)**: An owner submits item details, last-seen location/time, contact info, and an optional photo. `IntakeAgent` extracts structured attributes and sets status to `REPORTED`.
2. **Report Found (`POST /api/found`)**: A finder submits the found item, optional photo, and private **`hidden_details`** (e.g., sticker inside case, ID card name, serial digits). `hidden_details` is stored strictly server-side and never returned in API responses.
3. **Autonomous Matching**: `CoordinatorAgent` triggers `MatchingAgent`, which cheaply pre-filters candidates by category compatibility and time window before scoring. Pairs >= threshold create `Match` records, advance status to `MATCHED`, and trigger `NotificationAgent`.
4. **Ownership Verification (`POST /api/matches/{id}/verify/start` & `/answer`)**: `VerificationAgent` generates 2–3 questions from `hidden_details` (returning questions only, never answers) and advances status to `VERIFYING`. Claimants get up to **3 attempts**. Passing advances status to `VERIFIED` with a confidence score.
5. **Handover (`POST /api/matches/{id}/handover`)**: Once `VERIFIED`, either party confirms handover, transitioning the match, lost report, and found report to `RETURNED` and notifying both parties with contact details.

---

## 4. Setup, Run, Test & Deploy Instructions

### Local Setup

```bash
python -m venv .venv
# Linux/macOS:
source .venv/bin/activate
# Windows PowerShell:
# .venv\Scripts\Activate.ps1

pip install -r requirements.txt
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env (runs in deterministic fallback mode if omitted)
```

### Seed Demo Data & Run Server

```bash
python -m scripts.seed
uvicorn app.main:app --host 0.0.0.0 --port 8080 --reload
```

Open `http://localhost:8080` in your browser.

### Run Offline Test Suite

```bash
pytest -v
```

All tests run completely offline with an isolated SQLite database and mocked/fallback AI behavior.

### Deploy to Google Cloud Run

```bash
# Build and deploy directly from source using the included Dockerfile
gcloud run deploy findit \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "GEMINI_MODEL=gemini-2.5-flash,MATCH_THRESHOLD=50.0,APP_ENV=production" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest"
```

*(Alternative: deploy the `Dockerfile` directly on Render as a Web Service on port `8080` with `GEMINI_API_KEY` and `GEMINI_MODEL` configured in Environment Variables.)*

---

## 5. Security, Accessibility & Efficiency Decisions

- **Security:**
  - Secrets read exclusively from environment variables via `pydantic-settings` (`.env` is gitignored).
  - Strict upload validation: checks declared MIME, header magic bytes, and Pillow `verify()` for JPEG/PNG/WebP only, caps size at 3 MB (`413`), strips EXIF metadata, randomizes filenames with UUID hex, and stores uploads outside `app/static/` (served via `GET /api/items/{id}/image` with path traversal protection).
  - All inputs validated and sanitized via Pydantic; SQLAlchemy ORM used exclusively (zero raw SQL).
  - `hidden_details` and `expected_answer` are omitted from all response schemas.
  - Verification rate-limited to max 3 attempts per match (`HTTP 429` once locked).
  - Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`) and configurable CORS.
  - Frontend uses DOM `.textContent` exclusively (no `innerHTML` with user data) to prevent XSS.
- **Accessibility:**
  - Semantic HTML5 landmarks (`header`, `nav`, `main`, `section`, `footer`), skip-to-content link, explicit form `<label>`s, `aria-live` status/alert regions, keyboard-navigable controls, `:focus-visible` outlines, WCAG AA color contrast, meaningful image `alt` text, mobile-first layout, and `@media (prefers-reduced-motion: reduce)`.
- **Efficiency:**
  - Cheap rule-based pre-filtering (category + time window) runs before scoring or AI calls.
  - SHA-256 `analysis_hash` caching prevents re-analyzing unchanged items with Gemini.
  - Uploaded images are resized to max 1280px and compressed on ingest.
  - Minimal Python dependencies; no frontend build pipeline.

---

## 6. UI & Accessibility

- **Ocean Teal & Warm Amber Theme:** Built with CSS variables in [app/static/styles.css](app/static/styles.css) and modular vanilla ES modules (`app/static/js/{api.js, state.js, render.js, app.js}`).
- **Screens:**
  - **Dashboard:** Hero band with derived initials avatar, 4 live KPI cards (`Active Reports`, `Matches Found`, `Ready for Handover`, `Items Reunited`), 2-column grid with `My Active Reports` (5-step `REPORTED -> MATCHED -> VERIFYING -> VERIFIED -> RETURNED` stepper) and `Recent Alerts` sidebar.
  - **My Matches:** Ranked match cards with 5-factor `role="progressbar"` breakdown bars and debounced filtering.
  - **Report Lost / Report Found:** Client-side MIME/size validation + image preview (`loading="lazy"`, explicit dimensions) and inline `aria-describedby` error messages.
  - **Verification & Notifications:** Server-driven Q&A (3-attempt limit) and live unread alerts badge.
- **Accessibility:** Skip link, `<button>` navigation with `aria-current="page"`, focus moved to section `<h1>` (`tabindex="-1"`) on view switch, `aria-live` status/error banners, WCAG AA contrast, 44x44px touch targets, and `prefers-reduced-motion` support.

---

## 7. Authentication

- **Approach:** Email + password registration/login using Python's standard-library `hashlib.scrypt` with random per-user 16-byte salts and `hmac.compare_digest` verification.
- **Sessions & CSRF:** Server-side `sessions` table storing only SHA-256 hashes of `secrets.token_urlsafe(32)` tokens, delivered in an `HttpOnly`, `SameSite=Lax`, `Path=/`, 7-day cookie (`Secure` when `APP_ENV=production`). All state-changing `/api/*` requests require `X-Requested-With: FindIt`.
- **Rate Limiting:** Maximum 5 failed login attempts per `email + IP` per 15 minutes (`HTTP 429` with `Retry-After`).
- **Demo Account:** `Try demo account` logs in as `demo@campus.edu` (disable via `DEMO_LOGIN_ENABLED=false`).
- **Assumptions & Future Work:** Email verification and password reset flows are omitted in this MVP and planned for future work.

---

## 8. Assumptions & Limitations

- **Optional Photos:** Images are optional on both lost and found reports so users without a photo can still participate; when provided, Gemini Vision enhances attribute extraction.
- **Location Matching:** Uses free-text zone/building token matching plus optional `"lat,lng"` Haversine distance rather than requiring an external geocoding API.
- **Persistence on Serverless Containers:** Default SQLite (`findit.db`) and local `./uploads` are ideal for MVP/single-instance demos; for multi-instance production Cloud Run, point `DATABASE_URL` to Cloud SQL (PostgreSQL) and persist uploads in Cloud Storage (GCS).
- **Single-Match Handover:** Completing handover marks both the lost and found item `RETURNED` so they are excluded from future matching.

---

## 9. Live Demo URL

- **Live Demo URL:** *Pending deployment — run the Cloud Run deploy command in Section 4 to generate your public `https://<service>-<hash>.a.run.app` URL.*
