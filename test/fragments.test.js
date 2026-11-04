import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodeBundle, decodeBundle, MAGIC, INDEX_VERSION } from '../public/js/frag/store.js';

test('.ifcsfrag bundle round trip keeps the index and the .frag bytes', async () => {
  const frag = new Uint8Array(4096).map((_, i) => (i * 31) & 255);
  const meta = { source: { name: 'a.ifc', size: 10 }, raw: { elements: [{ id: 1, guid: 'x', type: 'IfcWall' }], props: [[1, { P: { props: { A: 1 } } }]] }, summary: { bounds: [[1, { min: [0, 0, 0], max: [1, 2, 3] }]], geomArea: [] } };
  const blob = await encodeBundle(meta, frag);
  const buf = new Uint8Array(await blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(buf.subarray(0, 8)), MAGIC);
  const { meta: back, frag: fragBack } = await decodeBundle(buf.buffer);
  assert.equal(back.indexVersion, INDEX_VERSION);
  assert.deepEqual(back.raw, meta.raw);
  assert.deepEqual(back.summary, meta.summary);
  assert.deepEqual([...fragBack], [...frag]);
});

test('decodeBundle rejects other files', async () => {
  await assert.rejects(decodeBundle(new TextEncoder().encode('ISO-10303-21;').buffer), /not an IFC Sentinel Fragments bundle/);
});

test('worker-side fragments copy has no bare imports (importmaps do not reach workers)', { skip: !fs.existsSync(new URL('../public/vendor/fragments/worker-side/index.mjs', import.meta.url)) }, () => {
  const files = ['index.mjs', ...['Line2', 'LineGeometry', 'LineMaterial', 'LineSegments2', 'LineSegmentsGeometry'].map((f) => `lines/${f}.js`)];
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../public/vendor/fragments/worker-side/${f}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const specs = [...src.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(specs.length, `${f} has imports`);
    for (const s of specs) assert.match(s, /^\.\.?\//, `${f} imports bare "${s}"`);
  }
  assert.match(fs.readFileSync(new URL('../public/vendor/fragments/index.mjs', import.meta.url), 'utf8'), /ifc-sentinel patch/);
});
