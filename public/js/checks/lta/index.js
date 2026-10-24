// LTA — parking provision, driveways, vehicle ramps, loading bays.

import { ref, collect, spaceKind, isGfaSpace, plural } from '../common.js';
import { findProp, textOf } from '../../ifc/model.js';
import { planDims, spaceHeight } from '../../metrics.js';
import { rampSlope } from '../bca/index.js';
import { SEVERITY } from '../severity.js';

const f2 = (n) => (n ?? 0).toFixed(2);
const INDUSTRIAL = /indust|factory|warehouse|logistic|workshop|\bb[12]\b|business ?[12]/i;
const spaces = (ctx, kind) => {
  const out = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) if (spaceKind(m, el, kind) && !isGfaSpace(m, el)) out.push({ m, el });
  return out;
};

export function parking(rule, ctx) {
  const met = ctx.metrics();
  const p = ctx.preset?.parking || { carPerGfaCommercial: 200, carPerUnitResidential: 1 };
  let commercial = 0, industrial = 0, residentialUnits = 0;
  for (const [use, a] of met.gfa.byUse) {
    if (INDUSTRIAL.test(use)) industrial += a;
    else if (/commer|office|retail|shop|f ?& ?b|hotel/i.test(use)) commercial += a;
  }
  if (!met.gfa.byUse.size) commercial = met.gfa.value || met.nfa.value;
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) if (/apartment|dwelling|residential unit|\bunit\b/i.test(textOf(el)) && !isGfaSpace(m, el) && /resid|apart|dwell/i.test(textOf(el))) residentialUnits++;
  const perIndustrial = p.carPerGfaIndustrial ?? 450;
  const required = Math.ceil(commercial / p.carPerGfaCommercial) + Math.ceil(industrial / perIndustrial) + Math.ceil(residentialUnits * p.carPerUnitResidential);
  const provided = met.lots.length;
  ctx.log(`> Commercial GFA ${commercial.toFixed(0)} m² ÷ ${p.carPerGfaCommercial} + industrial GFA ${industrial.toFixed(0)} m² ÷ ${perIndustrial} + ${residentialUnits} units × ${p.carPerUnitResidential} → ${required} lots required; ${provided} modelled`);
  const els = met.lots.map(({ m, el }) => ref(m, el));
  if (!required) return [{ severity: SEVERITY.INFO, code: 'NO_DEMAND', label: `No parking demand derivable (no commercial / industrial GFA or residential units); ${provided} lots modelled`, elements: els }];
  if (provided < required) return [{ severity: provided ? SEVERITY.FAIL : SEVERITY.WARN, code: 'PARKING_SHORTFALL', label: `${provided} lots modelled < ${required} required (indicative ratio)`, detail: provided ? null : 'No lots modelled — they may exist only on 2D drawings.', elements: els, value: provided, expected: required }];
  return [{ severity: SEVERITY.PASS, code: 'PARKING_OK', label: `${provided} lots ≥ ${required} required`, elements: els, value: provided, expected: required }];
}

export function accessibleLots(rule, ctx) {
  const met = ctx.metrics();
  const total = met.lots.length;
  if (!total) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No parking lots modelled' }];
  const ratio = ctx.preset?.parking?.accessibleLotRatio ?? 0.02;
  const need = Math.max(1, Math.ceil(total * ratio));
  const have = met.accessibleLots.length;
  const els = met.accessibleLots.map(({ m, el }) => ref(m, el));
  return [have < need
    ? { severity: SEVERITY.FAIL, code: 'ACCESSIBLE_LOTS_SHORT', label: `${have} accessible lots < ${need} required (${(ratio * 100).toFixed(0)}% of ${total})`, elements: els.length ? els : met.lots.map(({ m, el }) => ref(m, el)), value: have, expected: need }
    : { severity: SEVERITY.PASS, code: 'ACCESSIBLE_LOTS_OK', label: `${have} accessible lots ≥ ${need} required`, elements: els }];
}

export function drivewayWidth(rule, ctx) {
  const need = ctx.preset?.driveway?.minWidth ?? 6.0;
  const items = spaces(ctx, 'driveway');
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No driveway / aisle spaces modelled' }];
  const fails = [], oks = [];
  for (const { m, el } of items) {
    const p = findProp(m, el.id, '*', 'ClearWidth');
    const d = planDims(m, el);
    const w = p && typeof p.value === 'number' ? (p.value > 50 ? p.value / 1000 : p.value) : d ? d[0] : null;
    if (w == null) continue;
    ctx.log(`> ${el.longName || el.name}: ${f2(w)} m`, w < need ? 'f' : 'o');
    (w + 1e-6 < need ? fails : oks).push({ ...ref(m, el), value: w });
  }
  const out = [];
  if (fails.length) { const w = Math.min(...fails.map((f) => f.value)); out.push({ severity: SEVERITY.FAIL, code: 'DRIVEWAY_NARROW', label: `Driveway width ${f2(w)} m < ${f2(need)} m minimum`, elements: fails, value: w, expected: need, unit: 'm' }); }
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'DRIVEWAY_OK', label: `${plural(oks.length, 'driveway')} ≥ ${f2(need)} m`, elements: oks });
  return out;
}

