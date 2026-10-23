// Geo-referencing (URA) — IfcMapConversion / IfcProjectedCRS / IfcSite location.

import { ref } from '../common.js';
import { SEVERITY } from '../severity.js';

const siteRefs = (models) => models.filter((m) => m.site).map((m) => ref(m, m.site));

function dms(v) {
  if (!Array.isArray(v) || !v.length) return null;
  const [d, mi = 0, s = 0, us = 0] = v.map(Number);
  const sign = [d, mi, s, us].some((x) => x < 0) ? -1 : 1;
  return sign * (Math.abs(d) + Math.abs(mi) / 60 + (Math.abs(s) + Math.abs(us) / 1e6) / 3600);
}

export function mapConversion(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const mc = m.geo?.mapConversion;
    if (mc) {
      ctx.log(`> [OK] ${m.name}: IfcMapConversion E ${mc.eastings} N ${mc.northings} H ${mc.orthogonalHeight}`, 'o');
      out.push({ severity: SEVERITY.PASS, code: 'MAPCONVERSION_OK', label: `${m.name}: IfcMapConversion present (E ${fmt(mc.eastings)}, N ${fmt(mc.northings)})`, elements: m.site ? [ref(m, m.site)] : [] });
    } else {
      const ifc2x3 = /2X3/i.test(m.schema);
      ctx.log(`> [FAIL] ${m.name}: no IfcMapConversion${ifc2x3 ? ' (IFC2X3 has no map conversion entity)' : ''}`, 'f');
      out.push({ severity: SEVERITY.FAIL, code: 'MAPCONVERSION_MISSING', label: `${m.name}: no IfcMapConversion — model is not geo-referenced to SVY21`, detail: ifc2x3 ? 'IFC2X3 cannot carry IfcMapConversion; export IFC4 (IFC-SG).' : 'Add IfcMapConversion + IfcProjectedCRS (EPSG:3414) to the geometric context.', elements: m.site ? [ref(m, m.site)] : [] });
    }
  }
  return out;
}

export function crs(rule, ctx) {
  const out = [];
  const want = ctx.preset?.geo || { crs: 'SVY21', epsg: 3414 };
  for (const m of ctx.models) {
    const c = m.geo?.crs;
    if (!c) { out.push({ severity: SEVERITY.FAIL, code: 'CRS_MISSING', label: `${m.name}: no IfcProjectedCRS`, elements: siteRefs([m]) }); continue; }
    const text = `${c.name || ''} ${c.description || ''} ${c.geodeticDatum || ''}`;
    const ok = new RegExp(`${want.crs}|EPSG:?\\s*${want.epsg}`, 'i').test(text);
    ctx.log(`> CRS "${c.name}" datum "${c.geodeticDatum || '—'}" → ${ok ? 'OK' : 'mismatch'}`, ok ? 'o' : 'f');
    out.push(ok
      ? { severity: SEVERITY.PASS, code: 'CRS_OK', label: `${m.name}: CRS ${c.name}`, elements: siteRefs([m]) }
      : { severity: SEVERITY.FAIL, code: 'CRS_MISMATCH', label: `${m.name}: CRS "${c.name}" is not ${want.crs} (EPSG:${want.epsg})`, value: c.name, elements: siteRefs([m]) });
  }
  return out;
}

