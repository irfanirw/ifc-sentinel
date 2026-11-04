<!--
Mirror of the Obsidian note "Development Brief — IFC Sentinel (Claude Code)".
Source of truth: ObsidianVault / 02 Projects / IFC Sentinel /.
Regenerate with: node scripts/sync-brief.mjs
The PRD, Build Spec and UI Design Reference live alongside it in the same vault folder.
-->

> **Note:** this is a mirror of a vault note. Sibling documents referenced inline — the PRD,
> Build Spec and UI Design Reference — are **not** in this repo; they are in the Obsidian
> vault under `02 Projects/IFC Sentinel/`.

# 🤖 Development Brief — **IFC Sentinel**

> **Feed this note whole to Claude Code.** It is the working brief for the project as it
> actually exists today, not as it was originally specified. It carries the architecture as
> built, the hard rules that have already cost real debugging time, the measured limits, the
> deploy loop, and the open work in priority order.
>
> Companions: PRD — RSP CX Takeoff (reconstructed) · Build Spec — IFC Sentinel (VPS) ·
> UI Design Reference — IFC Sentinel

---

## 0. What this project is

A **browser-based IFC compliance checker and quantity takeoff** for Singapore. Compliance
rules are **hardcoded to the SG authorities** (BCA, URA, SCDF, LTA, NEA, NPARKS, PUB,
IFC-SG / CORENET X). The interface deliberately mirrors the tool this replicates, with a
different identity and a handful of intentional differences.

**The single most important architectural fact:**

> **100% of the real work happens in the browser.** Parsing (web-ifc WASM inside a module
> worker), the compliance engine, takeoff, the 3D viewer, issues/BCF and reports are all
> client-side. `server.js` contributes **only** the project store, share links, presets and
> a health check.

**Never move work to the server.** The client-side property is what makes the public
deployment cheap, private (models never leave the device) and safe.

### Two editions

| | Public | Private |
|---|---|---|
| URL | `https://ifc-sentinel.pages.dev` | `http://100.120.4.71:8790` (Tailscale only) |
| Host | Cloudflare Pages (static) | VPS, bare `node server.js` |
| Project store | ❌ none — degrades to offline | ✅ git-backed, on the VPS |
| Share links / presets | presets ✅ (static JSON) · share ❌ | ✅ |
| Purpose | anyone, read-only tool | the full working edition |

---

## 1. Architecture as built (verified)

| | |
|---|---|
| Deps | `three@0.158.0`, `web-ifc@0.0.77`, Inter / JetBrains Mono / Material Symbols fonts |
| Module loading | `<script type="importmap">` + native ES modules — **no bundler** |
| Own modules | 36 files under `public/js/` |
| Vendoring | `scripts/vendor.js` copies 13 files from `node_modules` → `public/vendor/` |
| Parsing | web-ifc WASM in a module worker |
| `SharedArrayBuffer` | **not used** → **no COOP/COEP headers needed** (do not add them) |
| Storage | git-backed store on the VPS (private) · nothing on the public build |

### Repo layout
```
/home/ubuntu/ifc-sentinel/
├── public/                 # the entire shipped app
│   ├── index.html          # contains the importmap  ⚠️ see rule 3
│   ├── _headers            # CSP + cache policy
│   ├── js/                 # 36 modules
│   ├── css/
│   ├── vendor/             # GENERATED — gitignored, never commit
│   ├── data/value-presets.json   # static file, NOT an API
│   └── samples/            # only Marina_South_Tower_A.ifc is tracked
├── scripts/{build.js,vendor.js,deploy.sh}
├── test/
├── docs/
├── server.js               # private edition only
└── package.json
```

### Commands
```bash
npm test                        # must pass before any commit
node scripts/build.js           # vendor deps + stamp public/version.json
scripts/deploy.sh "message"     # commit → build → create project → upload → print verify cmd
```

---

## 2. 🔴 Hard rules

Each one exists because it has **already** caused a real defect. They are not style
preferences.

