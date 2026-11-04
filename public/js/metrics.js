// Takeoff metrics + geometry helpers shared by the dashboard and the checks.
// Every metric carries its predicate, provenance and an explanation of a zero
// (REQ-23…26) — "is it zero because the property is FALSE, or because it's missing?"

import { findProp, quantity, isTrue, isFalse, isEmpty, textOf, label } from './ifc/model.js';
import { isGfaSpace, spaceKind } from './checks/common.js';

// ---------- geometry ----------

// services, fittings and loose items do not define the building envelope or footprint
const SERVICES = /IfcRailing|IfcFurnishing|IfcFurniture|IfcFlow|IfcDistribution|IfcPipe|IfcDuct|IfcCable|IfcLight|IfcSanitary|IfcFireSuppression|IfcAirTerminal|IfcValve|IfcPump|IfcFan|IfcSensor|IfcAlarm|IfcWasteTerminal|IfcOutlet|IfcJunction/;
const NON_BUILDING = new Set(['IfcSite', 'IfcSpace', 'IfcGeographicElement', 'IfcBuilding', 'IfcBuildingStorey', 'IfcProject', 'IfcAnnotation', 'IfcGrid', 'IfcCivilElement']);

// Storey → world-Y of its floor. Uses the elements each storey contains; storeys
// with nothing in them are placed from their elevation using the median offset.
export function storeyLevels(m) {
  if (m._levels) return m._levels;
  const mins = new Map();
  for (const el of m.elements) {
    if (el.storey == null || NON_BUILDING.has(el.type) && el.type !== 'IfcSpace') continue;
    const b = m.bounds.get(el.id);
    if (!b) continue;
    if (!mins.has(el.storey)) mins.set(el.storey, []);
    mins.get(el.storey).push(b.min[1]);
  }
  const offsets = [];
  const levels = m.storeys.map((s) => {
    const arr = (mins.get(s.id) || []).sort((a, b) => a - b);
    const y = arr.length ? arr[Math.floor(arr.length * 0.1)] : null;
    if (y != null && s.elevation != null) offsets.push(y - s.elevation);
    return { storey: s, id: s.id, name: s.name || s.longName || `#${s.id}`, elevation: s.elevation ?? null, y, count: arr.length };
  });
  offsets.sort((a, b) => a - b);
  const off = offsets.length ? offsets[offsets.length >> 1] : 0;
  for (const l of levels) {
    if (l.elevation != null) l.y = l.elevation + off; // elevation is authoritative once aligned
    else if (l.y == null) l.y = 0;
  }
  levels.sort((a, b) => a.y - b.y);
  levels.forEach((l, i) => { l.height = i < levels.length - 1 ? levels[i + 1].y - l.y : null; });
  m._levels = levels;
  m._levelOffset = off;
  return levels;
}

export function groundLevel(m) {
  const lv = storeyLevels(m);
  if (!lv.length) return { y: 0, storey: null };
  const byElev = lv.filter((l) => l.elevation != null);
  const g = (byElev.length ? byElev : lv).reduce((best, l) => (Math.abs((l.elevation ?? l.y)) < Math.abs((best.elevation ?? best.y)) ? l : best));
  return { y: g.y, storey: g };
}

// aboveGround: only elements that rise > 0.3 m above the ground floor (ignores at-grade
// works such as ramps, slabs on grade and basements when measuring the envelope).
export function buildingBounds(m, { aboveGround = false } = {}) {
  const g = aboveGround ? groundLevel(m).y + 0.3 : -Infinity;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let n = 0;
  const strays = new Set(m.strays || []);
  for (const el of m.elements) {
    if (NON_BUILDING.has(el.type) || strays.has(el.id) || SERVICES.test(el.type)) continue;
    const b = m.bounds.get(el.id);
    if (!b || b.max[1] < g) continue;
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
    n++;
  }
  return n ? { min, max, n } : null;
}

// Footprint area by rasterising element plan bounds on a grid (m²).
export function footprintArea(m, cell = 0.5) {
  const g = groundLevel(m).y + 0.3;
  const cells = new Set();
  const strays = new Set(m.strays || []);
  for (const el of m.elements) {
    if (NON_BUILDING.has(el.type) || strays.has(el.id)) continue;
    if (SERVICES.test(el.type)) continue;
    const b = m.bounds.get(el.id);
    if (!b || b.max[1] < g) continue;
    const x0 = Math.floor(b.min[0] / cell), x1 = Math.ceil(b.max[0] / cell);
    const z0 = Math.floor(b.min[2] / cell), z1 = Math.ceil(b.max[2] / cell);
    if ((x1 - x0) * (z1 - z0) > 4e6) continue;
    for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) cells.add(x * 1e6 + z);
  }
  return cells.size * cell * cell;
}

