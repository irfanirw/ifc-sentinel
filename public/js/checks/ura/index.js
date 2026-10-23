// URA requirements — GFA quantum, height, coverage, storey heights, attribution.

import { ref, isGfaSpace, spaceKind, plural } from '../common.js';
import { findProp, isEmpty, isTrue } from '../../ifc/model.js';
import { storeyLevels, groundLevel, buildingBounds, spaceArea } from '../../metrics.js';
import { SEVERITY } from '../severity.js';

const f1 = (n) => (n ?? 0).toLocaleString('en-SG', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (n) => (n ?? 0).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function gfaQuantum(rule, ctx) {
  const p = ctx.preset;
  const met = ctx.metrics();
  const elements = met.gfa.items.map(({ m, el }) => ref(m, el));
  if (!p?.plotArea || !p?.plotRatio) return [{ severity: SEVERITY.WARN, code: 'INPUT_MISSING', label: 'Plot area / plot ratio not set in value presets', detail: 'Set plotArea and plotRatio in data/value-presets.json.' }];
  const allowed = p.plotArea * p.plotRatio;
  ctx.log(`> [URA_GFA_QUANTUM] Allowable GFA = plot ${f1(p.plotArea)} m² × plot ratio ${p.plotRatio} = ${f1(allowed)} m²`);
  if (!met.gfaSpaces.length) {
    ctx.log('> [WARN] no AREA_GFA spaces — GFA cannot be established', 'w');
    return [{ severity: SEVERITY.WARN, code: 'GFA_UNDETERMINED', label: 'No IFC-SG GFA area spaces — GFA quantum cannot be verified', detail: met.gfa.explainZero?.text }];
  }
  const gfa = met.gfa.value;
  const sgfa = met.sgfa.value;
  ctx.log(`> GFA (verified) = ${f1(gfa)} m² · SGFA (all AREA_GFA) = ${f1(sgfa)} m²`);
  const out = [];
  if (gfa > allowed + 0.01) {
    ctx.log(`> [FAIL] GFA exceeds allowance by ${f1(gfa - allowed)} m²`, 'f');
    out.push({ severity: SEVERITY.FAIL, code: 'GFA_QUANTUM_OVER', label: `GFA ${f1(gfa)} m² exceeds plot-ratio allowance by ${f1(gfa - allowed)} m²`, detail: `Allowance ${f1(allowed)} m² (plot ${f1(p.plotArea)} m² × ${p.plotRatio}).`, elements, value: gfa, expected: allowed, unit: 'm²' });
  } else {
    ctx.log(`> [OK] ${f1(allowed - gfa)} m² reserve`, 'o');
    out.push({ severity: SEVERITY.PASS, code: 'GFA_QUANTUM_OK', label: `GFA ${f1(gfa)} m² within ${f1(allowed)} m² allowance (${f1(allowed - gfa)} m² reserve)`, elements, value: gfa, expected: allowed, unit: 'm²' });
  }
  if (sgfa > allowed + 0.01 && gfa <= allowed) {
    out.push({ severity: SEVERITY.WARN, code: 'SGFA_OVER_IF_VERIFIED', label: `Unverified GFA would take the total to ${f1(sgfa)} m² — over the allowance once verified`, elements: met.sgfa.items.map(({ m, el }) => ref(m, el)) });
  }
  return out;
}

export function buildingHeight(rule, ctx) {
  const limit = ctx.preset?.buildingHeightLimit;
  const out = [];
  for (const m of ctx.models) {
    const bb = buildingBounds(m);
    if (!bb) continue;
    const g = groundLevel(m);
    const h = bb.max[1] - g.y;
    const rl = m.geo?.mapConversion?.orthogonalHeight ?? m.geo?.site?.refElevation;
    ctx.log(`> ${m.name}: top of building y=${f2(bb.max[1])}, ground (${g.storey?.name || '—'}) y=${f2(g.y)} → height ${f2(h)} m${rl != null ? ` · top ≈ ${f2(rl + h)} m SHD` : ''}`);
    const buildings = (m.byType.get('IfcBuilding') || []).map((b) => ref(m, b));
    if (limit == null) { out.push({ severity: SEVERITY.INFO, code: 'HEIGHT_MEASURED', label: `${m.name}: building height ${f2(h)} m (no limit in presets)`, elements: buildings, value: h, unit: 'm' }); continue; }
    out.push(h > limit
      ? { severity: SEVERITY.FAIL, code: 'HEIGHT_OVER_LIMIT', label: `Building height ${f2(h)} m exceeds ${f2(limit)} m height control`, elements: buildings, value: h, expected: limit, unit: 'm' }
      : { severity: SEVERITY.PASS, code: 'HEIGHT_OK', label: `Building height ${f2(h)} m within ${f2(limit)} m height control`, elements: buildings, value: h, expected: limit, unit: 'm' });
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No building geometry' }];
}

export function siteCoverage(rule, ctx) {
  const met = ctx.metrics();
  const max = ctx.preset?.siteCoverageMax;
  const c = met.coverage;
  if (!c.plotArea) return [{ severity: SEVERITY.WARN, code: 'INPUT_MISSING', label: 'Plot area unknown — site coverage cannot be computed' }];
  const ratio = c.footprint / c.plotArea;
  ctx.log(`> footprint ${f1(c.footprint)} m² (rasterised 0.5 m grid) / plot ${f1(c.plotArea)} m² = ${(ratio * 100).toFixed(1)}%`);
  const sites = ctx.models.filter((m) => m.site).map((m) => ref(m, m.site));
  if (max == null) return [{ severity: SEVERITY.INFO, code: 'COVERAGE_MEASURED', label: `Site coverage ${(ratio * 100).toFixed(1)}%`, elements: sites }];
  return [ratio > max
    ? { severity: SEVERITY.FAIL, code: 'COVERAGE_OVER', label: `Site coverage ${(ratio * 100).toFixed(1)}% exceeds ${(max * 100).toFixed(0)}%`, elements: sites, value: ratio * 100, expected: max * 100, unit: '%' }
    : { severity: SEVERITY.PASS, code: 'COVERAGE_OK', label: `Site coverage ${(ratio * 100).toFixed(1)}% within ${(max * 100).toFixed(0)}%`, elements: sites, value: ratio * 100, expected: max * 100, unit: '%' }];
}

export function storeyHeight(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const lv = storeyLevels(m);
    if (lv.length < 2) continue;
    const tall = lv.filter((l) => l.height != null && l.height > 5.0 + 1e-6);
    for (const l of lv) if (l.height != null) ctx.log(`> ${l.name}: floor-to-floor ${f2(l.height)} m`, l.height > 5 ? 'w' : 'i');
    if (tall.length) out.push({ severity: SEVERITY.WARN, code: 'STOREY_OVER_5M', label: `${plural(tall.length, 'storey')} over 5.0 m floor-to-floor (${tall.map((l) => `${l.name} ${f2(l.height)} m`).slice(0, 3).join(', ')})`, detail: 'URA may compute additional GFA for excessive storey heights in commercial developments.', elements: tall.map((l) => ref(m, l.storey)) });
    else out.push({ severity: SEVERITY.PASS, code: 'STOREY_HEIGHT_OK', label: `${m.name}: all ${lv.length} storeys ≤ 5.0 m floor-to-floor`, elements: lv.map((l) => ref(m, l.storey)) });
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'Fewer than two storeys' }];
}

