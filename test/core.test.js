import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { worstOf } from '../public/js/checks/severity.js';
import { identityOf, similarity, matchIdentity, fnv1a } from '../public/js/model-id.js';
import { migrate } from '../public/js/project.js';
import { zip, unzip } from '../public/js/bcf/zip.js';
import { sha256Hex, uuid } from '../public/js/util/compat.js';

test('worstOf picks the most severe', () => {
  assert.equal(worstOf(['pass', 'info']), 'info');
  assert.equal(worstOf([{ severity: 'warn' }, { severity: 'fail' }, { severity: 'pass' }]), 'fail');
  assert.equal(worstOf([]), null);
});

const fakeModel = (guids, project = 'P1') => ({ project: { guid: project }, elements: guids.map((g, i) => ({ id: i, guid: g, type: i < 3 ? 'IfcBuildingStorey' : 'IfcWall' })) });
const guids = (n, prefix) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(18, '0')}`);

test('identity: same content → identical, partial overlap → revision, unrelated → different', () => {
  const a = identityOf(fakeModel(guids(2000, 'AAAA')));
  const same = identityOf(fakeModel(guids(2000, 'AAAA')));
  const rev = identityOf(fakeModel([...guids(1700, 'AAAA'), ...guids(300, 'BBBB')]));
  const other = identityOf(fakeModel(guids(2000, 'CCCC'), 'P2'));
  assert.equal(similarity(a, same), 1);
  assert.equal(matchIdentity(a, same).verdict, 'identical');
  assert.equal(matchIdentity(a, rev).verdict, 'revision');
  assert.equal(matchIdentity(a, other).verdict, 'different');
  assert.equal(a.sketch.length, 256 * 8);
  assert.equal(fnv1a('abc'), 0x1a47e90b);
});

test('project migration is tolerant of v0 files and future versions', () => {
  const v0 = migrate({ name: 'Old', files: ['a.ifc'], checks: ['bca-setback'] });
  assert.equal(v0.version, 1);
  assert.equal(v0.project.name, 'Old');
  assert.deepEqual(v0.files, [{ name: 'a.ifc' }]);
  const future = migrate({ format: 'ifc-sentinel-project', version: 9, project: { name: 'F' } });
  assert.ok(future.warnings.length);
  assert.throws(() => migrate({ format: 'other' }));
});

test('zip round trip (stored) for BCF packages', async () => {
  const blob = zip([{ name: 'bcf.version', data: '<Version VersionId="2.1"/>' }, { name: 't/markup.bcf', data: new Uint8Array([1, 2, 3, 250]) }]);
  const files = await unzip(await blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(files.get('bcf.version')), '<Version VersionId="2.1"/>');
  assert.deepEqual([...files.get('t/markup.bcf')], [1, 2, 3, 250]);
});

test('sha256 + uuid helpers', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('demo model: construction gateway regression snapshot', { timeout: 120000 }, async () => {
  const { parseIfc } = await import('../scripts/dev/node-worker.js');
  const { rulesFor } = await import('../public/js/checks/manifest.js');
  const { runChecks } = await import('../public/js/checks/runner.js');
  const { computeMetrics } = await import('../public/js/metrics.js');
  const doc = JSON.parse(fs.readFileSync(new URL('../public/data/value-presets.json', import.meta.url)));
  const preset = { file: 'data/value-presets.json', ...doc.presets[doc.active] };
  const m = await parseIfc(new URL('../public/samples/Marina_South_Tower_A.ifc', import.meta.url).pathname);
  const { results } = await runChecks(rulesFor('construction'), { models: [m], preset, gateway: 'construction' });
  assert.equal(results.size, 158);
  const errors = [...results.values()].filter((r) => r.error);
  assert.deepEqual(errors.map((r) => `${r.checkId}: ${r.error}`), []);
  const sev = (id) => results.get(id).severity;
  // deliberate defects in the demo
  assert.equal(sev('bca-setback'), 'fail');
  const sb = results.get('bca-setback').findings.find((f) => f.code === 'SETBACK_BELOW_MIN');
  assert.ok(Math.abs(sb.value - 2.1) < 0.01 && sb.expected === 3);
  for (const id of ['bca-door-clear-width', 'bca-corridor-width', 'bca-stair-riser', 'bca-railing-height', 'lta-ramp-gradient', 'pub-crest-level', 'scdf-exit-door-width', 'scdf-door-self-closing', 'lta-lot-dimensions']) assert.equal(sev(id), 'fail', id);
  for (const id of ['ura-georef-mapconversion', 'ura-georef-crs', 'ura-georef-latlon', 'ura-gfa-quantum', 'ura-site-coverage', 'ifcsg-guid-unique', 'ifcsg-schema', 'scdf-exit-stairs', 'nparks-landscape-replacement']) assert.equal(sev(id), 'pass', id);
  assert.equal(sev('lta-turning-radius'), 'warn');
  const met = computeMetrics([m], preset);
  assert.ok(Math.abs(met.gfa.value - 7 * 39.5 * 41.5) < 0.5, `GFA ${met.gfa.value}`);
  assert.ok(Math.abs(met.sgfa.value - 9 * 39.5 * 41.5) < 0.5, `SGFA ${met.sgfa.value}`);
  assert.equal(met.parking.value, 20);
});
