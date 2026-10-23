// BCA requirements — setbacks, heights, widths, accessibility, ventilation.

import { ref, collect, spaceKind, isGfaSpace, plural } from '../common.js';
import { findProp, isTrue, isFalse, textOf } from '../../ifc/model.js';
import { buildingBounds, planDims, spaceHeight, spaceArea, storeyLevels } from '../../metrics.js';
import { SEVERITY } from '../severity.js';

const f2 = (n) => (n ?? 0).toFixed(2);
const f3 = (n) => (n ?? 0).toFixed(3);

// three.js world: +x east, −z north (web-ifc maps IFC +Y to −Z).
const SIDES = {
  north: (s, b) => b.min[2] - s.min[2],
  south: (s, b) => s.max[2] - b.max[2],
  east: (s, b) => s.max[0] - b.max[0],
  west: (s, b) => b.min[0] - s.min[0],
};
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };

export function setback(rule, ctx) {
  const req = ctx.preset?.setbacks || { front: 7.5, rear: 3, side: 3 };
  const frontSide = ctx.preset?.frontSide || 'south';
  const roles = { [frontSide]: 'front', [OPP[frontSide]]: 'rear' };
  for (const s of Object.keys(SIDES)) roles[s] ||= 'side';
  const out = [];
  for (const m of ctx.models) {
    if (!m.site) { out.push({ severity: SEVERITY.WARN, code: 'SITE_MISSING', label: `${m.name}: no IfcSite — setbacks cannot be measured` }); continue; }
    const sb = m.bounds.get(m.site.id);
    const bb = buildingBounds(m, { aboveGround: true });
    if (!sb || !bb) {
      ctx.log(`> [BCA_SETBACK_CALC] ${m.name}: IfcSite[GUID: ${m.site.guid}] has no boundary geometry`, 'w');
      out.push({ severity: SEVERITY.WARN, code: 'SITE_BOUNDARY_MISSING', label: `${m.name}: IfcSite has no boundary geometry — setbacks not computable`, detail: 'Model the plot boundary as the IfcSite body (or a survey outline) to enable setback checks.', elements: [ref(m, m.site)] });
      continue;
    }
    ctx.log(`> [BCA_SETBACK_CALC] Boundary from IfcSite[GUID: ${m.site.guid}] · plot ${f2(sb.max[0] - sb.min[0])} × ${f2(sb.max[2] - sb.min[2])} m · front faces ${frontSide}`);
    for (const [side, measure] of Object.entries(SIDES)) {
      const role = roles[side];
      const need = req[role] ?? req.side;
      const d = measure(sb, bb);
      // elements forming that face of the building
      const near = [];
      for (const el of m.elements) {
        if (/IfcSite|IfcSpace|IfcGeographicElement|IfcBuilding$|IfcBuildingStorey|IfcProject/.test(el.type)) continue;
        const b = m.bounds.get(el.id);
        if (!b) continue;
        const gap = side === 'north' ? b.min[2] - bb.min[2] : side === 'south' ? bb.max[2] - b.max[2] : side === 'east' ? bb.max[0] - b.max[0] : b.min[0] - bb.min[0];
        const depth = side === 'north' || side === 'south' ? b.max[2] - b.min[2] : b.max[0] - b.min[0];
        if (gap < 0.3 && depth < 2.0) near.push(ref(m, el)); // the facade, not whole floor plates
      }
      const label = `${role[0].toUpperCase() + role.slice(1)} (${side}) setback ${f2(d)} m`;
      if (d + 1e-6 < need) {
        ctx.log(`> [COLLISION] ${role} boundary (${side}): clearance ${f3(d)} m. Mandatory minimum: ${f3(need)} m. Deficit: ${f3(d - need)} m.`, 'f');
        out.push({ severity: SEVERITY.FAIL, code: 'SETBACK_BELOW_MIN', label: `${label} < ${f2(need)} m minimum`, detail: `Plot boundary ${role} face clearance requirement violated.`, elements: [ref(m, m.site), ...near.slice(0, 40)], value: d, expected: need, unit: 'm', source: 'IfcSite body vs building envelope' });
      } else {
        ctx.log(`> [OK] ${role[0].toUpperCase() + role.slice(1)} boundary (${side}) clearance: ${f3(d)} m (Mandatory: ${f3(need)} m). Pass.`, 'o');
        out.push({ severity: SEVERITY.PASS, code: 'SETBACK_OK', label: `${label} ≥ ${f2(need)} m`, elements: near.slice(0, 40), value: d, expected: need, unit: 'm' });
      }
    }
  }
  return out;
}

const CARPARK = (m, el) => spaceKind(m, el, 'carpark') || spaceKind(m, el, 'parking') || spaceKind(m, el, 'driveway');