// Plan dimensions of an element's bounds, sorted [short, long] (m)
export function planDims(m, el) {
  const b = m.bounds.get(el.id);
  if (!b) return null;
  const dx = b.max[0] - b.min[0], dz = b.max[2] - b.min[2];
  return [Math.min(dx, dz), Math.max(dx, dz)];
}

export function elementHeight(m, el) {
  const b = m.bounds.get(el.id);
  return b ? b.max[1] - b.min[1] : null;
}

// ---------- space areas ----------

const AREA_PROPS = [
  [['SGPset_SpaceDimension', 'SGPset_SpaceArea_GFA', 'SGPset_Space'], ['Area', 'AGF_Area', 'GFA_Area']],
];
const QTO_AREA = ['NetFloorArea', 'GrossFloorArea', 'NetArea', 'GrossArea', 'Area'];

export function spaceArea(m, el) {
  for (const [psets, props] of AREA_PROPS) {
    for (const p of props) {
      const f = findProp(m, el.id, psets, p);
      if (f && typeof f.value === 'number' && f.value > 0) return { value: f.value, source: `${f.pset}.${p}` };
    }
  }
  const q = quantity(m, el.id, QTO_AREA);
  if (q && q.value > 0) return q;
  const g = m.geomArea.get(el.id);
  if (g && g.floor > 0) return { value: g.floor, source: 'geometry (floor faces)' };
  return { value: 0, source: null };
}

export function spaceHeight(m, el) {
  for (const name of ['FinishCeilingHeight', 'ClearHeight']) {
    const p = findProp(m, el.id, '*', name);
    if (p && typeof p.value === 'number' && p.value > 0) return { value: p.value, source: `${p.pset}.${name}` };
  }
  const q = quantity(m, el.id, ['FinishCeilingHeight', 'Height', 'NetHeight', 'GrossHeight']);
  if (q && q.value > 0) return q;
  const h = elementHeight(m, el);
  return h ? { value: h, source: 'geometry (bounding box)' } : { value: null, source: null };
}

// ---------- metrics ----------

const GFA_USE = (m, el) => findProp(m, el.id, ['SGPset_SpaceArea_GFA'], 'AGF_DevelopmentUse')?.value
  ?? findProp(m, el.id, ['SGPset_SpaceArea_GFA'], 'AGF_UseQuantum')?.value ?? null;