export function extent(rule, ctx) {
  const g = ctx.preset?.geo || { eastingRange: [2000, 60000], northingRange: [20000, 52000] };
  const out = [];
  for (const m of ctx.models) {
    const mc = m.geo?.mapConversion;
    if (!mc) { out.push({ severity: SEVERITY.WARN, code: 'EXTENT_UNKNOWN', label: `${m.name}: cannot verify grid extent without IfcMapConversion`, elements: siteRefs([m]) }); continue; }
    const okE = mc.eastings >= g.eastingRange[0] && mc.eastings <= g.eastingRange[1];
    const okN = mc.northings >= g.northingRange[0] && mc.northings <= g.northingRange[1];
    ctx.log(`> E ${mc.eastings} in [${g.eastingRange}] ${okE ? 'OK' : 'OUT'} · N ${mc.northings} in [${g.northingRange}] ${okN ? 'OK' : 'OUT'}`, okE && okN ? 'o' : 'f');
    out.push(okE && okN
      ? { severity: SEVERITY.PASS, code: 'EXTENT_OK', label: `${m.name}: E ${fmt(mc.eastings)} / N ${fmt(mc.northings)} inside the SVY21 grid`, elements: siteRefs([m]) }
      : { severity: SEVERITY.FAIL, code: 'EXTENT_OUTSIDE', label: `${m.name}: E ${fmt(mc.eastings)} / N ${fmt(mc.northings)} outside the Singapore grid`, detail: 'Coordinates may be in millimetres, local, or a different CRS.', elements: siteRefs([m]) });
  }
  return out;
}

export function latlon(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const s = m.geo?.site;
    if (!s || !s.refLat || !s.refLon) { out.push({ severity: SEVERITY.WARN, code: 'LATLON_MISSING', label: `${m.name}: IfcSite RefLatitude / RefLongitude not set`, elements: siteRefs([m]) }); continue; }
    const lat = dms(s.refLat), lon = dms(s.refLon);
    const ok = lat > 1.15 && lat < 1.48 && lon > 103.6 && lon < 104.1;
    ctx.log(`> Site at ${lat?.toFixed(5)}, ${lon?.toFixed(5)} → ${ok ? 'within Singapore' : 'outside Singapore'}`, ok ? 'o' : 'f');
    out.push(ok
      ? { severity: SEVERITY.PASS, code: 'LATLON_OK', label: `${m.name}: site at ${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`, elements: siteRefs([m]) }
      : { severity: SEVERITY.FAIL, code: 'LATLON_OUTSIDE_SG', label: `${m.name}: site at ${lat?.toFixed(3)}°, ${lon?.toFixed(3)}° is outside Singapore`, value: `${lat?.toFixed(4)}, ${lon?.toFixed(4)}`, elements: siteRefs([m]) });
  }
  return out;
}

export function trueNorth(rule, ctx) {
  return ctx.models.map((m) => {
    const tn = m.geo?.trueNorth;
    if (!tn) return { severity: SEVERITY.WARN, code: 'TRUENORTH_MISSING', label: `${m.name}: TrueNorth not defined in the representation context`, elements: siteRefs([m]) };
    const ang = Math.atan2(-tn[0], tn[1]) * 180 / Math.PI;
    ctx.log(`> TrueNorth (${tn.map((x) => Number(x).toFixed(4)).join(', ')}) → ${ang.toFixed(2)}° from project north`, 'o');
    return { severity: SEVERITY.PASS, code: 'TRUENORTH_OK', label: `${m.name}: true north ${ang.toFixed(2)}° from project north`, elements: siteRefs([m]) };
  });
}

export function heightDatum(rule, ctx) {
  const want = ctx.preset?.geo?.heightDatum || 'SHD';
  return ctx.models.map((m) => {
    const vd = m.geo?.crs?.verticalDatum;
    const re = m.geo?.site?.refElevation;
    if (vd && new RegExp(want, 'i').test(vd)) return { severity: SEVERITY.PASS, code: 'DATUM_OK', label: `${m.name}: vertical datum ${vd}`, elements: siteRefs([m]) };
    if (vd) return { severity: SEVERITY.WARN, code: 'DATUM_MISMATCH', label: `${m.name}: vertical datum "${vd}" — expected ${want}`, elements: siteRefs([m]) };
    if (re != null && re !== 0) return { severity: SEVERITY.INFO, code: 'DATUM_IMPLIED', label: `${m.name}: no vertical datum named; site RefElevation ${fmt(re)} m assumed ${want}`, elements: siteRefs([m]) };
    return { severity: SEVERITY.WARN, code: 'DATUM_MISSING', label: `${m.name}: no vertical datum and site RefElevation is 0 — levels are not tied to ${want}`, elements: siteRefs([m]) };
  });
}

const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-SG', { maximumFractionDigits: 2 }) : String(n));
