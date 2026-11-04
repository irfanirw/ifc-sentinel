// Copies the pinned browser dependencies from node_modules into public/vendor.
// No bundler: the app loads these as ES modules through an importmap.
//
// Fragments (@thatopen/fragments) needs two extra treatments:
//   • its main bundle imports bare "three", "web-ifc" and three's line addons — resolved
//     on the page by the importmap in index.html;
//   • importmaps do not reach Web Workers, so the IFC → .frag converter worker gets a
//     second copy whose imports are rewritten to relative vendor paths (worker-side/).
//     The page imports that same copy, so a stale cached index.html cannot break it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = path.join(ROOT, 'node_modules');
const OUT = path.join(ROOT, 'public', 'vendor');

const LINES = ['Line2', 'LineGeometry', 'LineMaterial', 'LineSegments2', 'LineSegmentsGeometry'];

const copies = [
  ['three/build/three.module.min.js', 'three/three.module.min.js'],
  ['three/build/three.core.min.js', 'three/three.core.min.js'],
  ['three/examples/jsm/controls/OrbitControls.js', 'three/addons/OrbitControls.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/addons/BufferGeometryUtils.js'],
  ...LINES.map((f) => [`three/examples/jsm/lines/${f}.js`, `three/examples/jsm/lines/${f}.js`]),
  ['web-ifc/web-ifc-api.js', 'web-ifc/web-ifc-api.js'],
  ['web-ifc/web-ifc.wasm', 'web-ifc/web-ifc.wasm'],
  ['@thatopen/fragments/dist/Worker/worker.mjs', 'fragments/worker.mjs'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', 'fonts/jbm-400.woff2'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2', 'fonts/jbm-500.woff2'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2', 'fonts/jbm-700.woff2'],
  ['@fontsource/inter/files/inter-latin-400-normal.woff2', 'fonts/inter-400.woff2'],
  ['@fontsource/inter/files/inter-latin-500-normal.woff2', 'fonts/inter-500.woff2'],
  ['@fontsource/inter/files/inter-latin-600-normal.woff2', 'fonts/inter-600.woff2'],
  ['@fontsource/inter/files/inter-latin-700-normal.woff2', 'fonts/inter-700.woff2'],
  ['material-symbols/material-symbols-outlined.woff2', 'fonts/material-symbols-outlined.woff2'],
];

const write = (to, text) => {
  const dst = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, text);
};

for (const [from, to] of copies) {
  const dst = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(NM, from), dst);
}

// The IFC importer resolves contained elements with a linear indexOf per relation, which
// is quadratic on large models. A Map lookup gives the same result (first index of the id).
const PATCH_FROM = 'const entityIndex = this.expressIDs.indexOf(relatedID);';
const PATCH_TO = 'if (this.__sentinelIdxLen !== this.expressIDs.length) { this.__sentinelIdx = new Map(); this.expressIDs.forEach((id, i) => { if (!this.__sentinelIdx.has(id)) this.__sentinelIdx.set(id, i); }); this.__sentinelIdxLen = this.expressIDs.length; } const entityIndex = this.__sentinelIdx.has(relatedID) ? this.__sentinelIdx.get(relatedID) : -1; /* ifc-sentinel patch */';
let frag = fs.readFileSync(path.join(NM, '@thatopen/fragments/dist/index.mjs'), 'utf8');
if (!frag.includes(PATCH_FROM)) throw new Error('fragments importer patch point not found — check the pinned version');
frag = frag.replace(PATCH_FROM, PATCH_TO);
write('fragments/index.mjs', frag);

// Worker-side copies: same code, bare specifiers → relative vendor paths.
const rewrite = (src, map) => src.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\2/g, (m, kw, q, spec) => (map(spec) ? `${kw}${q}${map(spec)}${q}` : m));
write('fragments/worker-side/index.mjs', rewrite(frag, (spec) => (spec === 'three' ? '../../three/three.module.min.js'
  : spec === 'web-ifc' ? '../../web-ifc/web-ifc-api.js'
    : spec.startsWith('three/examples/jsm/lines/') ? `./lines/${spec.split('/').pop()}` : null)));
for (const f of LINES) {
  const src = fs.readFileSync(path.join(NM, `three/examples/jsm/lines/${f}.js`), 'utf8');
  write(`fragments/worker-side/lines/${f}.js`, rewrite(src, (spec) => (spec === 'three' ? '../../../three/three.module.min.js' : null)));
}

console.log(`vendored ${copies.length + 2 + LINES.length} files → public/vendor`);
