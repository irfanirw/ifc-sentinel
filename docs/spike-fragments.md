# Spike — `@thatopen/fragments` for large models

**Status: implemented (desktop) on 2026-11-04** — see `docs/DEVELOPMENT-BRIEF.md` §5 for the
as-built design and measurements. Kept as the original investigation. Two corrections:
`fragments/dist/index.mjs` is *not* self-contained (it imports bare `three`, `web-ifc` and three's
line addons — the worker gets a rewritten copy), and the cache is IndexedDB, not OPFS (OPFS needs
a secure context, which the plain-HTTP private edition is not).

## What Fragments would buy us
Convert IFC geometry **once** into a compact binary (`.frag`), then load that instead of
re-tessellating every open. Wins: much faster repeated opens, lower resident render memory.

## What it would NOT buy us (important)
**It does not lower the peak memory of the first conversion.** Converting still requires
parsing the whole IFC with web-ifc and tessellating it — the same peak that OOMs an iPhone
on a 296 MB model. Fragments moves the *steady-state* cost, not the peak.

RSP CX Radar's own design concedes this: it gates the large-model engine behind a **size
threshold**, runs the conversion in a **background worker** (so the UI survives), caches the
result in **OPFS**, and lets you **export the converted file** so a capable machine converts
once and the phone only ever loads the result. That export path — not the in-browser
conversion — is what actually fixes the phone case.

## How the reference implementation does it
`samuelooi.github.io/rsp-cx-radar` — the only known working instance of this stack.
It is a **subsystem, not a loader swap**:

| Piece | Role |
|---|---|
| `js/frag/store.js` (~10 KB) | orchestration, OPFS cache (`CACHE_LIMIT` 2 GB, LRU), bundle encode/decode |
| `js/frag/convert-worker.js` | conversion off the main thread |
| bundle format | `"RSPFRAG1" \| uint32 LE metadata length \| gzipped JSON metadata \| .frag bytes` |
| property index | **separate** from the `.frag` — serialised via `serialiseIndex`, with an `INDEX_VERSION` and a `rulesetSignature()` so a rules change forces re-indexing |
| dual load path | small IFCs → existing web-ifc path; large/saved → `viewer.loadFragments()` |
| constraint | editing works only from the **IFC**; a `.rspfrag` does not carry it |

The separate property index is the crux: the **compliance checks need properties**, and those
are far cheaper to re-index from the IFC than to keep resident.

## Version matrix
| Package | Requires | We have |
|---|---|---|
| `@thatopen/fragments@3.4.7` (Radar) | `three >=0.182.0`, `web-ifc >=0.0.77` | three **0.158.0**, web-ifc 0.0.77 ✅ |
| `@thatopen/fragments@3.4.x` | `three >=0.182.0` | ✗ |
| `@thatopen/fragments@3.3.0` | `three >=0.175` | ✗ |
| `@thatopen/fragments@2.4.0` | **`three ^0.160.1`** | closest fit — only +2 minors |

**three must move.** Risk is *low*, not zero: the app uses only long-lived APIs
(`Vector*`, `Mesh*Material`, `BufferGeometry`, `Group`, `Raycaster`, `WebGLRenderer`) and
touches **none** of the classic breakers (`outputEncoding`, `sRGBEncoding`,
`useLegacyLights`, `physicallyCorrectLights`). But it is a 24-minor-version jump on a working
viewer.

### Good news on packaging
`@thatopen/fragments@3.4.7/dist/index.mjs` is **1.34 MB, fully self-contained** — zero bare
specifier imports, `pako`/`earcut`/`lru-cache`/`flatbuffers` inlined, no dynamic imports.
So it needs **no bundler**: one more entry in `scripts/vendor.js`. (three appears to be
inlined too — 233 `Vector3`, 141 `Matrix4` references — which needs verifying, since a second
copy of three would be a real problem for `instanceof` checks.)

## Blockers to doing it properly here
1. **Cannot be verified.** The benefit is entirely on large models; the only deployed fixture
   is `Marina_South_Tower_A.ifc` (0.57 MB). There is no way to demonstrate the improvement,
   or to catch a regression on the path that matters.
2. **Scope.** New `frag/` subsystem + worker + OPFS + bundle format + dual load path +
   property-index versioning + a three bump — against a working, deployed app.

## Recommended staging
1. **Stage 1 — de-risk the matrix** (verifiable now). Bump `three` → 0.182, add the fragments
   bundle to `vendor.js`, add `web-ifc` to the importmap if needed. Prove the existing app is
   byte-for-byte equivalent on the demo model, and that fragments loads + initialises.
2. **Stage 2 — offline conversion, off the critical path.** A separate tool/route that
   converts an IFC → `.frag` + index and downloads it. No change to the existing load path.
   This delivers the actual phone fix: convert on the VPS/Mac, ship the converted file.
3. **Stage 3 — dual load path** in the viewer: open `.frag`/bundle when present, fall back to
   the current path. Add OPFS caching and a size threshold last.

Stage 2 is the highest value per unit of risk and should come before Stage 3.

## Outcome
Implemented: three 0.182.0, vendored fragments 3.4.7, dual load path with a size threshold,
background conversion, IndexedDB cache and `.ifcsfrag` bundles (stages 1–3 together).
