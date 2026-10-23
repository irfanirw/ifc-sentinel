// Space geometry (IFC-SG) — bodies, overlaps, declared vs modelled area.

import { ref, isGfaSpace, plural } from '../common.js';
import { findProp, quantity } from '../../ifc/model.js';
import { SEVERITY } from '../severity.js';

export function geometry(rule, ctx) {
  const none = [], zero = [], flat = [], ok = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    const b = m.bounds.get(el.id);
    const g = m.geomArea.get(el.id);
    if (!b) { none.push(ref(m, el)); continue; }
    if (!g || g.floor < 0.01) { zero.push(ref(m, el)); continue; }
    if (b.max[1] - b.min[1] < 0.1) { flat.push(ref(m, el)); continue; }
    ok.push(ref(m, el));
  }
  const total = none.length + zero.length + flat.length + ok.length;
  if (!total) return [{ severity: SEVERITY.WARN, code: 'NO_SPACES', label: 'Model has no IfcSpace — spatial checks (GFA, egress, occupancy) cannot run' }];
  ctx.log(`> ${total} spaces: ${ok.length} solid, ${none.length} without body, ${zero.length} zero floor area, ${flat.length} flat`);
  const out = [];
  if (none.length) out.push({ severity: SEVERITY.FAIL, code: 'SPACE_NO_GEOMETRY', label: `${none.length} of ${plural(total, 'space')} have no body geometry`, elements: none });
  if (zero.length) out.push({ severity: SEVERITY.FAIL, code: 'SPACE_ZERO_AREA', label: `${zero.length} spaces have no measurable floor face`, detail: 'Body is open or not closed at the bottom.', elements: zero });
  if (flat.length) out.push({ severity: SEVERITY.WARN, code: 'SPACE_FLAT', label: `${flat.length} spaces are flat (height < 0.1 m)`, elements: flat });
  if (ok.length) out.push({ severity: SEVERITY.PASS, code: 'SPACE_GEOMETRY_OK', label: `${ok.length} of ${plural(total, 'space')} have closed, measurable bodies`, elements: ok });
  return out;
}

export function overlap(rule, ctx) {
  const pairs = [];
  let checked = 0, nestedCount = 0;
  for (const m of ctx.models) {
    const byStorey = new Map();
    for (const el of m.byType.get('IfcSpace') || []) {
      if (isGfaSpace(m, el) || /^AREA_/i.test(el.objectType || '')) continue;
      const b = m.bounds.get(el.id);
      if (!b) continue;
      if (!byStorey.has(el.storey)) byStorey.set(el.storey, []);
      byStorey.get(el.storey).push({ el, b });
    }
    for (const list of byStorey.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        checked++;
        const a = list[i].b, c = list[j].b;
        const ox = Math.min(a.max[0], c.max[0]) - Math.max(a.min[0], c.min[0]);
        const oz = Math.min(a.max[2], c.max[2]) - Math.max(a.min[2], c.min[2]);
        const oy = Math.min(a.max[1], c.max[1]) - Math.max(a.min[1], c.min[1]);
        if (ox > 0.3 && oz > 0.3 && oy > 0.3 && ox * oz > 1.0) {
          // bounding boxes overlap; rectangular spaces only — confirm with the smaller box being mostly inside
          const areaA = (a.max[0] - a.min[0]) * (a.max[2] - a.min[2]);
          const areaC = (c.max[0] - c.min[0]) * (c.max[2] - c.min[2]);
          const share = (ox * oz) / Math.min(areaA, areaC);
          // a small space wholly inside a much larger one is a nested zone (lot in a car park), not a clash
          const nested = share > 0.95 && Math.max(areaA, areaC) > 4 * Math.min(areaA, areaC);
          if (nested) nestedCount++;
          else if (share > 0.2) pairs.push({ m, a: list[i].el, b: list[j].el, area: ox * oz, share });
        }
      }
    }
  }
  ctx.log(`> ${checked} same-storey space pairs compared (plan bounding boxes); ${nestedCount} nested zones ignored`);
  if (!checked) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'Fewer than two room spaces on any storey' }];
  if (!pairs.length) return [{ severity: SEVERITY.PASS, code: 'NO_OVERLAP', label: `No overlapping spaces (${checked} pairs)` }];
  for (const p of pairs.slice(0, 8)) ctx.log(`> [OVERLAP] ${p.a.longName || p.a.name} ∩ ${p.b.longName || p.b.name}: ${p.area.toFixed(1)} m² (${(p.share * 100).toFixed(0)}%)`, 'w');
  const els = [];
  for (const p of pairs) els.push(ref(p.m, p.a), ref(p.m, p.b));
  return [{ severity: SEVERITY.WARN, code: 'SPACE_OVERLAP', label: `${plural(pairs.length, 'overlapping space pair')} (bounding-box screen)`, detail: 'L-shaped spaces can produce false positives — inspect in plan view.', elements: [...new Map(els.map((e) => [e.k, e])).values()] }];
}

export function areaConsistency(rule, ctx) {
  const off = [], ok = [];
  let compared = 0;
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    const g = m.geomArea.get(el.id);
    if (!g || g.floor < 0.5) continue;
    const d = findProp(m, el.id, ['SGPset_SpaceDimension', 'SGPset_SpaceArea_GFA'], 'Area') || quantity(m, el.id, ['NetFloorArea', 'GrossFloorArea']);
    if (!d || typeof d.value !== 'number' || d.value <= 0) continue;
    compared++;
    const diff = (d.value - g.floor) / g.floor;
    if (Math.abs(diff) > 0.05) off.push({ ...ref(m, el), value: `${d.value.toFixed(2)} declared / ${g.floor.toFixed(2)} modelled` });
    else ok.push(ref(m, el));
  }
  if (!compared) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No spaces with both a declared area and floor geometry' }];
  const out = [];
  if (off.length) out.push({ severity: SEVERITY.WARN, code: 'AREA_MISMATCH', label: `${off.length} of ${plural(compared, 'space')} differ > 5% from modelled area`, elements: off });
  if (ok.length) out.push({ severity: SEVERITY.PASS, code: 'AREA_CONSISTENT', label: `${ok.length} of ${plural(compared, 'space')} within 5%`, elements: ok });
  return out;
}