export function ceilingHeight(rule, ctx) {
  const mins = ctx.preset?.minCeilingHeight || { habitable: 2.4, commercial: 2.4, carpark: 2.2 };
  const fails = [], oks = [];
  let excluded = 0, worst = null;
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    if (isGfaSpace(m, el)) continue;
    if (['toilet', 'stair', 'refuse', 'parking'].some((k) => spaceKind(m, el, k)) && !spaceKind(m, el, 'carpark')) { excluded++; continue; }
    const h = spaceHeight(m, el);
    if (h.value == null) continue;
    const need = CARPARK(m, el) ? mins.carpark : mins.habitable;
    if (h.value + 1e-6 < need) {
      fails.push({ ...ref(m, el), value: h.value });
      if (!worst || h.value < worst.value) worst = { value: h.value, need, el };
      ctx.log(`> [FAIL] ${el.longName || el.name}: ${f2(h.value)} m < ${f2(need)} m (${h.source})`, 'f');
    } else oks.push(ref(m, el));
  }
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No occupiable spaces with a measurable height' }];
  const out = [];
  if (fails.length) out.push({ severity: SEVERITY.FAIL, code: 'CEILING_BELOW_MIN', label: `${plural(fails.length, 'space')} below minimum ceiling height (lowest ${f2(worst.value)} m < ${f2(worst.need)} m)`, elements: fails, value: worst.value, expected: worst.need, unit: 'm' });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'CEILING_OK', label: `${plural(oks.length, 'space')} meet the minimum ceiling height`, detail: excluded ? `${excluded} service spaces (toilets, stairs, refuse, lots) excluded.` : null, elements: oks });
  return out;
}

export function clearWidth(m, el) {
  const p = findProp(m, el.id, ['SGPset_Door', 'Pset_DoorCommon'], 'ClearWidth');
  if (p && typeof p.value === 'number') return { value: p.value > 50 ? p.value / 1000 : p.value, source: `${p.pset}.ClearWidth` };
  if (typeof el.overallWidth === 'number' && el.overallWidth > 0) return { value: el.overallWidth - 0.1, source: 'OverallWidth − 100 mm frame allowance' };
  const d = planDims(m, el);
  if (d) return { value: d[1] - 0.1, source: 'geometry width − 100 mm' };
  return null;
}

export function doorWidth(rule, ctx) {
  const need = ctx.preset?.accessibleDoorMinClearWidth ?? 0.85;
  const fails = [], oks = [];
  let worst = null, skipped = 0;
  for (const { m, el } of collect(ctx.models, 'IfcDoor')) {
    const bf = findProp(m, el.id, ['SGPset_Door', 'Pset_DoorCommon'], 'BarrierFreeAccessibility');
    if ((bf && isFalse(bf.value)) || /riser|shaft|duct|cupboard|store|access panel|hatch/i.test(textOf(el))) { skipped++; continue; }
    const w = clearWidth(m, el);
    if (!w) continue;
    if (w.value + 1e-6 < need) {
      fails.push({ ...ref(m, el), value: w.value });
      if (!worst || w.value < worst.value) worst = { value: w.value, src: w.source };
    } else oks.push(ref(m, el));
  }
  ctx.log(`> Accessible-route doors: ${fails.length + oks.length} measured, ${skipped} excluded (not barrier-free / service doors). Minimum ${need} m clear.`);
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No measurable doors on accessible routes' }];
  const out = [];
  if (fails.length) {
    ctx.log(`> [FAIL] narrowest ${f3(worst.value)} m via ${worst.src}`, 'f');
    out.push({ severity: SEVERITY.FAIL, code: 'DOOR_WIDTH_BELOW_MIN', label: `Door clear width ${Math.round(worst.value * 1000)} mm < ${Math.round(need * 1000)} mm (${plural(fails.length, 'door')})`, detail: `Clear width from ${worst.src}.`, elements: fails, value: worst.value, expected: need, unit: 'm' });
  }
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'DOOR_WIDTH_OK', label: `${plural(oks.length, 'door')} ≥ ${Math.round(need * 1000)} mm clear`, elements: oks });
  return out;
}

export function corridorWidth(rule, ctx, codePrefix = 'CORRIDOR') {
  const need = ctx.preset?.corridorMinWidth ?? 1.2;
  const fails = [], oks = [];
  let worst = null;
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    if (!spaceKind(m, el, 'corridor') || isGfaSpace(m, el)) continue;
    const p = findProp(m, el.id, '*', 'ClearWidth');
    const d = planDims(m, el);
    const w = p && typeof p.value === 'number' ? (p.value > 50 ? p.value / 1000 : p.value) : d ? d[0] : null;
    if (w == null) continue;
    ctx.log(`> ${el.longName || el.name}: width ${f2(w)} m${p ? ' (declared)' : ' (plan bounds)'}`, w < need ? 'f' : 'i');
    if (w + 1e-6 < need) { fails.push({ ...ref(m, el), value: w }); if (!worst || w < worst) worst = w; } else oks.push(ref(m, el));
  }
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No corridor spaces found (IfcSpace named corridor / passage / lobby)' }];
  const out = [];
  if (fails.length) out.push({ severity: SEVERITY.FAIL, code: `${codePrefix}_WIDTH_BELOW_MIN`, label: `Corridor width ${Math.round(worst * 1000)} mm < ${Math.round(need * 1000)} mm mandatory`, detail: `${plural(fails.length, 'corridor')} below minimum clear width.`, elements: fails, value: worst, expected: need, unit: 'm' });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: `${codePrefix}_WIDTH_OK`, label: `${plural(oks.length, 'corridor')} ≥ ${Math.round(need * 1000)} mm`, elements: oks });
  return out;
}

