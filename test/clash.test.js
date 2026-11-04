import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triTri, candidates, narrowPair, ruleById, customRule, excludedPair } from '../public/js/clash/core.js';
import { clashItems } from '../public/js/clash/engine.js';

const tri = (...v) => new Float32Array(v);

test('triangle–triangle: crossing, separate, touching (coplanar) and shared-edge cases', () => {
  const A = tri(0, 0, 0, 2, 0, 0, 0, 2, 0);                  // in z = 0
  assert.equal(triTri(A, 0, tri(0.5, 0.5, -1, 0.5, 0.5, 1, 1.5, 0.2, 0), 0), true);   // pierces A
  assert.equal(triTri(A, 0, tri(0, 0, 1, 2, 0, 1, 0, 2, 1), 0), false);               // parallel, apart
  assert.equal(triTri(A, 0, tri(0.2, 0.2, 0, 1, 0.2, 0, 0.2, 1, 0), 0), false);       // coplanar touching
  assert.equal(triTri(A, 0, tri(0, 0, 0, 2, 0, 0, 0, 0, 2), 0), false);               // shares an edge only
});

test('hosted and assembly pairs are excluded; custom rules match StandardCase', () => {
  assert.ok(excludedPair({ type: 'IfcDoor', model: 'm' }, { type: 'IfcWallStandardCase', model: 'm' }));
  assert.ok(excludedPair({ type: 'IfcStairFlight', model: 'm', id: 2, parent: 1, parentSpatial: false }, { type: 'IfcStair', model: 'm', id: 1 }));
  assert.ok(!excludedPair({ type: 'IfcPipeSegment', model: 'm' }, { type: 'IfcColumn', model: 'm' }));
  const r = customRule('IfcWall', 'IfcBeam');
  assert.ok(r.a.test('IfcWallStandardCase') && !r.a.test('IfcWallType'));
});

test('demo model: exactly the planted clashes, nothing else', { timeout: 120000 }, async () => {
  const { parseIfc } = await import('../scripts/dev/node-worker.js');
  const m = await parseIfc(new URL('../public/samples/Marina_South_Tower_A.ifc', import.meta.url).pathname, { triangles: true });
  const items = clashItems([m]);
  const run = (rule) => {
    const c = candidates(items, (it) => rule.a.test(it.type), (it) => rule.b.test(it.type), 0.01);
    return c.map((p) => ({ p, r: narrowPair(m.tris.get(p.a.id), m.tris.get(p.b.id), p) })).filter((x) => x.r)
      .map(({ p }) => `${m.byId.get(p.a.id).name} × ${m.byId.get(p.b.id).type}`).sort();
  };
  const mepStruct = run(ruleById('mep-structure'));
  assert.equal(mepStruct.length, 4, mepStruct.join('\n'));
  assert.equal(mepStruct.filter((s) => s.startsWith('CHW Pipe L03-01') && s.endsWith('IfcColumn')).length, 2);
  assert.ok(mepStruct.some((s) => s.startsWith('Supply Air Duct L04-01') && s.endsWith('IfcColumn')));
  assert.ok(mepStruct.some((s) => s.startsWith('Condensate Pipe L02-01') && s.endsWith('IfcWall')));
  const mepMep = run(ruleById('mep-mep'));
  assert.equal(mepMep.length, 1, mepMep.join('\n'));
  assert.ok(/Sprinkler Main L05-01|Domestic Water L05-02/.test(mepMep[0]));
});