1. **Never expose `/api/*` publicly.** `/api/projects` is a **write endpoint with no
   authentication**. It stays on Tailscale. The public build is static-only.
2. **`public/vendor/` is gitignored and generated.** Never commit it, and never deploy
   without running `scripts/build.js` first — the site silently loses three.js and web-ifc
   and breaks in the browser.
3. **If you edit the importmap in `index.html`, regenerate the CSP hash in
   `public/_headers`.** A stale `sha256-…` means a **blank page** with a CSP violation.
   Current hash: `sha256-tz7CYWa3zG2A00AgKON99J9AXEBCPjvxVQ+rTfN+m2Q=`
4. **`script-src` must keep `'wasm-unsafe-eval'`** or web-ifc's WebAssembly is blocked.
5. **`/js/*` and `/css/*` must stay `no-cache`**, never `max-age`. Filenames carry no
   content hash, so a `max-age` means users keep old code for up to an hour after a deploy.
6. **Commit before claiming something is done.** No uncommitted work at handoff.
7. **Never `git add -f` an `.ifc`.** `samples/*.ifc` is ignored except the 565 KB demo;
   `AdvancedProject.ifc` is 44 MB and must never enter the repo.
8. **The public build must degrade gracefully, not crash.** Cloudflare Pages answers unknown
   paths with `index.html` **and status 200**, so a bare `r.json()` dies with
   `Unexpected token '<'`. API clients must **check `content-type`**, not just `r.ok`, and
   surface a human sentence.
9. **`three` is pinned at 0.158.0 deliberately.** `@thatopen/fragments` needs `>=0.182`, so
   any Fragments work forces a bump — do not change it silently. See §5.

---

## 3. Measured limits (use these, don't guess)

### Memory — real multiplier is ~6.8×, not ×8

| Model | File | Reported heap | of which geometry | Ratio |
|---|---|---|---|---|
| `Marina_South_Tower_A.ifc` | 0.57 MB | 9 MB | 1 MB | 15.9× |
| `Ifc4_SampleHouse.ifc` | 2.27 MB | 13 MB | 2 MB | 5.7× |
| `AdvancedProject.ifc` | 42.3 MB | 286 MB | 126 MB | **6.8×** ← representative |

- `performance.memory.jsHeapSizeLimit` measured at **971 MB** on desktop Chrome — **less
  than half** the app's 2048 MB budget. The budget is therefore not a false alarm.
- The live ticker falls back to **×3** when `performance.memory` is unavailable
  (Safari/Firefox), which **under-reports by ~2.7×**.
- **iPhone ceiling: a few hundred MB per tab → ~40–70 MB of IFC is the practical max.**
  A 44 MB model is already borderline; a 296 MB model will OOM before finishing.

### Size — 13 MB total, and one font is 3.4 MB of it

| Asset | Size | Note |
|---|---|---|
| `vendor/web-ifc/web-ifc-api.js` | **5.9 MB** raw / 497 KB gzip | the unminified build |
| `vendor/fonts/material-symbols-outlined.woff2` | **3.4 MB** | the **complete** icon font, for ~40 glyphs |
| everything else | ~2 MB | |

**Subsetting that font is the single cheapest big win in the project.**

---

## 4. The deploy loop

**Public (Cloudflare Pages, wrangler direct upload — no GitHub, no CI):**
```bash
scripts/deploy.sh "Describe the change"
```
The script commits outstanding work, runs the build, creates the Pages project if missing,
uploads (**changed files only** — a small change is ~1s), and prints the verify command.

**Always verify — never assume:**
```bash
curl -s https://ifc-sentinel.pages.dev/version.json   # { "commit": "…" }
git rev-parse --short HEAD                            # must match
```
`version.json` is stamped by the build, is gitignored, and is served `no-store` so the check
cannot lie.

**Rollback:** Cloudflare → Workers & Pages → `ifc-sentinel` → Deployments → Rollback.

### Cache policy (in `public/_headers`)
```
/version.json   no-store                                 # the check must not lie
/js/*  /css/*   no-cache                                 # un-hashed → must revalidate
/vendor/*       public, max-age=31536000, immutable
```

