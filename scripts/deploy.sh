#!/usr/bin/env bash
# Push IFC Sentinel → GitHub. Cloudflare Pages picks it up and deploys automatically.
#
#   scripts/deploy.sh "Short message describing the change"
#
# After the push, verify what is actually live:
#   curl -s https://<your-site>.pages.dev/version.json
# and compare its "commit" to `git rev-parse --short HEAD`.
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTE="${REMOTE:-github-ifc}"     # ~/.ssh/config alias for the deploy key
BRANCH="${BRANCH:-main}"
MSG="${1:-Update IFC Sentinel}"

git add -A

# Safety net: never ship generated or oversized paths.
if git diff --cached --name-only | grep -qE '^(node_modules/|public/vendor/|samples/.*\.ifc$)|\.ifc$'; then
  echo "refusing to deploy — generated/large paths staged:" >&2
  git diff --cached --name-only | grep -E '^(node_modules/|public/vendor/|samples/)|\.ifc$' >&2
  exit 1
fi

if git diff --cached --quiet; then
  echo "nothing to deploy — working tree matches HEAD"
  exit 0
fi

git commit -q -m "$MSG"
git push "$REMOTE" "$BRANCH"
echo "pushed $(git rev-parse --short HEAD) → Cloudflare Pages builds in ~1-2 min"
