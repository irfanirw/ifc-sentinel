# IFC Sentinel

Client-side IFC takeoff + Singapore (CORENET X) compliance checker, served from the
Hermes VPS over Tailscale only. Built from *Build Spec — IFC Sentinel (VPS)* and
*UI Design Reference — IFC Sentinel* in the Obsidian vault.

**Open:** <http://100.120.4.71:8790/> (tailnet only) · demo: <http://100.120.4.71:8790/?demo>

The browser does all the IFC work (web-ifc WASM in a Web Worker + three.js; large models
through That Open Fragments — see below). The VPS
only serves static files plus a thin API: a git-backed project store, the shared value
presets and read-only share links. Models never leave the device.

## Run / deploy

```bash
npm install          # three 0.158.0, web-ifc 0.0.77, fonts, icons (dev deps, vendored)
npm run vendor       # copy browser deps into public/vendor/
npm test             # unit + demo-model regression tests (node --test)
node scripts/make-demo.js   # regenerate public/samples/Marina_South_Tower_A.ifc
```

Runs as a **user systemd service**, same pattern as Marginalia:

```
~/.config/systemd/user/ifc-sentinel.service
  HOST=100.120.4.71 PORT=8790 STORE=~/ifc-sentinel-store  node server.js
systemctl --user restart ifc-sentinel
journalctl --user -u ifc-sentinel -f
```

It binds to the Tailscale address only; ufw already restricts inbound traffic to
`tailscale0`, so the public IP can't reach it (AC-8). No auth (personal use) — add
Tailscale ACLs before sharing the tailnet.

`~/ifc-sentinel-store` is a git repo: `projects/*.json`, `shares/*.json`,
`presets/value-presets.json`. Every save is a commit (`git log` = project history).

## Fragments engine (large models)

IFCs at or above **40 MB** (Settings → *Fragments engine from*) — or any file via
**Add ▾ → Open with Fragments engine** — open through That Open Fragments:

1. properties are indexed by the web-ifc worker **without geometry** (the parser is released after);
2. geometry is converted to `.frag` in a separate worker (terminated afterwards);
3. Fragments draws it; element bounds and space areas are summarised from it, so all checks,
   takeoff, issues and the report work unchanged.

The result is cached in the browser (IndexedDB, 2 GB LRU — *Add ▾ → Fragments cache*) so the
same file reopens without converting, and **Add ▾ → Save as Fragments bundle** writes a
`.ifcsfrag` that opens later without the IFC (drag it in, or *Open Fragments bundle*). Exporting
edited IFC needs the source `.ifc` in the session.

## Clash Diagnostics

Rail → **Clash Diagnostics** opens a drawer under the 3D view. Pick a rule set (MEP vs
Structure, MEP vs MEP, Structure vs Architecture, Furniture vs Walls & Columns, All vs All) or
custom IFC classes; with several models loaded, set A and set B can come from different files
(e.g. MEP model vs structure model). Detection runs in the browser on either engine:

- broad phase — element bounding boxes, overlapping by more than the tolerance (default 10 mm) on every axis;
- narrow phase — triangle–triangle intersection in a worker (touching faces and shared edges are
  contact, not clashes), plus point-in-mesh for one element wholly inside another;
- excluded — spaces, openings, site/geographic elements, doors/windows in their host walls,
  coverings on their substrate, and parts of the same assembly.

Click a clash to isolate both elements (A amber, B blue) with a marker at the clash; set a status
(New / Active / Reviewed / Approved / Resolved, remembered per GUID pair), raise a BCF issue, or
export CSV. Open clashes are summarised in the Readiness Report.

