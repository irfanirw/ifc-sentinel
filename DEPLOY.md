# Deploying IFC Sentinel publicly

Static, client-side deploy. The IFC parsing, compliance checks, takeoff, viewer and reports
all run **in the browser** — the server in `server.js` is only needed for the private
Tailscale edition (project store, share links, preset writes).

The app **degrades gracefully** without `/api`: `vpsHealth()` fails, the status chip reads
*"VPS API unreachable — working offline"*, and everything else keeps working.
`public/data/value-presets.json` is a plain static file, so presets load fine.

---

## One-time setup

### 1. GitHub repo
Create an empty repo (e.g. `irfanirw/ifc-sentinel`), then add the deploy key from
`~/.ssh/ifc_sentinel_deploy.pub`:

> repo → **Settings → Deploy keys → Add deploy key** → tick **Allow write access**

Add the `~/.ssh/config` alias (already written on the VPS):

```
Host github-ifc
  HostName github.com
  User git
  IdentityFile ~/.ssh/ifc_sentinel_deploy
  IdentitiesOnly yes
```

Point the repo at it:

```bash
cd ~/ifc-sentinel
git remote add origin git@github-ifc:irfanirw/ifc-sentinel.git
git push -u origin main
```

### 2. Cloudflare Pages
**Workers & Pages → Create → Pages → Connect to Git** → pick the repo, then:

| Setting | Value |
|---|---|
| Framework preset | **None** |
| Build command | `npm install --include=dev && node scripts/build.js` |
| Build output directory | `public` |
| Node version | 18 or 20 (env var `NODE_VERSION=20`) |

`--include=dev` matters: `three`, `web-ifc` and the fonts are **devDependencies** vendored
by `scripts/vendor.js`, and Pages sets `NODE_ENV=production` by default which would skip them.

Result: `https://<project>.pages.dev`. Add a custom domain later — TLS is automatic.

---

## Updating (the whole point)

```bash
cd ~/ifc-sentinel
scripts/deploy.sh "Describe the change"
```

That commits + pushes; Cloudflare Pages rebuilds and deploys in ~1–2 minutes.

### Verify what's actually live
The build stamps `public/version.json` with the commit:

```bash
curl -s https://<project>.pages.dev/version.json
# { "commit": "70f0f22", "built": "…" }
git rev-parse --short HEAD   # must match
```

### Rollback
Cloudflare Pages → Deployments → pick a previous one → **Rollback**. Or:
`git revert <sha> && git push`.

---

## GitHub Pages (second static host)

`.github/workflows/pages.yml` builds (`npm ci --include=dev` → `node scripts/build.js` →
`npm test`) and publishes `public/` to **https://irfanirw.github.io/ifc-sentinel/** on every
push to `main` (or manually: Actions → *Deploy to GitHub Pages* → Run workflow).

One-time: repo **Settings → Pages → Build and deployment → Source: GitHub Actions**
(it is currently "Deploy from a branch", which renders the README through Jekyll).

Notes:
- The site lives under a subpath, so all asset URLs in `index.html`, `css/fonts.css`, the
  manifest, `fetch()`es and the web-ifc wasm path are **relative**. `test/static-paths.test.js`
  enforces that; it also checks the `_headers` CSP hash matches the importmap.
- GitHub Pages **ignores `_headers`**: no CSP, no `no-cache` rules (it sends `max-age=600`),
  so a deploy can take ~10 min to reach returning visitors. Cloudflare stays the hardened host.
- There is no `/api`: on `*.github.io` the app skips the health probe and runs offline.
- Verify: `curl -s https://irfanirw.github.io/ifc-sentinel/version.json` → commit = `git rev-parse --short HEAD`.

---

## Headers & caching
`public/_headers` is read by Cloudflare Pages at deploy time. It sets:
- a **strict CSP** — `default-src 'none'` plus an explicit allow-list. It needs exactly one
  inline hash (the importmap in `index.html`). **If you edit that importmap, regenerate it** —
  the command is in the comment at the top of `_headers`.
- `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`
- long-lived caching for `/vendor/*` and `/css/*`, revalidate for `/js/*`

No `COOP`/`COEP` needed — the app doesn't use `SharedArrayBuffer`.

---

## Not deployed publicly (by design)
`server.js` + `/api/*` stay on the VPS behind Tailscale. `/api/projects` is a **write
endpoint with no authentication** — do not expose it. Keep the Tailscale instance as the
private "full" edition.