export function accessibleToilet(rule, ctx) {
  const toilets = [], accessible = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    if (!spaceKind(m, el, 'toilet')) continue;
    toilets.push(ref(m, el));
    const bf = findProp(m, el.id, '*', 'BarrierFreeAccessibility');
    if (/accessible|wheelchair|handicap|disabled|\bpwd\b|universal/i.test(textOf(el)) || (bf && isTrue(bf.value))) accessible.push(ref(m, el));
  }
  if (accessible.length) return [{ severity: SEVERITY.PASS, code: 'ACCESSIBLE_TOILET_OK', label: `${plural(accessible.length, 'accessible toilet')} provided`, elements: accessible }];
  if (toilets.length) return [{ severity: SEVERITY.FAIL, code: 'ACCESSIBLE_TOILET_MISSING', label: `${plural(toilets.length, 'toilet')} found, none designated accessible`, detail: 'Name the space accessible / set BarrierFreeAccessibility = TRUE.', elements: toilets }];
  return [{ severity: SEVERITY.WARN, code: 'NO_TOILETS', label: 'No toilet spaces modelled — accessible provision cannot be verified' }];
}

function rampSlope(m, el) {
  const p = findProp(m, el.id, '*', 'Gradient') || findProp(m, el.id, '*', 'Slope');
  if (p && typeof p.value === 'number') return { value: p.value > 1 ? p.value / 100 : p.value, source: `${p.pset}` };
  const b = m.bounds.get(el.id);
  if (!b) return null;
  const run = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
  const rise = b.max[1] - b.min[1] - 0.2; // allow ~200 mm slab thickness
  if (run < 0.5 || rise <= 0) return null;
  return { value: rise / run, source: 'geometry rise / run' };
}
export { rampSlope };

const isVehicleRamp = (m, el) => /vehicle|car|driveway|basement|carpark|loading|lorry|truck/i.test(textOf(el));

export function rampGradient(rule, ctx) {
  const limit = 1 / 12;
  const fails = [], oks = [];
  for (const { m, el } of collect(ctx.models, ['IfcRamp', 'IfcRampFlight'])) {
    if (isVehicleRamp(m, el)) continue;
    const s = rampSlope(m, el);
    if (!s) continue;
    ctx.log(`> ${el.name || el.guid}: gradient 1:${(1 / s.value).toFixed(1)} (${s.source})`, s.value > limit ? 'f' : 'o');
    (s.value > limit + 1e-4 ? fails : oks).push({ ...ref(m, el), value: s.value });
  }
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No pedestrian ramps in model' }];
  const out = [];
  if (fails.length) { const w = Math.max(...fails.map((f) => f.value)); out.push({ severity: SEVERITY.FAIL, code: 'RAMP_TOO_STEEP', label: `Pedestrian ramp gradient 1:${(1 / w).toFixed(1)} steeper than 1:12`, elements: fails, value: w, expected: limit }); }
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'RAMP_GRADIENT_OK', label: `${plural(oks.length, 'ramp')} at 1:12 or gentler`, elements: oks });
  return out;
}

export function ventilation(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    for (const lv of storeyLevels(m)) {
      const spaces = (m.byType.get('IfcSpace') || []).filter((s) => s.storey === lv.id && !isGfaSpace(m, s) && !spaceKind(m, s, 'carpark') && !spaceKind(m, s, 'parking'));
      if (!spaces.length) continue;
      const floor = spaces.reduce((a, s) => a + spaceArea(m, s).value, 0);
      if (!floor) continue;
      const wins = (m.byType.get('IfcWindow') || []).filter((w) => w.storey === lv.id);
      const wa = wins.reduce((a, w) => {
        if (w.overallWidth && w.overallHeight) return a + w.overallWidth * w.overallHeight;
        const b = m.bounds.get(w.id);
        return b ? a + Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * (b.max[1] - b.min[1]) : a;
      }, 0);
      const ratio = wa / floor;
      ctx.log(`> ${lv.name}: windows ${wa.toFixed(1)} m² / floor ${floor.toFixed(1)} m² = ${(ratio * 100).toFixed(1)}%`, ratio < 0.05 ? 'w' : 'o');
      out.push(ratio < 0.05
        ? { severity: SEVERITY.WARN, code: 'VENTILATION_LOW', label: `${lv.name}: openings ${(ratio * 100).toFixed(1)}% of floor area (< 5%)`, detail: 'Provide mechanical ventilation or enlarge openings.', elements: [...spaces.map((s) => ref(m, s)), ...wins.map((w) => ref(m, w))] }
        : { severity: SEVERITY.PASS, code: 'VENTILATION_OK', label: `${lv.name}: openings ${(ratio * 100).toFixed(1)}% of floor area`, elements: wins.map((w) => ref(m, w)) });
    }
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No storeys with measurable spaces' }];
}
