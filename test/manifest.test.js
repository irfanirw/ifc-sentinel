import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MANIFEST, rulesFor, AUTHORITIES } from '../public/js/checks/manifest.js';

test('gateway counts match the hardcoded Singapore set (Design 75 / Construction 158)', () => {
  assert.equal(rulesFor('design').length, 75);
  assert.equal(rulesFor('construction').length, 158);
});

test('authority split for the construction gateway', () => {
  const by = {};
  for (const r of rulesFor('construction')) by[r.authority] = (by[r.authority] || 0) + 1;
  assert.deepEqual(by, { BCA: 42, URA: 28, SCDF: 35, LTA: 18, NEA: 12, NPARKS: 11, PUB: 4, 'IFC-SG': 8 });
});

test('ids are unique and every row is well-formed', () => {
  const ids = new Set();
  for (const r of MANIFEST) {
    assert.ok(!ids.has(r.id), `duplicate ${r.id}`);
    ids.add(r.id);
    assert.ok(AUTHORITIES.includes(r.authority), r.id);
    assert.ok(['high', 'medium', 'low'].includes(r.priority), r.id);
    assert.ok(r.module && r.fn, r.id);
  }
});
