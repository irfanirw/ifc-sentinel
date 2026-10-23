// IFC values (IFC-SG) — parameter presence / value rules, the bulk of the
// gateway rule set. Generic over entity × pset candidates × property × test.

import { collect, ref, plural, presetValue } from '../common.js';
import { findProp, isEmpty, isTrue } from '../../ifc/model.js';
import { SEVERITY } from '../severity.js';

const describeWhere = (w) => {
  if (!w) return '';
  const bits = [];
  if (w.space) bits.push(`${w.space} spaces`);
  if (w.not) bits.push(`excluding ${w.not}`);
  if (w.external) bits.push('external');
  if (w.loadBearing) bits.push('load-bearing');
  if (w.text) bits.push(`matching /${w.text}/`);
  return bits.length ? ` (${bits.join(', ')})` : '';
};

const entLabel = (e) => [].concat(e).join(' / ');

// Treat numbers that look like millimetres as such when a metre threshold is expected.
function toMetres(v, expected) {
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(n)) return null;
  if (expected < 50 && n > 50) return { n: n / 1000, note: 'value read as millimetres' };
  return { n };
}

export function value(rule, ctx) {
  const { entity, psets, prop, test, where } = rule.params;
  const items = collect(ctx.models, entity, where);
  const scope = `${entLabel(entity)}${describeWhere(where)}`;
  ctx.log(`> [${rule.id.toUpperCase()}] Scanning ${items.length} ${scope} for ${psets.join(' | ')}.${prop}`);
  if (!items.length) {
    return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: `Not applicable — no ${scope} in model`, detail: `Rule applies to ${scope}.` }];
  }
  const missing = [], bad = [], ok = [], elsewhere = [];
  const t = typeof test === 'object' ? test : { kind: test };
  const thr = t.min != null ? (typeof t.min === 'string' ? presetValue(ctx.preset, t.min) : t.min) : t.max != null ? (typeof t.max === 'string' ? presetValue(ctx.preset, t.max) : t.max) : null;
  let worst = null;
  for (const { m, el } of items) {
    let p = findProp(m, el.id, psets, prop);
    if (!p) {
      const any = findProp(m, el.id, '*', prop);
      if (any) { p = any; elsewhere.push({ m, el, pset: any.pset }); }
    }
    if (!p || isEmpty(p.value)) { missing.push(ref(m, el)); continue; }
    if (t.bool != null) {
      if (isTrue(p.value) === t.bool) ok.push(ref(m, el)); else bad.push({ ...ref(m, el), value: p.value });
      continue;
    }
    if (t.min != null || t.max != null) {
      const v = toMetres(p.value, thr);
      if (!v) { bad.push({ ...ref(m, el), value: p.value }); continue; }
      const fail = t.min != null ? v.n < thr - 1e-9 : v.n > thr + 1e-9;
      if (fail) {
        bad.push({ ...ref(m, el), value: v.n });
        if (!worst || (t.min != null ? v.n < worst.value : v.n > worst.value)) worst = { value: v.n, el, m };
      } else ok.push(ref(m, el));
      continue;
    }
    if (t.enum) {
      if (t.enum.includes(String(p.value))) ok.push(ref(m, el)); else bad.push({ ...ref(m, el), value: p.value });
      continue;
    }
    ok.push(ref(m, el));
  }

  const out = [];
  const total = items.length;
  const where2 = psets.join(' / ');
  if (missing.length) {
    const sev = rule.priority === 'low' ? SEVERITY.WARN : SEVERITY.FAIL;
    out.push({ severity: sev, code: 'PARAM_MISSING', label: `${missing.length} of ${plural(total, entLabel(entity))} missing ${prop}`, detail: `${prop} is null or absent in ${where2}.`, elements: missing, source: `${where2}.${prop}` });
    ctx.log(`> [MISSING] ${missing.length}/${total} without ${prop}`, sev === 'fail' ? 'f' : 'w');
  }
  if (bad.length) {
    const unit = t.unit === 'm' ? ' m' : '';
    const cmp = t.min != null ? '<' : t.max != null ? '>' : t.bool != null ? '≠' : '∉';
    const exp = t.min != null || t.max != null ? thr : t.bool != null ? String(t.bool).toUpperCase() : (t.enum || []).join(', ');
    const lbl = worst ? `${prop} ${fmtN(worst.value)}${unit} ${cmp} ${fmtN(exp)}${unit} ${t.min != null ? 'minimum' : 'maximum'}` : `${bad.length} ${entLabel(entity)} with ${prop} ${cmp} ${exp}`;
    out.push({
      severity: SEVERITY.FAIL, code: t.min != null ? 'VALUE_BELOW_MIN' : t.max != null ? 'VALUE_ABOVE_MAX' : t.bool != null ? 'VALUE_NOT_TRUE' : 'VALUE_NOT_ALLOWED',
      label: bad.length > 1 && worst ? `${lbl} (${bad.length} elements)` : lbl,
      detail: `${bad.length} of ${total} fail the ${prop} requirement.`, elements: bad,
      value: worst?.value, expected: typeof exp === 'number' ? exp : undefined, unit: t.unit, source: `${where2}.${prop}`,
    });
    for (const b of bad.slice(0, 6)) ctx.log(`> [FAIL] ${b.type} ${b.guid}: ${prop} = ${fmtN(b.value)}${unit} (${cmp} ${fmtN(exp)}${unit})`, 'f');
  }
  if (elsewhere.length) {
    out.push({ severity: SEVERITY.INFO, code: 'PSET_NONSTANDARD', label: `${elsewhere.length} carry ${prop} outside the expected property set`, detail: `Found in ${[...new Set(elsewhere.map((e) => e.pset))].slice(0, 3).join(', ')} — IFC-SG expects ${where2}.`, elements: elsewhere.map(({ m, el }) => ref(m, el)) });
  }
  if (ok.length) {
    out.push({ severity: SEVERITY.PASS, code: t.kind === 'present' ? 'PARAM_OK' : 'VALUE_OK', label: `${ok.length} of ${plural(total, entLabel(entity))} ${t.kind === 'present' ? `carry ${prop}` : `meet ${prop}`}`, elements: ok, source: `${where2}.${prop}` });
    ctx.log(`> [OK] ${ok.length}/${total} compliant`, 'o');
  }
  return out;
}