export function rampGradient(rule, ctx) {
  const max = ctx.preset?.driveway?.maxGradient ?? 0.125;
  const fails = [], oks = [];
  for (const { m, el } of collect(ctx.models, ['IfcRamp', 'IfcRampFlight'])) {
    if (!/vehicle|car|driveway|basement|carpark|loading|lorry|truck/i.test(textOf(el))) continue;
    const s = rampSlope(m, el);
    if (!s) continue;
    ctx.log(`> ${el.name || el.guid}: 1:${(1 / s.value).toFixed(1)} (${s.source})`, s.value > max ? 'f' : 'o');
    (s.value > max + 1e-4 ? fails : oks).push({ ...ref(m, el), value: s.value });
  }
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No vehicle ramps in model' }];
  const out = [];
  if (fails.length) { const w = Math.max(...fails.map((f) => f.value)); out.push({ severity: SEVERITY.FAIL, code: 'VEHICLE_RAMP_STEEP', label: `Vehicle ramp gradient 1:${(1 / w).toFixed(1)} steeper than 1:${(1 / max).toFixed(0)}`, elements: fails, value: w, expected: max }); }
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'VEHICLE_RAMP_OK', label: `${plural(oks.length, 'vehicle ramp')} within 1:${(1 / max).toFixed(0)}`, elements: oks });
  return out;
}

export function turningRadius(rule, ctx) {
  const need = ctx.preset?.driveway?.minTurningRadius ?? 9.0;
  const items = spaces(ctx, 'driveway');
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No driveway spaces modelled' }];
  const missing = [], fails = [], oks = [];
  for (const { m, el } of items) {
    const p = findProp(m, el.id, '*', 'TurningRadius');
    if (!p || typeof p.value !== 'number') { missing.push(ref(m, el)); continue; }
    const r = p.value > 50 ? p.value / 1000 : p.value;
    (r + 1e-6 < need ? fails : oks).push({ ...ref(m, el), value: r });
  }
  const out = [];
  if (fails.length) { const r = Math.min(...fails.map((f) => f.value)); out.push({ severity: SEVERITY.WARN, code: 'RADIUS_MARGINAL', label: `Driveway turning radius ${f2(r)} m below ${f2(need)} m recommended`, detail: 'Vehicle swept path margin is constrained.', elements: fails, value: r, expected: need, unit: 'm' }); }
  if (missing.length) out.push({ severity: SEVERITY.WARN, code: 'RADIUS_UNDECLARED', label: `${plural(missing.length, 'driveway')} without TurningRadius`, elements: missing });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'RADIUS_OK', label: `${plural(oks.length, 'driveway')} ≥ ${f2(need)} m radius`, elements: oks });
  return out;
}

export function lotDimensions(rule, ctx) {
  const met = ctx.metrics();
  const lots = met.lots.filter(({ el }) => el.type === 'IfcSpace' && !/motor|bicycle|bike/i.test(textOf(el)));
  if (!lots.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No car lots modelled as spaces' }];
  const fails = [], oks = [];
  for (const { m, el } of lots) {
    const d = planDims(m, el);
    if (!d) continue;
    (d[0] + 1e-3 < 2.4 || d[1] + 1e-3 < 4.8 ? fails : oks).push({ ...ref(m, el), value: `${d[0].toFixed(2)} × ${d[1].toFixed(2)}` });
  }
  const out = [];
  if (fails.length) out.push({ severity: SEVERITY.FAIL, code: 'LOT_UNDERSIZED', label: `${plural(fails.length, 'lot')} smaller than 2.4 × 4.8 m`, elements: fails });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'LOT_SIZE_OK', label: `${plural(oks.length, 'lot')} ≥ 2.4 × 4.8 m`, elements: oks });
  return out;
}

export function loadingBay(rule, ctx) {
  const met = ctx.metrics();
  const bays = spaces(ctx, 'loading');
  if (bays.length) return [{ severity: SEVERITY.PASS, code: 'LOADING_BAY_OK', label: `${plural(bays.length, 'loading bay')} provided`, elements: bays.map(({ m, el }) => ref(m, el)) }];
  let commercial = 0;
  for (const [use, a] of met.gfa.byUse) if (INDUSTRIAL.test(use) || /commer|office|retail|shop|f ?& ?b/i.test(use)) commercial += a;
  return commercial > 0
    ? [{ severity: SEVERITY.WARN, code: 'LOADING_BAY_MISSING', label: `No loading bay for ${Math.round(commercial)} m² commercial / industrial GFA` }]
    : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No commercial or industrial GFA — loading bay not required' }];
}

export function carparkHeadroom(rule, ctx) {
  const need = ctx.preset?.minCeilingHeight?.carpark ?? 2.2;
  const items = [...spaces(ctx, 'carpark'), ...spaces(ctx, 'driveway')];
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No car park spaces modelled' }];
  const fails = [], oks = [];
  for (const { m, el } of items) {
    const h = spaceHeight(m, el);
    if (h.value == null) continue;
    (h.value + 1e-6 < need ? fails : oks).push({ ...ref(m, el), value: h.value });
  }
  const out = [];
  if (fails.length) { const w = Math.min(...fails.map((f) => f.value)); out.push({ severity: SEVERITY.FAIL, code: 'CARPARK_HEADROOM_LOW', label: `Car park headroom ${f2(w)} m < ${f2(need)} m`, elements: fails, value: w, expected: need, unit: 'm' }); }
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'CARPARK_HEADROOM_OK', label: `${plural(oks.length, 'car park space')} ≥ ${f2(need)} m headroom`, elements: oks });
  return out;
}
