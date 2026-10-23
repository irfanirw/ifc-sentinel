// Dev harness: parse an IFC with the worker code, then run the whole gateway.
import fs from 'node:fs';
import { parseIfc } from './node-worker.js';
const { rulesFor } = await import('../../public/js/checks/manifest.js');
const { runChecks } = await import('../../public/js/checks/runner.js');
const presets = JSON.parse(fs.readFileSync('public/data/value-presets.json', 'utf8'));
const preset = { file: 'data/value-presets.json', ...presets.presets[presets.active] };

const file = process.argv[2];
const gateway = process.argv[3] || 'construction';
const m = await parseIfc(file);
const { results, ms } = await runChecks(rulesFor(gateway), { models: [m], preset, gateway });
const tally = { pass: 0, info: 0, warn: 0, fail: 0 };
const errors = [];
for (const r of results.values()) { tally[r.severity]++; if (r.error) errors.push(`${r.checkId}: ${r.error}`); }
console.log(file, gateway, `${results.size} checks in ${ms} ms`, tally);
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
if (process.argv.includes('-v')) for (const r of results.values()) console.log(r.severity.padEnd(4), r.checkId.padEnd(30), r.findings.map((f) => `[${f.severity}] ${f.label}`).join(' | '));
const { computeMetrics } = await import('../../public/js/metrics.js');
const met = computeMetrics([m], preset);
console.log('metrics', { gfa: met.gfa.value, sgfa: met.sgfa.value, nfa: met.nfa.value.toFixed(1), parking: met.parking.value, refuse: met.refuse.value, coverage: met.coverage.value.toFixed(1), landscape: met.landscape.value.toFixed(1) }, 'strays', m.strays.length);