All loaded models share one datum (the first model's origin), so discipline models of the same
building line up across both engines.

## Layout

```
server.js                      static + gzip + SPA fallback + /api (projects, presets, share, health)
public/index.html, css/        shell + Material-3 dark tokens (amber primary)
public/js/app.js               boot, header, rail, sheets, drag-drop, memory, share view
public/js/actions.js           workflows: intake, selection, runs, colouring, edits, issues, projects
public/js/state.js             state + event bus
public/js/ifc/worker.js        web-ifc in a worker: geometry stream, psets/quantities, spatial tree, units, georef, export-with-edits
public/js/ifc/engine.js        worker RPC
public/js/ifc/model.js         index + property lookups
public/js/viewer.js            three.js viewport: colouring, ghost/hidden, section cut, plan view, outlines, picking, snapshots
public/js/metrics.js           takeoff metrics (GFA/SGFA/quantum/parking/refuse/coverage/landscape) + explain-your-zero
public/js/model-id.js          content identity (256 smallest GUID hashes)
public/js/project.js           project file format v1 + migration
public/js/bcf/                 BCF 2.1 export / 2.1+3.0 import, zip
public/js/frag/                Fragments: converter worker, IndexedDB cache, .ifcsfrag bundles
public/js/clash/               clash detection: core (broad/narrow phase, rules), worker, engine
public/js/checks/manifest.js   the hardcoded Singapore rule set (Design 75 / Construction 158)
public/js/checks/registry.js   static MANIFEST + lazy load()
public/js/checks/runner.js     sequential runner, progress, abort
public/js/checks/severity.js   pass · info · warn · fail + worstOf()
public/js/checks/<module>/     ifc-values · georef · ura · bca · scdf · lta · nea · nparks · pub · space-geometry · gateway
public/js/ui/                  lpanel (queries/takeoff) · viewer-ui · inspector · compliance · issues · report
scripts/make-demo.js           synthetic IFC4 / IFC-SG demo model with deliberate defects
```

## Spec coverage

| Area | REQs | Notes |
|---|---|---|
| Intake | 1–4 | multi-file, drag-drop anywhere, per-file progress, memory budget bar (warns at 70 / 90 %), stray-geometry (> 1 km) warning, parse errors surfaced |
| Viewer | 5–9 | fit, collapse, section cut (click a face; flip/remove), plan view per storey (drafting styles), IfcSpaces, survey outlines, show all, view context normal/ghost/hidden, colour by severity / query / component with legend (click rows to hide/show), pick → inspector |
| Queries | 10–14 | gateway → authority → priority tiers, only-present toggle, free-text filter, component chips (shift-click to add), solo, per-component property queries with coverage colouring |
| Compliance | 15–21 | 158 hardcoded rules (8 authorities), plugin manifest + lazy modules, progress + abort, one severity vocabulary, findings → 3D, selection persisted, preset inputs |
| Dashboard | 22–26 | GFA vs SGFA with verified / unverified / excluded subtotals, by-use quantum, parking, refuse, coverage, landscape; every metric shows its predicate + source and explains a zero; level segmentation |
| Edits | 27–28 | edit/add properties in the inspector (applied in memory; checks see them), edits bar, discard, export IFC patch (new psets/properties created when missing) |
| Issues | 29–31 | BCF 2.1 export / 2.1 + 3.0 import, author persisted, issue from viewport or from a finding (snapshot + linked GUIDs + bot comment), comments, restore viewpoint |
| Projects | 32–34 | project file v1 (+ migration), content identity, recognises renamed re-exports, warns when same-named file has different content, re-applies recorded edits |
| Report | 35 | Readiness report: verdict, by-authority bars, integrity hash, takeoff, blocking failures, QP declaration + signature pad; print → PDF (also declaration-only print) |
| VPS layer | 36–38 | git project store with history/rollback, team presets editable in-app (committed), share links (`/?share=<id>`) |

Design open questions, as built: **Q1** one responsive codebase (phone stacks the panes);
**Q2** Clash Diagnostics is built; IDS Specifications is on the rail but marked P2; the console
terminal is live (`` ` `` key); **Q3** the HUD strip stays on phones and scrolls sideways.

## Caveats

- The checks are **screening aids**. Geometric checks (setbacks, travel distance, overlaps,
  corridor widths) use plan bounding boxes; thresholds come from `value-presets.json` and are
  indicative. The QP stays responsible for the statutory interpretation. The `basis` on each
  rule names the governing document, not a clause number.
- Plain HTTP on the tailnet is not a "secure context", so `crypto.randomUUID`, `crypto.subtle`
  and the async clipboard are polyfilled (`js/util/compat.js`). No service worker / offline mode.
- The web-ifc legacy trio (`web-ifc-three`) was not used: the worker streams meshes from
  web-ifc directly (finer control over per-element colouring and spaces). three is 0.182.0
  (required by `@thatopen/fragments` 3.4.7); web-ifc is 0.0.77 (the spec's 0.0.36 predates
  IFC4.3 support).