export function lotNumber(rule, ctx) {
  return ctx.models.filter((m) => m.site).map((m) => {
    const lt = m.site.landTitle || findProp(m, m.site.id, ['SGPset_Site', 'Pset_LandRegistration'], 'LotNumber')?.value || findProp(m, m.site.id, '*', 'LandTitleID')?.value;
    return isEmpty(lt)
      ? { severity: SEVERITY.FAIL, code: 'LOT_MISSING', label: `${m.name}: site has no land lot number`, elements: [ref(m, m.site)] }
      : { severity: SEVERITY.PASS, code: 'LOT_OK', label: `${m.name}: lot ${lt}`, elements: [ref(m, m.site)] };
  });
}

export function balconyRatio(rule, ctx) {
  const met = ctx.metrics();
  let bal = 0;
  const els = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) if (spaceKind(m, el, 'balcony') && !isGfaSpace(m, el)) { bal += spaceArea(m, el).value; els.push(ref(m, el)); }
  if (!els.length) return [{ severity: SEVERITY.PASS, code: 'NO_BALCONY', label: 'No balconies modelled — allowance not engaged' }];
  let res = 0;
  for (const [use, a] of met.gfa.byUse) if (/resid/i.test(use)) res += a;
  const base = res || met.gfa.value || met.nfa.value;
  const ratio = base ? bal / base : 0;
  ctx.log(`> balcony ${f1(bal)} m² / residential GFA ${f1(base)} m² = ${(ratio * 100).toFixed(1)}%`);
  return [ratio > 0.1
    ? { severity: SEVERITY.FAIL, code: 'BALCONY_OVER', label: `Balcony area ${(ratio * 100).toFixed(1)}% of residential GFA exceeds 10%`, elements: els }
    : { severity: SEVERITY.PASS, code: 'BALCONY_OK', label: `Balcony area ${(ratio * 100).toFixed(1)}% of residential GFA`, elements: els }];
}

