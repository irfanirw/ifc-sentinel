// Shared helpers for check modules.

import { textOf, findProp, isEmpty, elementsOfType, spaceUse } from '../ifc/model.js';

// Space classification by name / long name / object type / occupancy.
export const SPACE_KINDS = {
  gfa: null, // special — see isGfaSpace
  corridor: /corridor|passage|lobby|walkway|egress/,
  refuse: /refuse|bin ?(cent|point|room|chamber)|rcv|waste/,
  parking: /parking|car ?park ?lot|carpark ?lot|car ?lot|\blot\b|motorcycle lot|accessible lot/,
  driveway: /driveway|drive way|access road|aisle|circulation road/,
  carriageway: /carriageway|road ?way/,
  toilet: /toilet|wc\b|washroom|restroom|lavatory|bathroom|shower/,
  kitchen: /kitchen|pantry|f ?& ?b|fnb|food/,
  loading: /loading|unloading|lay-?by/,
  balcony: /balcony|ple?nter box|bay window/,
  planter: /planter|landscape|garden|green|lawn/,
  bicycle: /bicycle|bike/,
  taxi: /taxi|pick-? ?up|drop-? ?off/,
  carpark: /car ?park|basement parking|parking deck/,
  stair: /stair/,
  roof: /roof ?(garden|terrace|deck)|sky ?(terrace|garden)|rooftop/,
  ev: /\bev\b|electric vehicle|charging/,
};

export function isGfaSpace(m, el) {
  if (el.type !== 'IfcSpace') return false;
  const t = String(el.objectType || '').toUpperCase();
  if (t.includes('AREA_GFA') || t === 'GFA') return true;
  const ps = m.props.get(el.id) || {};
  return Object.keys(ps).some((k) => /SpaceArea_GFA|SpaceGFA/i.test(k));
}

export function spaceKind(m, el, kind) {
  if (el.type !== 'IfcSpace') return false;
  if (kind === 'gfa') return isGfaSpace(m, el);
  const re = SPACE_KINDS[kind];
  if (!re) return false;
  const use = spaceUse(m, el);
  return re.test(textOf(el)) || (use != null && re.test(String(use).toLowerCase()));
}

export function isExternal(m, el) {
  const p = findProp(m, el.id, '*', 'IsExternal');
  return p ? p.value === true || p.value === 'TRUE' || p.value === 'T' : false;
}

// Apply a manifest `where` filter to an element.
export function matchesWhere(m, el, where) {
  if (!where) return true;
  if (where.space && !spaceKind(m, el, where.space)) return false;
  if (where.not && [].concat(where.not).some((k) => spaceKind(m, el, k))) return false;
  if (where.loadBearing) { const p = findProp(m, el.id, '*', 'LoadBearing'); if (!p || !(p.value === true || p.value === 'TRUE' || p.value === 'T')) return false; }
  if (where.predefinedNot && new RegExp(`^(${where.predefinedNot})$`, 'i').test(String(el.predefined || ''))) return false;
  if (where.external && !isExternal(m, el)) return false;
  if (where.objectType && !new RegExp(where.objectType, 'i').test(`${el.objectType || ''} ${el.predefined || ''}`)) return false;
  if (where.text && !new RegExp(where.text, 'i').test(textOf(el))) return false;
  if (where.predefined && String(el.predefined || '').toUpperCase() !== where.predefined) return false;
  if (where.hasPset && !Object.keys(m.props.get(el.id) || {}).some((k) => new RegExp(where.hasPset, 'i').test(k))) return false;
  return true;
}

// Collect [ {m, el} ] across all models for one or more IFC classes.
export function collect(models, entities, where) {
  const out = [];
  for (const m of models) {
    for (const ent of [].concat(entities)) {
      for (const el of elementsOfType(m, ent)) if (matchesWhere(m, el, where)) out.push({ m, el });
    }
  }
  return out;
}

export const ref = (m, el) => ({ k: `${m.key}:${el.id}`, guid: el.guid, type: el.type, name: el.longName || el.name || null });
export { isEmpty };

// Read a nested preset path like "setbacks.rear"
export function presetValue(preset, path) {
  if (!preset || !path) return undefined;
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), preset);
}

export const plural = (n, s, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;
