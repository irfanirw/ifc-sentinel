#!/usr/bin/env bash
# Deploy IFC Sentinel to Cloudflare Pages (direct upload — no GitHub needed).
#
#   scripts/deploy.sh "What changed"
#
# Commits outstanding work, runs the local build (vendors three/web-ifc/fonts into
# public/vendor and stamps public/version.json with the commit), then uploads.
#
# One-time: ~/.cloudflare/credentials (chmod 600) with
#   CLOUDFLARE_API_TOKEN=...   # Account · Cloudflare Pages: Edit + Account Settings: Read
#   CLOUDFLARE_ACCOUNT_ID=...
set -euo pipefail
cd "$(dirname "$0")/.."                 # → repo root
PROJECT="${PROJECT:-ifc-sentinel}"
BRANCH="${BRANCH:-main}"
DIST="public"
DOMAIN="${DOMAIN:-ifc-sentinel.pages.dev}"
MSG="${1:-Update IFC Sentinel}"

if [ -f "$HOME/.cloudflare/credentials" ]; then
  set -a; . "$HOME/.cloudflare/credentials"; set +a
fi
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN in ~/.cloudflare/credentials}"
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID in ~/.cloudflare/credentials}"

# 1. Commit outstanding work so version.json can't point at the wrong revision.
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  # Safety net: never commit generated or oversized artefacts.
  if git diff --cached --name-only | grep -qE '^node_modules/|^public/vendor/|\.ifc$'; then
    echo "refusing to commit — generated/oversized paths staged:" >&2
    git diff --cached --name-only | grep -E '^node_modules/|^public/vendor/|\.ifc$' >&2
    exit 1
  fi
  git -c user.email=deploy@ifc-sentinel.local -c user.name="IFC Sentinel Deploy" \
      commit -q -m "$MSG"
  echo "committed $(git rev-parse --short HEAD)"
fi

# 2. Build: vendor browser deps + stamp the commit (see scripts/build.js).
node scripts/build.js

# 3. Create the project on first run; a no-op (error swallowed) if it already exists.
wrangler pages project create "$PROJECT" --production-branch "$BRANCH" >/dev/null 2>&1 || true

# 4. Upload.
wrangler pages deploy "$DIST" \
  --project-name "$PROJECT" \
  --branch "$BRANCH" \
  --commit-hash "$(git rev-parse HEAD)" \
  --commit-message "$MSG" \
  --commit-dirty=true

echo
echo "live commit: $(git rev-parse --short HEAD)"
echo "verify:      curl -s https://$DOMAIN/version.json"
