# FindIt — AI-Powered Lost & Found Platform

## 1. Chosen Vertical & Problem Statement

**Vertical:** Campuses, public spaces, and events.

Lost-item reports and found-item turn-ins are typically kept in disconnected spreadsheets or inboxes. **FindIt** connects lost-item reports with found-item submissions by analyzing images, descriptions, timestamps, and locations through five specialized AI agents.

---

## 2. Approach & Multi-Agent Logic

```text
Lost / Found Report (Image + Text + Location + Time)
                       │
                       ▼
               [CoordinatorAgent]
         (REPORTED -> MATCHED -> VERIFYING -> VERIFIED -> RETURNED)
          │            │             │              │
          ▼            ▼             ▼              ▼
    [IntakeAgent] [MatchingAgent] [VerificationAgent] [NotificationAgent]
    Gemini Vision  Pre-filter +    Hidden-detail Q&A   In-app Alerts
    + Keyword      0-100 Scoring   + Levenshtein/Token
    Fallback       (25/25/20/15/15) Fallback (max 3)
```

- **Category (25 pts):** Eliminates cross-category noise immediately.
- **Attributes (25 pts):** Matches color, brand, material, and distinguishing marks.
- **Text Similarity (20 pts):** Token Jaccard similarity over titles, descriptions, and summaries.
- **Location Proximity (15 pts):** Normalized campus/venue token overlap.
- **Time Proximity (15 pts):** Smooth decay across `TIME_WINDOW_HOURS` (default `336h`).

---

## 3. How It Works

1. Register or log in (or click **Try demo account**).
2. Report a lost item (`/report-lost`) or found item (`/report-found` with required photo and private `hidden_details`).
3. `IntakeAgent` extracts structured attributes; `MatchingAgent` pre-filters and scores candidates (`>= MATCH_THRESHOLD`, default `40`).
4. Claimants verify ownership on `/verify/[matchId]` using server-generated questions (max 3 attempts).
5. Once `VERIFIED`, **Arrange Handover** marks both items `RETURNED` and provides pickup instructions.

---

## 4. Tech Stack & Why It Suits Vercel + MongoDB Atlas

- **Next.js App Router + TypeScript (strict):** Server & Client Components with `nodejs` Route Handlers (`maxDuration = 30` on Gemini routes).
- **MongoDB Atlas (`mongodb` driver):** `globalThis`-cached `MongoClient` for serverless connection reuse, idempotent `ensureIndexes()`, TTL indexes on `sessions` and `rate_limits`, and `item_images` BSON `Binary` storage (no filesystem writes).
- **Google Gemini (`@google/genai`):** Multimodal vision + text with an 8-second timeout and automatic rule-based fallback.

---

## 5. Setup, Run, Test & Deploy

### Local Development
```bash
npm install
cp .env.local.example .env.local   # Fill in MONGODB_URI and GEMINI_API_KEY
npm run seed
npm run dev
```

### Offline Tests & Build
```bash
npm test
npm run lint
npm run build
```

### Deploy to Vercel (Automated)
```bash
npm install -g vercel
vercel login
cp .env.local.example .env.local   # Fill in MONGODB_URI and GEMINI_API_KEY
npm run deploy
```

**Alternative (GitHub + Vercel Dashboard):** Push to GitHub `main`, import the repo in `vercel.com`, add `MONGODB_URI`, `MONGODB_DB`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `MATCH_THRESHOLD`, and `DEMO_LOGIN_ENABLED` in **Settings -> Environment Variables**, and deploy.

**MongoDB Atlas Notes:** Create a database user, allow Network Access `0.0.0.0/0` (Vercel serverless IPs change), and use the `mongodb+srv://...` connection string.

---

## 6. Authentication, Security, Accessibility & Efficiency

- **Auth:** `crypto.scryptSync` + per-user random salt + `crypto.timingSafeEqual`, `HttpOnly` `SameSite=Lax` 7-day session cookie (SHA-256 hashed in `sessions`), `rate_limits` TTL collection (5 failures / 15 min -> `429`), `X-Requested-With: FindIt` + Origin CSRF checks.
- **Security:** `zod` validation, NoSQL operator-injection rejection (`$` / `.` keys), `hidden_details` and expected answers never returned, strict security headers in `next.config.mjs`.
- **Accessibility:** Skip link, `<h1 tabindex="-1">` focus management, `aria-live` banners, `role="progressbar"` on score bars, 44x44px touch targets, WCAG AA contrast, `prefers-reduced-motion`.
- **Efficiency:** Client-side canvas image compression (max 1024px JPEG), separate `item_images` collection, projections on list queries, `Cache-Control: private, max-age=3600` on images.

---

## 7. Assumptions & Limitations

- No email verification or password reset in this MVP.
- Matching runs synchronously after item creation (wrapped so a failure never loses the report).
- Images are stored in MongoDB `item_images` rather than external object storage.
- `DEMO_LOGIN_ENABLED=true` is enabled for quick evaluation.

---

## 8. Live Demo URL & Demo Login

- **Live Demo URL:** *Pending `npm run deploy` — paste your `https://<project>.vercel.app` URL here after deploying.*
- **Demo Account:** `demo@campus.edu` (use **Try demo account** on `/login`, or check console output from `npm run seed`).
