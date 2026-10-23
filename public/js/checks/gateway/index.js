// Gateway applicability + model integrity (IFC-SG).

import { ref, plural } from '../common.js';
import { MANIFEST } from '../manifest.js';
import { elementsOfType } from '../../ifc/model.js';
import { SEVERITY } from '../severity.js';

const SPATIAL = new Set(['IfcProject', 'IfcSite', 'IfcBuilding', 'IfcBuildingStorey', 'IfcSpace']);

export function schema(rule, ctx) {
  return ctx.models.map((m) => {
    const s = String(m.schema || '').toUpperCase();
    ctx.log(`> ${m.name}: FILE_SCHEMA ${s}`, /IFC4/.test(s) ? 'o' : 'f');
    if (/IFC4X3|IFC4/.test(s)) return { severity: SEVERITY.PASS, code: 'SCHEMA_OK', label: `${m.name}: ${s}`, elements: [] };
    return { severity: SEVERITY.FAIL, code: 'SCHEMA_UNSUPPORTED', label: `${m.name}: ${s} — CORENET X requires IFC4 (IFC-SG)`, detail: 'Re-export with the IFC-SG export settings (IFC4 Reference View).', elements: [] };
  });
}

export function psetMapping(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const els = m.elements.filter((e) => e.type !== 'IfcProject' && e.type !== 'IfcBuildingStorey' && e.type !== 'IfcSite' && e.type !== 'IfcBuilding');
    if (!els.length) continue;
    const mapped = [], unmapped = [];
    for (const e of els) (Object.keys(m.props.get(e.id) || {}).some((k) => /^SGPset_/i.test(k)) ? mapped : unmapped).push(e);
    const share = mapped.length / els.length;
    ctx.log(`> ${m.name}: ${mapped.length}/${els.length} elements carry SGPset_* (${(share * 100).toFixed(1)}%)`, share > 0.9 ? 'o' : share > 0.5 ? 'w' : 'f');
    const byType = {};
    for (const e of unmapped) byType[e.type] = (byType[e.type] || 0) + 1;
    const top = Object.entries(byType).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${t} ${n}`).join(', ');
    if (share >= 0.9) out.push({ severity: SEVERITY.PASS, code: 'SCHEMA_VALID', label: `${(share * 100).toFixed(1)}% of elements map to the IFC-SG property schema`, elements: mapped.map((e) => ref(m, e)) });
    else out.push({ severity: share >= 0.5 ? SEVERITY.WARN : SEVERITY.FAIL, code: 'PSET_MAPPING_INCOMPLETE', label: `${(share * 100).toFixed(1)}% IFC-SG mapping coverage — ${unmapped.length} elements without SGPset_*`, detail: top ? `Largest gaps: ${top}.` : null, elements: unmapped.map((e) => ref(m, e)) });
  }
  return out;
}

export function applicability(rule, ctx) {
  const rules = MANIFEST.filter((r) => r.gateways.includes(ctx.gateway || 'design'));
  const comps = new Map();
  for (const r of rules) for (const ent of r.requires.entities) {
    if (ent === 'IfcProduct') continue;
    if (!comps.has(ent)) comps.set(ent, 0);
    comps.set(ent, comps.get(ent) + 1);
  }
  const present = [], absent = [];
  for (const [ent, n] of comps) {
    const count = ctx.models.reduce((a, m) => a + elementsOfType(m, ent).length, 0);
    (count ? present : absent).push({ ent, n, count });
  }
  const notApplicable = absent.reduce((a, x) => a + x.n, 0);
  ctx.log(`> ${rules.length} rules in ${ctx.gateway} gateway; components present: ${present.map((p) => `${p.ent}(${p.count})`).join(' ')}`);
  if (absent.length) ctx.log(`> absent: ${absent.map((p) => p.ent).join(', ')} → ${notApplicable} rule-instances not applicable`, 'w');
  return [
    { severity: SEVERITY.INFO, code: 'GATEWAY_SCOPE', label: `${present.length} of ${comps.size} rule components present in the model`, detail: `Present: ${present.map((p) => `${p.ent} (${p.count})`).join(', ') || '—'}.` },
    ...(absent.length ? [{ severity: SEVERITY.INFO, code: 'GATEWAY_ABSENT_COMPONENTS', label: `${plural(absent.length, 'component')} absent — their rules report "not applicable"`, detail: absent.map((p) => `${p.ent} (${p.n} rules)`).join(', ') }] : []),
  ];
}

export function guidUnique(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const seen = new Map(), dup = [];
    for (const e of m.elements) {
      if (seen.has(e.guid)) dup.push(e, seen.get(e.guid)); else seen.set(e.guid, e);
    }
    const bad = m.elements.filter((e) => !/^[0-9A-Za-z_$]{22}$/.test(e.guid || ''));
    ctx.log(`> ${m.name}: ${m.elements.length} GlobalIds, ${dup.length / 2} duplicates, ${bad.length} malformed`, dup.length || bad.length ? 'f' : 'o');
    if (dup.length) out.push({ severity: SEVERITY.FAIL, code: 'GUID_DUPLICATE', label: `${m.name}: ${dup.length / 2} duplicated GlobalIds`, elements: [...new Set(dup)].map((e) => ref(m, e)) });
    if (bad.length) out.push({ severity: SEVERITY.FAIL, code: 'GUID_MALFORMED', label: `${m.name}: ${bad.length} malformed GlobalIds`, elements: bad.map((e) => ref(m, e)) });
    if (!dup.length && !bad.length) out.push({ severity: SEVERITY.PASS, code: 'GUID_UNIQUE', label: `${m.name}: all ${m.elements.length} GlobalIds unique` });
  }
  return out;
}

export function containment(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const phys = m.elements.filter((e) => !SPATIAL.has(e.type) && e.type !== 'IfcGeographicElement' && e.type !== 'IfcCivilElement');
    if (!phys.length) continue;
    const loose = phys.filter((e) => e.storey == null);
    ctx.log(`> ${m.name}: ${phys.length - loose.length}/${phys.length} physical elements contained in a storey`, loose.length ? 'w' : 'o');
    if (loose.length) out.push({ severity: SEVERITY.WARN, code: 'NOT_CONTAINED', label: `${loose.length} of ${plural(phys.length, 'element')} not contained in a building storey`, elements: loose.map((e) => ref(m, e)) });
    else out.push({ severity: SEVERITY.PASS, code: 'CONTAINMENT_OK', label: `All ${phys.length} physical elements contained in storeys`, elements: [] });
  }
  return out;
}