export function computeMetrics(models, preset) {
  const gfaSpaces = [];
  const rooms = [];
  for (const m of models) {
    for (const el of m.byType.get('IfcSpace') || []) {
      if (isGfaSpace(m, el)) gfaSpaces.push({ m, el });
      else rooms.push({ m, el });
    }
  }

  // GFA: AREA_GFA spaces where AVF_IncludeAsGFA = TRUE (REQ-23)
  const gfa = { id: 'gfa', key: 'Gross Floor Area (GFA)', unit: 'm²', decimals: 1, value: 0, subtotals: { verified: 0, unverified: 0, excluded: 0 }, items: [], byLevel: new Map(), byUse: new Map(), levelStatus: new Map() };
  const bump = (lvl, k, a) => { const s = gfa.levelStatus.get(lvl) || { verified: 0, unverified: 0, excluded: 0 }; s[k] += a; gfa.levelStatus.set(lvl, s); };
  const sgfa = { id: 'sgfa', key: 'Statutory GFA (SGFA)', unit: 'm²', decimals: 1, value: 0, items: [], byLevel: new Map() };
  let includeMissing = 0, includeFalse = 0, areaMissing = 0;
  const sources = new Set();
  for (const { m, el } of gfaSpaces) {
    const a = spaceArea(m, el);
    if (a.source) sources.add(a.source.replace(/^(\w+)\..*/, '$1'));
    if (!a.value) areaMissing++;
    const inc = findProp(m, el.id, ['SGPset_SpaceArea_Verification', 'SGPset_SpaceArea_GFA'], 'AVF_IncludeAsGFA');
    const lvl = el.storey != null ? (m.byId.get(el.storey)?.name || `#${el.storey}`) : '(no storey)';
    sgfa.value += a.value; sgfa.items.push({ m, el, area: a.value });
    sgfa.byLevel.set(lvl, (sgfa.byLevel.get(lvl) || 0) + a.value);
    if (!inc || isEmpty(inc.value)) { includeMissing++; gfa.subtotals.unverified += a.value; bump(lvl, 'unverified', a.value); continue; }
    if (isFalse(inc.value)) { includeFalse++; gfa.subtotals.excluded += a.value; bump(lvl, 'excluded', a.value); continue; }
    if (isTrue(inc.value)) {
      bump(lvl, 'verified', a.value);
      gfa.value += a.value; gfa.subtotals.verified += a.value; gfa.items.push({ m, el, area: a.value });
      gfa.byLevel.set(lvl, (gfa.byLevel.get(lvl) || 0) + a.value);
      const use = GFA_USE(m, el) || 'Unspecified';
      gfa.byUse.set(use, (gfa.byUse.get(use) || 0) + a.value);
    }
  }
  gfa.where = 'IfcSpace[ObjectType=AREA_GFA] where SGPset_SpaceArea_Verification.AVF_IncludeAsGFA = TRUE';
  gfa.source = `area from ${[...sources].join(' / ') || 'SGPset_SpaceDimension.Area → Qto → geometry'}`;
  sgfa.where = 'all IfcSpace[ObjectType=AREA_GFA]';
  sgfa.source = gfa.source;
  gfa.explainZero = gfa.value > 0 ? null
    : !gfaSpaces.length ? { reason: 'missing', text: 'No IfcSpace with ObjectType AREA_GFA (or SGPset_SpaceArea_GFA) exists in the model — GFA area objects are absent, not zero.' }
    : includeFalse === gfaSpaces.length ? { reason: 'false', text: `All ${gfaSpaces.length} GFA spaces have AVF_IncludeAsGFA = FALSE — excluded by declaration.` }
    : includeMissing === gfaSpaces.length ? { reason: 'missing', text: `AVF_IncludeAsGFA is absent on all ${gfaSpaces.length} GFA spaces — not yet verified, so none count. SGFA shows the unverified total.` }
    : areaMissing === gfaSpaces.length ? { reason: 'missing', text: `${gfaSpaces.length} GFA spaces found but none has a measurable area (no SGPset_SpaceDimension.Area, no quantity, no floor geometry).` }
    : { reason: 'mixed', text: `${includeFalse} excluded (FALSE), ${includeMissing} unverified (missing) of ${gfaSpaces.length} GFA spaces.` };
  sgfa.explainZero = sgfa.value > 0 ? null : gfa.explainZero;

  // Modelled floor area (non-IFC-SG fallback) — rooms
  const nfa = { id: 'nfa', key: 'Modelled floor area', unit: 'm²', decimals: 1, value: 0, byLevel: new Map(), where: 'IfcSpace (room) floor area', source: 'Qto NetFloorArea → geometry' };
  for (const { m, el } of rooms) {
    const a = spaceArea(m, el);
    nfa.value += a.value;
    const lvl = el.storey != null ? (m.byId.get(el.storey)?.name || `#${el.storey}`) : '(no storey)';
    nfa.byLevel.set(lvl, (nfa.byLevel.get(lvl) || 0) + a.value);
  }
  nfa.explainZero = nfa.value > 0 ? null : !rooms.length ? { reason: 'missing', text: 'The model contains no IfcSpace rooms.' } : { reason: 'missing', text: `${rooms.length} rooms have neither area quantities nor floor geometry.` };

  // Parking
  const lots = [];
  for (const m of models) {
    for (const el of m.byType.get('IfcSpace') || []) if (spaceKind(m, el, 'parking') && !spaceKind(m, el, 'carpark')) lots.push({ m, el });
    for (const el of m.byType.get('IfcBuildingElementProxy') || []) if (/parking ?lot|car ?lot/i.test(textOf(el))) lots.push({ m, el });
  }
  const accessible = lots.filter(({ el }) => /accessible|handicap|disabled|wheelchair|\bpwd\b/i.test(textOf(el)));
  const parking = { id: 'parking', key: 'Parking lots', unit: 'lots', decimals: 0, value: lots.length, sub: `${accessible.length} accessible`, items: lots, where: 'IfcSpace named parking / lot (+ proxies)', source: 'count of spaces' };
  parking.explainZero = lots.length ? null : { reason: 'missing', text: 'No parking-lot spaces found (IfcSpace named "lot"/"parking", or proxies). Lots may be drawn as 2D only.' };

  // Refuse
  const refuse = { id: 'refuse', key: 'Refuse quantum', unit: 'm²', decimals: 1, value: 0, items: [], where: 'IfcSpace classified refuse / bin centre', source: 'space area' };
  let binCap = 0, binMissing = 0, binFalse = 0;
  for (const m of models) for (const el of m.byType.get('IfcSpace') || []) {
    if (!spaceKind(m, el, 'refuse')) continue;
    const a = spaceArea(m, el);
    refuse.value += a.value; refuse.items.push({ m, el, area: a.value });
    const cap = findProp(m, el.id, ['SGPset_Refuse', 'Pset_Refuse', 'SGPset_Space'], 'BinCapacity');
    if (!cap || isEmpty(cap.value)) binMissing++;
    else if (isFalse(cap.value) || Number(cap.value) === 0) binFalse++;
    else binCap += Number(cap.value) || 0;
  }
  refuse.sub = binCap ? `bin capacity ${Math.round(binCap)} L` : null;
  refuse.explainZero = refuse.value > 0 ? null : refuse.items.length
    ? { reason: 'missing', text: `${refuse.items.length} refuse spaces found but none has a measurable area.` }
    : { reason: 'missing', text: 'No refuse chamber / bin centre space found. Pset_Refuse.BinCapacity is absent across all spaces — likely classified as circulation or not modelled.' };
  refuse.binCapacity = binCap;

  // Site coverage
  const plotArea = preset?.plotArea || siteAreaFromModel(models);
  let foot = 0;
  for (const m of models) foot += footprintArea(m);
  const coverage = { id: 'coverage', key: 'Site coverage', unit: '%', decimals: 1, value: plotArea ? (100 * foot) / plotArea : 0, sub: `${Math.round(foot)} m² footprint / ${plotArea ? Math.round(plotArea) : '?'} m² plot`, where: 'building footprint ÷ plot area', source: preset?.plotArea ? `plot area from ${preset.file || 'presets'}` : 'plot area from IfcSite' };
  coverage.footprint = foot; coverage.plotArea = plotArea;
  coverage.explainZero = coverage.value > 0 ? null : !plotArea ? { reason: 'missing', text: 'Plot area unknown — set it in value presets or declare SGPset_Site.SiteArea.' } : { reason: 'missing', text: 'No building geometry above ground level was found.' };

  // Landscape
  let land = 0;
  const landItems = [];
  for (const m of models) {
    for (const el of m.byType.get('IfcSpace') || []) if (spaceKind(m, el, 'planter') && !isGfaSpace(m, el)) { const a = spaceArea(m, el).value; land += a; landItems.push({ m, el, area: a }); }
    for (const el of m.byType.get('IfcGeographicElement') || []) {
      const p = findProp(m, el.id, '*', 'LandscapeArea') || findProp(m, el.id, '*', 'Area');
      const d = planDims(m, el);
      const a = p && typeof p.value === 'number' ? p.value : d ? d[0] * d[1] : 0;
      land += a; landItems.push({ m, el, area: a });
    }
  }
  const landscape = { id: 'landscape', key: 'Landscape area', unit: 'm²', decimals: 1, value: land, items: landItems, sub: plotArea ? `${((100 * land) / plotArea).toFixed(1)}% of plot` : null, where: 'planter / landscape spaces + IfcGeographicElement', source: 'space area / element plan area' };
  landscape.explainZero = land > 0 ? null : { reason: 'missing', text: 'No landscape spaces or IfcGeographicElement planting found in the model.' };

  return { gfa, sgfa, nfa, parking, refuse, coverage, landscape, gfaSpaces, rooms, lots, accessibleLots: accessible };
}

