// NEA — refuse handling, ventilation of toilets, F&B grease interceptors.

import { ref, collect, spaceKind, isGfaSpace, plural } from '../common.js';
import { findProp, isEmpty, isTrue, textOf } from '../../ifc/model.js';
import { SEVERITY } from '../severity.js';

const spacesOf = (ctx, kind) => {
  const out = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) if (spaceKind(m, el, kind) && !isGfaSpace(m, el)) out.push({ m, el });
  return out;
};

export function refuseChamber(rule, ctx) {
  const r = spacesOf(ctx, 'refuse');
  ctx.log(`> ${r.length} refuse / bin-centre spaces`);
  return r.length
    ? [{ severity: SEVERITY.PASS, code: 'REFUSE_PROVIDED', label: `${plural(r.length, 'refuse space')} provided`, elements: r.map(({ m, el }) => ref(m, el)) }]
    : [{ severity: SEVERITY.FAIL, code: 'REFUSE_MISSING', label: 'No refuse chamber / bin centre in the model', detail: 'Name the space as refuse chamber / bin centre, or classify it via OccupancyType.' }];
}

export function binCapacity(rule, ctx) {
  const r = spacesOf(ctx, 'refuse');
  if (!r.length) return [{ severity: SEVERITY.WARN, code: 'NO_REFUSE_SPACE', label: 'No refuse spaces — bin capacity cannot be verified' }];
  let cap = 0;
  const missing = [];
  for (const { m, el } of r) {
    const p = findProp(m, el.id, ['SGPset_Refuse', 'Pset_Refuse', 'SGPset_Space'], 'BinCapacity') || findProp(m, el.id, '*', 'BinCapacity');
    if (!p || isEmpty(p.value)) missing.push(ref(m, el)); else cap += Number(p.value) || 0;
  }
  let units = 0;
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) if (!isGfaSpace(m, el) && /apartment|dwelling|\bunit\b|office|shop|retail/i.test(textOf(el))) units++;
  const need = units * (ctx.preset?.refuse?.binCapacityMinLitresPerUnit ?? 25);
  ctx.log(`> Declared bin capacity ${cap} L for ${units} units → need ≥ ${need} L`);
  const out = [];
  if (missing.length) out.push({ severity: SEVERITY.FAIL, code: 'BIN_CAPACITY_MISSING', label: `${missing.length} refuse spaces lack BinCapacity`, elements: missing });
  if (!missing.length || cap) out.push(cap >= need
    ? { severity: SEVERITY.PASS, code: 'BIN_CAPACITY_OK', label: `Bin capacity ${cap} L ≥ ${need} L`, elements: r.map(({ m, el }) => ref(m, el)), value: cap, expected: need }
    : { severity: SEVERITY.WARN, code: 'BIN_CAPACITY_LOW', label: `Bin capacity ${cap} L < ${need} L for ${units} units`, elements: r.map(({ m, el }) => ref(m, el)), value: cap, expected: need });
  return out;
}

export function toiletVentilation(rule, ctx) {
  const t = spacesOf(ctx, 'toilet');
  if (!t.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No toilet spaces modelled' }];
  const ok = [], missing = [];
  for (const { m, el } of t) {
    const p = ['NaturalVentilation', 'MechanicalVentilation', 'VentilationType', 'MechanicalVentilationRate'].map((n) => findProp(m, el.id, '*', n)).find((x) => x && !isEmpty(x.value) && x.value !== false);
    (p ? ok : missing).push(ref(m, el));
  }
  const out = [];
  if (missing.length) out.push({ severity: SEVERITY.WARN, code: 'VENTILATION_UNDECLARED', label: `${missing.length} of ${plural(t.length, 'toilet')} declare no ventilation`, elements: missing });
  if (ok.length) out.push({ severity: SEVERITY.PASS, code: 'VENTILATION_DECLARED', label: `${plural(ok.length, 'toilet')} declare ventilation`, elements: ok });
  return out;
}

export function greaseTrap(rule, ctx) {
  const fnb = spacesOf(ctx, 'kitchen');
  if (!fnb.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No kitchen / F&B spaces — interceptor not required' }];
  const traps = collect(ctx.models, ['IfcInterceptor', 'IfcWasteTerminal', 'IfcBuildingElementProxy', 'IfcFlowTerminal'], { text: 'grease' });
  const traps2 = collect(ctx.models, ['IfcInterceptor', 'IfcWasteTerminal'], { predefined: 'GREASE' });
  const all = [...traps, ...traps2];
  return all.length
    ? [{ severity: SEVERITY.PASS, code: 'GREASE_TRAP_OK', label: `${plural(all.length, 'grease interceptor')} for ${fnb.length} F&B spaces`, elements: all.map(({ m, el }) => ref(m, el)) }]
    : [{ severity: SEVERITY.WARN, code: 'GREASE_TRAP_MISSING', label: `${plural(fnb.length, 'F&B space')} but no grease interceptor modelled`, elements: fnb.map(({ m, el }) => ref(m, el)) }];
}