### CSP
`default-src 'none'` plus an explicit allow-list. The app has **no inline styles, no inline
event handlers and no third-party origins**, so the policy needs exactly **one** hash — the
inline importmap — plus `'wasm-unsafe-eval'`. `.wasm` serves as `application/wasm`.

---

## 5. Fragments — findings and the corrected premise

Investigated, **not implemented**. Full write-up: `docs/spike-fragments.md` in the repo.

**The premise most people start from is wrong:**

> Fragments does **not** lower the peak memory of the **first** conversion. Converting still
> parses the whole IFC and tessellates it — the same peak that OOMs an iPhone. Fragments
> moves the *steady-state* cost (fast reopens, lower resident render memory), not the peak.

The reference implementation (`samuelooi.github.io/rsp-cx-radar`) concedes this in its own
design: a **size threshold**, conversion in a **background worker**, an **OPFS** cache, and —
critically — an **export path** so a capable machine converts once and the phone only ever
loads the result. **That export path is the real fix, not loader integration.**

**It is a subsystem, not a loader swap:**

| Piece | Role |
|---|---|
| `frag/store.js` (~10 KB) | orchestration, OPFS cache (2 GB LRU), bundle encode/decode |
| `frag/convert-worker.js` | conversion off the main thread |
| bundle format | `"RSPFRAG1" \| uint32 LE \| gzipped JSON metadata \| .frag bytes` |
| **property index** | **separate** from the `.frag` — `INDEX_VERSION` + `rulesetSignature()` |
| dual load path | small IFCs → current path; large/saved → `viewer.loadFragments()` |
| constraint | editing needs the original IFC; a `.rspfrag` does not carry it |

The separate property index is the crux: **the compliance checks run on properties**, and
those are cheaper to re-index from the IFC than to keep resident.

### Version matrix
| Package | Requires | We have |
|---|---|---|
| `@thatopen/fragments@3.4.7` (Radar) | `three >=0.182.0`, `web-ifc >=0.0.77` | three **0.158.0** ✗ |
| `@thatopen/fragments@3.3.0` | `three >=0.175` | ✗ |
| `@thatopen/fragments@2.4.0` | **`three ^0.160.1`** | closest fit (+2 minors) |

Good news: `fragments@3.4.7/dist/index.mjs` is **1.34 MB fully self-contained** — zero bare
specifier imports, `pako`/`earcut`/`lru-cache`/`flatbuffers` inlined, no dynamic imports. So
it needs **no bundler** — one more line in `scripts/vendor.js`. (Verify whether three is
inlined too; a second copy of three would break `instanceof` checks.)

### Recommended staging
1. **Stage 2 first — offline conversion, off the critical path.** A separate tool/route that
   converts IFC → `.frag` + index and downloads it. **No change to the existing load path.**
   Highest value, lowest risk, and it is the piece that actually fixes the phone.
2. **Stage 1 — de-risk the matrix.** Bump three, vendor the bundle, prove the app is
   unchanged on the demo model.
3. **Stage 3 — dual load path** + OPFS + threshold in the viewer. Last: riskiest, and it
   depends on 1 and 2 existing.

---

## 6. Open work, in priority order

1. **Subset the Material Symbols font** — 3.4 MB → tens of KB. Cheapest large win; same file
   also bloats Seequence.
2. **Fragments Stage 2** — the offline converter (§5).
3. **Memory fixes**, in order of ratio to effort:
   - **2a** drop the retained source buffer (`public/js/ifc/worker.js:184` keeps
     `{modelID, bytes, units}` for the export-edited-IFC path at `:472`; ~296 MB held
     permanently — make it lazy above a threshold)
   - **2e** clamp the budget to `jsHeapSizeLimit` and unify the ×8 / ×3 constants
   - **2b** geometry on demand (index everything, tessellate only the visible storey — most
     checks are metadata-only)
   - **2c** `CIRCLE_SEGMENTS: 16 → 8` for large files
   - **2d** skip `IfcSpace` tessellation unless requested