export function siteAreaFromModel(models) {
  for (const m of models) {
    if (!m.site) continue;
    const p = findProp(m, m.site.id, ['SGPset_Site', 'Pset_SiteCommon', 'Qto_SiteBaseQuantities', 'BaseQuantities'], 'SiteArea')
      || findProp(m, m.site.id, ['Qto_SiteBaseQuantities', 'BaseQuantities'], 'GrossArea');
    if (p && typeof p.value === 'number' && p.value > 0) return p.value;
    const d = planDims(m, m.site);
    if (d && d[0] > 1) return d[0] * d[1];
  }
  return null;
}

// Level-by-level breakdown (REQ-26)
export function levelBreakdown(models, metrics) {
  const rows = [];
  for (const m of models) {
    for (const l of storeyLevels(m)) {
      const name = l.name;
      const spaces = (m.byType.get('IfcSpace') || []).filter((s) => s.storey === l.id && !isGfaSpace(m, s));
      // primary use = the uses covering the most floor area (not the most rooms)
      const uses = new Map();
      for (const s of spaces) { const u = (findProp(m, s.id, '*', 'OccupancyType')?.value) || label(s); uses.set(u, (uses.get(u) || 0) + spaceArea(m, s).value); }
      const primary = [...uses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]).join(' / ');
      const st = metrics.gfa.levelStatus.get(name);
      const status = !st ? 'n/a' : st.unverified > 0 ? 'Audit flag' : st.excluded > 0 && !st.verified ? 'Excluded' : 'Pass';
      rows.push({
        model: m.name, name, elevation: l.elevation, y: l.y,
        area: (metrics.sgfa.byLevel.get(name) || 0) || (metrics.nfa.byLevel.get(name) || 0),
        gfa: metrics.gfa.byLevel.get(name) || 0,
        sgfa: metrics.sgfa.byLevel.get(name) || 0,
        primary: primary || '—',
        spaces: spaces.length,
        status,
      });
    }
  }
  return rows;
}
