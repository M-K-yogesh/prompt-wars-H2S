#!/usr/bin/env bash
set -euo pipefail

if [ ! -f .env.local ]; then
  echo "ERROR: .env.local is missing. Run: cp .env.local.example .env.local and fill in MONGODB_URI and GEMINI_API_KEY."
  exit 1
fi

set -a
source .env.local
set +a

if [ -z "${MONGODB_URI:-}" ] || [[ "$MONGODB_URI" == *"<username>"* ]]; then
  echo "ERROR: MONGODB_URI in .env.local is missing or still has placeholder values."
  exit 1
fi

if [ -z "${GEMINI_API_KEY:-}" ] || [[ "$GEMINI_API_KEY" == *"<your-gemini-api-key>"* ]]; then
  echo "ERROR: GEMINI_API_KEY in .env.local is missing or still has placeholder values."
  exit 1
fi

npm ci
npm run lint
npm test
npm run build
npm run seed

if ! npx --yes vercel --version >/dev/null 2>&1; then
  echo "ERROR: Vercel CLI unavailable. Run: npm install -g vercel && vercel login"
  exit 1
fi

if [ ! -f .vercel/project.json ]; then
  npx vercel link --yes
fi

push_env() {
  local name="$1"
  local val="$2"
  local target="$3"
  printf "%s" "$val" | npx vercel env add "$name" "$target" --force >/dev/null 2>&1 || true
}

for target in production preview development; do
  push_env "MONGODB_URI" "$MONGODB_URI" "$target"
  push_env "MONGODB_DB" "${MONGODB_DB:-findit}" "$target"
  push_env "GEMINI_API_KEY" "$GEMINI_API_KEY" "$target"
  push_env "GEMINI_MODEL" "${GEMINI_MODEL:-gemini-2.0-flash}" "$target"
  push_env "MATCH_THRESHOLD" "${MATCH_THRESHOLD:-40}" "$target"
  push_env "DEMO_LOGIN_ENABLED" "${DEMO_LOGIN_ENABLED:-true}" "$target"
done

npx vercel --prod --yes
