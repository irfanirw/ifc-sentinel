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
| Deps | `three@0.182.0`, `web-ifc@0.0.77`, `@thatopen/fragments@3.4.7`, Inter / JetBrains Mono / Material Symbols fonts |
| Module loading | `<script type="importmap">` + native ES modules — **no bundler** |
| Own modules | 39 files under `public/js/` |
| Vendoring | `scripts/vendor.js` copies/rewrites 27 files from `node_modules` → `public/vendor/` (incl. a worker-side Fragments copy, §5) |
| Parsing | web-ifc WASM in a module worker; large models via the Fragments engine (§5) |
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
   Current hash: `sha256-h1W6Owf3H02Ct2X2rjYUAvjFihxGjaFpQ1yNpTUibV8=`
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
9. **`three` is pinned at 0.182.0 and `@thatopen/fragments` at 3.4.7 — move them together, never
   silently.** Fragments needs `three >=0.182`. `scripts/vendor.js` patches the fragments importer
   (a Map lookup for a quadratic `indexOf`) and **throws if the patch point is missing** — on a
   version bump, re-check the patch and the worker-side import rewrite (§5).

---

## 3. Measured limits (use these, don't guess)

### Memory — real multiplier is ~6.8×, not ×8

| Model | File | Reported heap | of which geometry | Ratio |
|---|---|---|---|---|
| `Marina_South_Tower_A.ifc` | 0.57 MB | 9 MB | 1 MB | 15.9× |
| `Ifc4_SampleHouse.ifc` | 2.27 MB | 13 MB | 2 MB | 5.7× |
| `AdvancedProject.ifc` | 42.3 MB | 286 MB | 126 MB | **6.8×** ← representative |

- `performance.memory.jsHeapSizeLimit` measured at **971 MB** on desktop Chrome — **less
  than half** the app's memory budget (2048 MB until 2026-11-04, now **4096 MB** by request). The
  budget's 70 % warning (2.9 GB) therefore sits well above Chrome's JS heap limit — the budget
  is a ceiling for the whole tab (JS heap + geometry), not a JS-heap alarm.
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

## 5. Fragments engine — implemented (desktop), 2026-11-04

Large IFCs open through **That Open Fragments** instead of direct web-ifc tessellation. Scope is
**desktop only** — the app is designed for desktop; the phone OOM case is out of scope.

**What it is (all client-side, nothing moved to the server):**

| Piece | File | Role |
|---|---|---|
| engine choice | `actions.js` `engineFor()` | IFC ≥ **40 MB** (Settings) → Fragments; Add ▾ → *Open with Fragments engine* forces it |
| property index | `ifc/worker.js` `open({ geometry: false, file })` | same index as the web-ifc path, read from the `File` by callback, **no geometry, model closed and bytes not retained** afterwards |
| conversion | `frag/convert-worker.js` + `frag/convert.js` | `IfcImporter` in its **own** worker, file streamed by callback, worker terminated afterwards (web-ifc never shrinks its heap); `doubleSidedMaterials` on |
| rendering | `viewer.js` `addFragments()` | FragmentsModels; every element styled through the same `_desired()` decision as the web-ifc groups (colour, ghost, plan styles, isolate, select) via `highlight` / `setVisible` |
| summary | `viewer.js` `summariseFragments()` | per-element boxes (`getBoxes`) + space floor areas from space triangles → `model.bounds` / `geomArea`, so the checks run unchanged |
| picking / cut | `viewer.js` `pickAsync()` | Fragments `raycast` merged with the web-ifc raycaster; clipping is now global (`renderer.clippingPlanes`) |
| plan / section | `viewer.js` `_refreshFragSections()` | Fragments draws front faces only, so cut walls vanish — its `getSection()` edges are drawn instead |
| cache | `frag/store.js` | **IndexedDB** (OPFS needs a secure context; the private edition is plain HTTP), LRU, 2 GB cap, key = name + size + mtime + head/tail hash + `INDEX_VERSION` |
| bundle | `.ifcsfrag` | `"IFCSFRG1" \| uint32 LE \| gzip(JSON: index + summary) \| .frag`; opens **without the IFC** |
| export | `ifc/worker.js` `exportWithEdits({ file })` | re-reads the source `File`; a bundle-only model cannot export edits (says so) |

