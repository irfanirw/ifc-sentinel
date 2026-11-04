# IFC Sentinel

Browser IFC compliance checker + quantity takeoff for Singapore, with rules hardcoded to
BCA / URA / SCDF / LTA / NEA / NPARKS / PUB / IFC-SG (CORENET X).

**Read `docs/DEVELOPMENT-BRIEF.md` in full before starting work.** It carries the as-built
architecture, the measured limits, the Fragments findings and the open work in priority
order. This file is the short version — the rules that must never be broken.

## Non-negotiables

1. **Everything is client-side.** Parsing (web-ifc WASM in a module worker), the compliance
   engine, takeoff, the 3D viewer and reports. `server.js` provides only the private
   project store, share links, presets and a health check. **Never move work to the server.**
2. **Never expose `/api/*` publicly.** `/api/projects` is a write endpoint with **no auth**.
   The public build uploads `public/` only and must stay static.
3. **`public/vendor/` is gitignored and generated.** Never commit it; never deploy without
   running `node scripts/build.js`, or the site silently loses three.js and web-ifc.
4. **Touching the importmap in `index.html` means regenerating its `sha256-…` in
   `public/_headers`.** A stale hash = blank page. Keep `'wasm-unsafe-eval'` in `script-src`
   or web-ifc's WebAssembly is blocked.
5. **`/js/*` and `/css/*` stay `no-cache`.** The filenames carry no content hash, so a
   `max-age` means users keep old code for up to an hour after a deploy.
6. **API clients must check `content-type`, not just `r.ok`.** Cloudflare Pages serves
   `index.html` with **status 200** for unknown paths.
7. **Never `git add -f` an `.ifc`.** Only the 565 KB demo sample is tracked.
8. **`three` 0.182.0 and `@thatopen/fragments` 3.4.7 are pinned together — never bump either
   silently.** `scripts/vendor.js` patches the fragments importer and rewrites a worker-side
   copy's imports (importmaps don't reach workers); it throws if the patch point moves.
   See the Fragments section of `docs/DEVELOPMENT-BRIEF.md`.
9. **Commit before claiming anything is done.**

## Commands

    npm test                      # must pass before any commit
    node scripts/build.js         # vendor deps + stamp public/version.json
    scripts/deploy.sh "message"   # commit → build → upload → print verify command

## Definition of done — per change

    [ ] npm test green; new behaviour covered by a test
    [ ] no console errors or warnings on load
    [ ] renders at 390px AND 1440px
    [ ] empty / loading / error states all rendered
    [ ] works with /api absent — degrades, never crashes
    [ ] committed, message names the change
    [ ] deployed + version.json commit matches git rev-parse --short HEAD

## Verifying a deploy

    npm test
    scripts/deploy.sh "…"
    curl -s https://ifc-sentinel.pages.dev/version.json   # must equal: git rev-parse --short HEAD

Then load the live URL **in a real browser** — a CSP error returns **200 with a blank page**
and `curl` will not catch it. "Load demo model" should read **9 MB** and show ~20 `Ifc*`
types (`IfcColumn(108)`, `IfcSpace(107)`, …). The console must be empty.

## Docs

- `docs/DEVELOPMENT-BRIEF.md` — the working brief. **Read this first.**
- `docs/spike-fragments.md` — the original Fragments feasibility spike (now implemented; see the brief §5)
- `DEPLOY.md` — Cloudflare Pages setup, the update loop, rollback

The PRD, Build Spec and UI Design Reference are **not** in this repo — they live in the
Obsidian vault under `02 Projects/IFC Sentinel/`.

Live: https://ifc-sentinel.pages.dev · Private: http://100.120.4.71:8790 (Tailscale only)
