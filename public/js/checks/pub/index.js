// PUB — platform and crest levels against minimums (mSHD).

import { ref, collect } from '../common.js';
import { findProp, textOf } from '../../ifc/model.js';
import { groundLevel } from '../../metrics.js';
import { SEVERITY } from '../severity.js';

// absolute RL of a world-Y value: map-conversion height or site RefElevation + storey elevation
function absolute(m, y) {
  const g = groundLevel(m);
  const base = m.geo?.mapConversion?.orthogonalHeight ?? m.geo?.site?.refElevation;
  if (base == null || (base === 0 && !m.geo?.mapConversion)) return null;
  const groundElev = g.storey?.elevation ?? 0;
  return base + groundElev + (y - g.y);
}

export function platformLevel(rule, ctx) {
  const min = ctx.preset?.drainage?.minPlatformLevel;
  const out = [];
  for (const m of ctx.models) {
    const g = groundLevel(m);
    if (!g.storey) continue;
    const declared = findProp(m, g.storey.id, '*', 'PlatformLevel') || (m.site && findProp(m, m.site.id, '*', 'PlatformLevel'));
    const rl = declared && typeof declared.value === 'number' ? declared.value : absolute(m, g.y);
    if (rl == null) { out.push({ severity: SEVERITY.WARN, code: 'PLATFORM_LEVEL_UNKNOWN', label: `${m.name}: platform level not tied to SHD (no map conversion height / site RefElevation)`, elements: [ref(m, g.storey.storey || g.storey)] }); continue; }
    ctx.log(`> ${g.storey.name}: platform RL ${rl.toFixed(3)} m vs min ${min} m`, rl < min ? 'f' : 'o');
    const els = [ref(m, g.storey.storey || g.storey)];
    out.push(min == null ? { severity: SEVERITY.INFO, code: 'PLATFORM_LEVEL', label: `Platform RL ${rl.toFixed(3)} m`, elements: els }
      : rl + 1e-6 < min ? { severity: SEVERITY.FAIL, code: 'PLATFORM_BELOW_MIN', label: `Platform level RL ${rl.toFixed(3)} m below minimum ${min.toFixed(3)} m`, elements: els, value: rl, expected: min, unit: 'm' }
      : { severity: SEVERITY.PASS, code: 'PLATFORM_OK', label: `Platform level RL ${rl.toFixed(3)} m ≥ ${min.toFixed(3)} m`, elements: els, value: rl, expected: min, unit: 'm' });
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No storeys to evaluate' }];
}

export function crestLevel(rule, ctx) {
  const min = ctx.preset?.drainage?.minCrestLevel;
  const ramps = collect(ctx.models, ['IfcRamp', 'IfcRampFlight', 'IfcSlab'], { text: 'ramp|basement|crest' }).filter(({ m, el }) => {
    const b = m.bounds.get(el.id);
    return b && b.min[1] < groundLevel(m).y - 0.5; // descends below ground → basement entrance
  });
  if (!ramps.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No basement entrance ramps in model' }];
  const out = [];
  for (const { m, el } of ramps) {
    const p = findProp(m, el.id, '*', 'CrestLevel');
    const b = m.bounds.get(el.id);
    const rl = p && typeof p.value === 'number' ? p.value : absolute(m, b.max[1]);
    if (rl == null) { out.push({ severity: SEVERITY.WARN, code: 'CREST_UNKNOWN', label: `${el.name || 'Ramp'}: crest level not tied to SHD`, elements: [ref(m, el)] }); continue; }
    ctx.log(`> ${el.name || el.guid}: crest RL ${rl.toFixed(3)} m vs min ${min}`, rl < min ? 'f' : 'o');
    out.push(rl + 1e-6 < min
      ? { severity: SEVERITY.FAIL, code: 'CREST_BELOW_MIN', label: `Basement crest RL ${rl.toFixed(3)} m below ${min.toFixed(3)} m`, elements: [ref(m, el)], value: rl, expected: min, unit: 'm' }
      : { severity: SEVERITY.PASS, code: 'CREST_OK', label: `Basement crest RL ${rl.toFixed(3)} m ≥ ${min.toFixed(3)} m`, elements: [ref(m, el)], value: rl, expected: min, unit: 'm' });
  }
  return out;
}