export function bonusGfa(rule, ctx) {
  const claims = [], untyped = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    const b = findProp(m, el.id, ['SGPset_SpaceArea_GFA'], 'AGF_BonusGFAType');
    const flagged = findProp(m, el.id, ['SGPset_SpaceArea_GFA'], 'AGF_BonusGFA');
    if (b && !isEmpty(b.value)) claims.push(ref(m, el));
    else if (flagged && isTrue(flagged.value)) untyped.push(ref(m, el));
  }
  if (untyped.length) return [{ severity: SEVERITY.WARN, code: 'BONUS_UNTYPED', label: `${untyped.length} spaces claim bonus GFA without AGF_BonusGFAType`, elements: untyped }];
  if (claims.length) return [{ severity: SEVERITY.PASS, code: 'BONUS_TYPED', label: `${claims.length} bonus-GFA claims are typed`, elements: claims }];
  return [{ severity: SEVERITY.INFO, code: 'NO_BONUS', label: 'No bonus GFA claimed' }];
}

export function gfaStorey(rule, ctx) {
  const met = ctx.metrics();
  if (!met.gfaSpaces.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No GFA area spaces in model' }];
  const loose = met.gfaSpaces.filter(({ el }) => el.storey == null);
  return loose.length
    ? [{ severity: SEVERITY.FAIL, code: 'GFA_NO_STOREY', label: `${loose.length} GFA spaces are not contained in a storey`, elements: loose.map(({ m, el }) => ref(m, el)) }]
    : [{ severity: SEVERITY.PASS, code: 'GFA_STOREY_OK', label: `All ${met.gfaSpaces.length} GFA spaces sit in a storey`, elements: met.gfaSpaces.map(({ m, el }) => ref(m, el)) }];
}

export function gfaAreaDeclared(rule, ctx) {
  const met = ctx.metrics();
  if (!met.gfaSpaces.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No GFA area spaces in model' }];
  const none = met.gfaSpaces.filter(({ m, el }) => !spaceArea(m, el).value);
  const geomOnly = met.gfaSpaces.filter(({ m, el }) => /geometry/.test(spaceArea(m, el).source || ''));
  const out = [];
  if (none.length) out.push({ severity: SEVERITY.FAIL, code: 'GFA_AREA_MISSING', label: `${none.length} GFA spaces have no measurable area`, elements: none.map(({ m, el }) => ref(m, el)) });
  if (geomOnly.length) out.push({ severity: SEVERITY.INFO, code: 'GFA_AREA_FROM_GEOMETRY', label: `${geomOnly.length} GFA spaces rely on geometry (no declared area)`, elements: geomOnly.map(({ m, el }) => ref(m, el)) });
  const ok = met.gfaSpaces.length - none.length;
  if (ok) out.push({ severity: SEVERITY.PASS, code: 'GFA_AREA_OK', label: `${ok} GFA spaces have a measurable area`, elements: met.gfaSpaces.filter(({ m, el }) => spaceArea(m, el).value).map(({ m, el }) => ref(m, el)) });
  return out;
}