const fmtN = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')) : String(v));

export function presence(rule, ctx) {
  const { entity, where, what, severityIfMissing, informOnly } = rule.params;
  const items = collect(ctx.models, entity, where);
  ctx.log(`> [${rule.id.toUpperCase()}] Looking for ${what} (${entLabel(entity)}${describeWhere(where)})`);
  if (items.length) {
    ctx.log(`> [OK] ${items.length} found`, 'o');
    return [{ severity: informOnly ? SEVERITY.INFO : SEVERITY.PASS, code: 'ELEMENT_PRESENT', label: `${plural(items.length, what.replace(/s$/, ''), what)} modelled`, elements: items.map(({ m, el }) => ref(m, el)) }];
  }
  const sev = severityIfMissing || (rule.priority === 'high' ? SEVERITY.FAIL : SEVERITY.WARN);
  ctx.log(`> [${sev.toUpperCase()}] none found`, sev === 'fail' ? 'f' : 'w');
  return [{ severity: sev, code: sev === 'pass' ? 'NOT_APPLICABLE' : 'ELEMENT_ABSENT', label: sev === 'pass' ? `No ${what} — nothing to register` : `No ${what} found in the model`, detail: `Expected ${entLabel(entity)}${describeWhere(where)}.` }];
}

export function material(rule, ctx) {
  const { entity } = rule.params;
  const items = collect(ctx.models, entity);
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: `Not applicable — no ${entity} in model` }];
  const missing = items.filter(({ el }) => !el.materials?.length);
  const out = [];
  if (missing.length) out.push({ severity: SEVERITY.WARN, code: 'MATERIAL_MISSING', label: `${missing.length} of ${plural(items.length, entity)} have no material`, elements: missing.map(({ m, el }) => ref(m, el)) });
  const ok = items.length - missing.length;
  if (ok) out.push({ severity: SEVERITY.PASS, code: 'MATERIAL_OK', label: `${ok} of ${plural(items.length, entity)} carry a material`, elements: items.filter(({ el }) => el.materials?.length).map(({ m, el }) => ref(m, el)) });
  ctx.log(`> ${ok}/${items.length} ${entity} with IfcRelAssociatesMaterial`, missing.length ? 'w' : 'o');
  return out;
}

export function attribute(rule, ctx) {
  const { entity, attribute: a, where } = rule.params;
  const items = collect(ctx.models, entity, where);
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: `Not applicable — no ${entity} in model` }];
  const has = (el) => (a === 'name' ? !isEmpty(el.name) || !isEmpty(el.longName) : a === 'elevation' ? typeof el.elevation === 'number' : !isEmpty(el[a]));
  const missing = items.filter(({ el }) => !has(el));
  const out = [];
  const attrName = a === 'name' ? 'Name' : a === 'elevation' ? 'Elevation' : a;
  if (missing.length) out.push({ severity: SEVERITY.WARN, code: 'ATTRIBUTE_MISSING', label: `${missing.length} of ${plural(items.length, entity)} missing ${attrName}`, elements: missing.map(({ m, el }) => ref(m, el)) });
  const okList = items.filter(({ el }) => has(el));
  if (okList.length) out.push({ severity: SEVERITY.PASS, code: 'ATTRIBUTE_OK', label: `${okList.length} of ${plural(items.length, entity)} carry ${attrName}`, elements: okList.map(({ m, el }) => ref(m, el)) });
  return out;
}

export function doorOperation(rule, ctx) {
  const items = collect(ctx.models, 'IfcDoor');
  if (!items.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'Not applicable — no IfcDoor in model' }];
  const has = ({ m, el }) => !isEmpty(el.operationType) && el.operationType !== 'NOTDEFINED' || !!findProp(m, el.id, '*', 'OperationType');
  const missing = items.filter((x) => !has(x));
  const out = [];
  if (missing.length) out.push({ severity: SEVERITY.WARN, code: 'PARAM_MISSING', label: `${missing.length} of ${plural(items.length, 'IfcDoor')} without OperationType`, elements: missing.map(({ m, el }) => ref(m, el)) });
  if (items.length - missing.length) out.push({ severity: SEVERITY.PASS, code: 'PARAM_OK', label: `${items.length - missing.length} doors declare OperationType`, elements: items.filter(has).map(({ m, el }) => ref(m, el)) });
  return out;
}