4. **Device-aware budget** — `isMobile ? 400 : 4096`; the 2048 MB budget is meaningless on
   iOS, and the app should warn by device, not by file size alone.
5. **Add the missing documents** (§7).
6. **Auth** — only if the project store is ever meant to be public. It is a write endpoint
   with none today, so it cannot be exposed as-is.

---

## 7. Documents this project is missing

**In place as of 2026-11-04:** `CLAUDE.md` at the repo root (the non-negotiable rules, read
automatically every session) and `docs/DEVELOPMENT-BRIEF.md` — a mirror of this note, kept in
sync by `node scripts/sync-brief.mjs`.

Still missing — each maps to a defect class that has already occurred:

| Missing | Prevents |
|---|---|
| `docs/API.md` | undocumented endpoints, no auth, inconsistent error shapes → the HTML-vs-JSON crash |
| `docs/NFR.md` | size / memory / browser-matrix / a11y budgets drifting unnoticed |
| `docs/DOD.md` | "works on my screen" shipping — the stale-cache and layout bugs |
| test plan + golden fixtures | regressions in MSPDI round-trip and compliance check values |
| `docs/GLOSSARY.md` | domain terms misread (WBS, float, CORENET X, GFA/SGFA, IfcSpace) |
| `docs/adr/` | decisions re-litigated (e.g. why client-side parsing; why the two editions) |

**Also copy this brief's companions into `<repo>/docs/`.** They currently live only in the
vault, so anything pointed at the repo alone sees none of the original thinking.

---

## 8. What to learn from RSP CX Radar

Same code lineage (shared module names: `bcf/`, `checks/`, `geo/`, `ifc-edit/`, `model-id.js`,
`report/`, `viewer.js`, `util/dom.js`) — opposite deployment philosophy.

| | **RSP CX Radar** | **IFC Sentinel** |
|---|---|---|
| Host | GitHub Pages | Cloudflare Pages |
| Deps | **unpkg CDN at runtime** (a hard dependency) | **vendored at build time** |
| Strict CSP possible | ❌ no — the host can't set headers | ✅ yes |
| Security headers | none | full |
| Caching control | fixed `max-age=600` | full `_headers` |
| Verify live revision | ❌ no marker | ✅ `version.json` |
| Project store | localStorage only | localStorage **+ private server store** |
| If CDN is down | app breaks | unaffected |

**The CDN choice cascades into everything else** — it's why Radar cannot have a CSP. Do not
copy it. **What is worth stealing from Radar:** the Fragments approach (§5), plus
`dashboard.js`, `guide/` (onboarding), `feedback/`, `measure.js` and `model-tree.js` — feature
areas IFC Sentinel has none of.

---

## 9. Definition of Done — per change, not per project

```
[ ] npm test green; new behaviour covered by a test
[ ] no console errors or warnings on load
[ ] renders at 390px AND 1440px   (both previous layout bugs were mobile-only)
[ ] empty / loading / error states all rendered   (caught the raw-parse-error bug)
[ ] works with /api absent — public build degrades, never crashes
[ ] committed with a message naming the change
[ ] deployed + `version.json` commit verified against local HEAD
```

## 10. How to verify a change (not optional)

1. `npm test`
2. `scripts/deploy.sh "…"`
3. `curl -s https://ifc-sentinel.pages.dev/version.json` → **must equal** `git rev-parse --short HEAD`
4. **Load the live URL in a real browser** and confirm it renders — a CSP error returns
   **200 with a blank page**, and `curl` will not catch it
5. Click **Load demo model** and confirm the parse: the counter should read **9 MB** and the
   component list should show ~20 `Ifc*` types (`IfcColumn(108)`, `IfcSpace(107)`, …)
6. Console must be **empty** — 0 messages, 0 errors

---

## Related
- PRD — RSP CX Takeoff (reconstructed)
- Build Spec — IFC Sentinel (VPS)
- UI Design Reference — IFC Sentinel
- Projects