**Verified:** on the demo, all **158 checks give identical findings** on both engines (0
finding-level differences); pick, section cut, plan, edit → export, bundle round trip and cache
reopen pass under the public CSP. `AdvancedProject.ifc` (44 MB) opens in **31 s** on the VPS
(2 cores, software GL) with a page heap of **48 MB** (web-ifc path: 286 MB); `.frag` is 3.3 MB;
cached reopen **5 s**; check tallies identical to the web-ifc run.

**Corrections to the earlier spike:**
- `fragments/dist/index.mjs` is **not** self-contained: it imports bare `three`, `web-ifc` and
  `three/examples/jsm/lines/*`. On the page the importmap resolves them; **importmaps do not
  reach workers**, so `vendor.js` writes `vendor/fragments/worker-side/` with those imports
  rewritten to relative vendor paths. The Fragments *worker* (`Worker/worker.mjs`) is
  self-contained.
- three 0.182 ships as `three.module.min.js` **+** `three.core.min.js` — both are vendored.
- `FragmentsModels.load()` takes ownership of (detaches) the buffer — copy first if you need it.
- Local ids **are** IFC express ids, so our index keys carry over unchanged.

**Premise that still holds:** Fragments does not lower the peak of the *first* conversion.
The `.ifcsfrag` bundle is the convert-once path: a capable machine converts, others open the bundle.

**Known limits:** raw IFC attributes are not shown for Fragments models (the parser is released
after indexing); survey outlines are element boxes, not edges. *(Since 2026-11-05 all models share
one datum — see §5b — so mixed-engine and multi-file sessions do align.)*

**Gotcha:** `model.getBoxes()` answers in scene space (includes `model.object`'s transform);
`getItemsGeometry()` transforms are model-local. The summary undoes the former.

---

## 5b. Clash Diagnostics — implemented 2026-11-05

| Piece | File | Role |
|---|---|---|
| core | `clash/core.js` | rule sets; sort-and-sweep broad phase (overlap > tolerance on every axis); Möller tri–tri narrow phase that treats contact (coplanar, shared edge, touching vertex) as no clash; point-in-mesh for containment; exclusions (spaces, openings, doors/windows in hosts, coverings on substrate, same assembly) |
| worker | `clash/worker.js` | narrow phase off the main thread |
| engine | `clash/engine.js` | element pool from `model.bounds`, model scopes for set A / set B, triangles from either engine (`viewer.trianglesOf`), statuses in localStorage per GUID pair |
| UI | `ui/clash.js` | bottom drawer (workspace shrinks above it), locate (A amber / B blue + marker), BCF issue, CSV; report card |
| datum | `viewer.datumShift()` | **every model is placed relative to the first one loaded** (web-ifc: coordination-matrix translation; Fragments: `getCoordinationMatrix()`), so discipline models align |

**Verified:** the demo carries 5 planted clashes (pipe through two columns, duct into a column,
pipe through the facade wall, two crossing pipes) and clear runs (a pipe 300 mm above another, a
cable tray): the Node test and the browser get exactly those on web-ifc, on Fragments, and
cross-model (Fragments MEP vs web-ifc structure). The same file loaded through both engines aligns
with a 0 mm median (worst 41 mm = circle tessellation of tree crowns).

---

## 6. Open work, in priority order

1. **Subset the Material Symbols font** — 3.4 MB → tens of KB. Cheapest large win; same file
   also bloats Seequence.
2. **Memory fixes**, in order of ratio to effort:
   - **2a** drop the retained source buffer on the **web-ifc** path (the worker keeps
     `{modelID, bytes, units}` for export; the Fragments path already re-reads the `File`
     instead — do the same for web-ifc models)
   - **2e** clamp the budget to `jsHeapSizeLimit` and unify the ×8 / ×3 constants
   - **2b** geometry on demand (index everything, tessellate only the visible storey — most
     checks are metadata-only; note clash detection does need triangles)
   - **2c** `CIRCLE_SEGMENTS: 16 → 8` for large files
   - **2d** skip `IfcSpace` tessellation unless requested
3. **Device-aware budget** — `isMobile ? 400 : 4096`; the 4096 MB budget is meaningless on
   iOS, and the app should warn by device, not by file size alone.
4. **Add the missing documents** (§7).
5. **Auth** — only if the project store is ever meant to be public. It is a write endpoint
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
| Large models | Fragments (OPFS cache, `.rspfrag`) | Fragments (IndexedDB cache, `.ifcsfrag`) — vendored, CSP-clean |
| If CDN is down | app breaks | unaffected |

**The CDN choice cascades into everything else** — it's why Radar cannot have a CSP. Do not
copy it. The Fragments approach has been taken (§5). **Still worth stealing from Radar:**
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
