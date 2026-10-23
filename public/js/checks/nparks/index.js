// NParks — landscape replacement, green verge, sky-rise greenery.

import { ref, spaceKind, isGfaSpace, plural } from '../common.js';
import { findProp } from '../../ifc/model.js';
import { planDims, storeyLevels } from '../../metrics.js';
import { SEVERITY } from '../severity.js';

export function landscapeArea(rule, ctx) {
  const met = ctx.metrics();
  const plot = met.coverage.plotArea;
  const ratio = ctx.preset?.landscapeReplacementMin;
  const land = met.landscape.value;
  const els = met.landscape.items.map(({ m, el }) => ref(m, el));
  if (!plot || ratio == null) return [{ severity: SEVERITY.INFO, code: 'LANDSCAPE_MEASURED', label: `Landscape area ${land.toFixed(1)} m² (no plot area / ratio to compare)`, elements: els }];
  const need = plot * ratio;
  ctx.log(`> Landscape ${land.toFixed(1)} m² vs required ${need.toFixed(1)} m² (${(ratio * 100).toFixed(0)}% of ${plot} m² plot)`);
  if (!els.length) return [{ severity: SEVERITY.FAIL, code: 'LANDSCAPE_MISSING', label: 'No landscape areas modelled', detail: met.landscape.explainZero?.text, value: 0, expected: need, unit: 'm²' }];
  return [land + 1e-6 < need
    ? { severity: SEVERITY.FAIL, code: 'LANDSCAPE_SHORTFALL', label: `Landscape ${land.toFixed(1)} m² < ${need.toFixed(1)} m² replacement area`, elements: els, value: land, expected: need, unit: 'm²' }
    : { severity: SEVERITY.PASS, code: 'LANDSCAPE_OK', label: `Landscape ${land.toFixed(1)} m² ≥ ${need.toFixed(1)} m² replacement area`, elements: els, value: land, expected: need, unit: 'm²' }];
}

export function greenVerge(rule, ctx) {
  const need = ctx.preset?.greenVergeMinWidth ?? 2.0;
  const out = [];
  for (const m of ctx.models) {
    const p = m.site && (findProp(m, m.site.id, ['SGPset_Site', 'Pset_SiteCommon'], 'GreenVergeWidth'));
    const verges = (m.byType.get('IfcSpace') || []).filter((s) => /verge/i.test(`${s.name} ${s.longName}`));
    const geoVerges = (m.byType.get('IfcGeographicElement') || []).filter((s) => /verge/i.test(`${s.name} ${s.longName} ${s.objectType}`));
    const all = [...verges, ...geoVerges];
    let w = p && typeof p.value === 'number' ? (p.value > 50 ? p.value / 1000 : p.value) : null;
    if (w == null && all.length) w = Math.min(...all.map((s) => planDims(m, s)?.[0] ?? Infinity));
    if (w == null || !Number.isFinite(w)) { out.push({ severity: SEVERITY.WARN, code: 'VERGE_UNDECLARED', label: `${m.name}: green verge not modelled or declared`, elements: m.site ? [ref(m, m.site)] : [] }); continue; }
    const els = [...(m.site ? [ref(m, m.site)] : []), ...all.map((s) => ref(m, s))];
    ctx.log(`> Green verge width ${w.toFixed(2)} m (min ${need} m)`, w < need ? 'f' : 'o');
    out.push(w + 1e-6 < need
      ? { severity: SEVERITY.FAIL, code: 'VERGE_NARROW', label: `Green verge ${w.toFixed(2)} m < ${need.toFixed(2)} m`, elements: els, value: w, expected: need, unit: 'm' }
      : { severity: SEVERITY.PASS, code: 'VERGE_COMPLIANT', label: `Continuous planting verge width ≥ ${need.toFixed(1)} m satisfied (${w.toFixed(2)} m)`, elements: els, value: w, expected: need, unit: 'm' });
  }
  return out;
}

export function rooftop(rule, ctx) {
  const found = [];
  for (const m of ctx.models) {
    const lv = storeyLevels(m);
    const top = new Set(lv.slice(-2).map((l) => l.id));
    for (const el of m.byType.get('IfcSpace') || []) {
      if (isGfaSpace(m, el)) continue;
      if ((spaceKind(m, el, 'planter') || spaceKind(m, el, 'roof')) && (top.has(el.storey) || spaceKind(m, el, 'roof'))) found.push(ref(m, el));
    }
  }
  return found.length
    ? [{ severity: SEVERITY.PASS, code: 'ROOFTOP_GREENERY', label: `${plural(found.length, 'roof-level landscaped space')}`, elements: found }]
    : [{ severity: SEVERITY.WARN, code: 'NO_ROOFTOP_GREENERY', label: 'No roof-level landscaped spaces modelled' }];
}
