// Copies the pinned browser dependencies from node_modules into public/vendor.
// No bundler: the app loads these as ES modules through an importmap.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = path.join(ROOT, 'node_modules');
const OUT = path.join(ROOT, 'public', 'vendor');

const copies = [
  ['three/build/three.module.min.js', 'three/three.module.min.js'],
  ['three/examples/jsm/controls/OrbitControls.js', 'three/addons/OrbitControls.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/addons/BufferGeometryUtils.js'],
  ['web-ifc/web-ifc-api.js', 'web-ifc/web-ifc-api.js'],
  ['web-ifc/web-ifc.wasm', 'web-ifc/web-ifc.wasm'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', 'fonts/jbm-400.woff2'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2', 'fonts/jbm-500.woff2'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2', 'fonts/jbm-700.woff2'],
  ['@fontsource/inter/files/inter-latin-400-normal.woff2', 'fonts/inter-400.woff2'],
  ['@fontsource/inter/files/inter-latin-500-normal.woff2', 'fonts/inter-500.woff2'],
  ['@fontsource/inter/files/inter-latin-600-normal.woff2', 'fonts/inter-600.woff2'],
  ['@fontsource/inter/files/inter-latin-700-normal.woff2', 'fonts/inter-700.woff2'],
  ['material-symbols/material-symbols-outlined.woff2', 'fonts/material-symbols-outlined.woff2'],
];

for (const [from, to] of copies) {
  const dst = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(NM, from), dst);
}
console.log(`vendored ${copies.length} files → public/vendor`);
