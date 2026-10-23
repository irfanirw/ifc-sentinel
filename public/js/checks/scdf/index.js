// SCDF Fire Code screening — exits, travel distance, compartments, fire doors.
// Geometric checks are plan-bound approximations: they flag for review, the QP
// confirms against the egress drawings.

import { ref, collect, spaceKind, isGfaSpace, plural } from '../common.js';
import { findProp, isEmpty, isTrue, textOf } from '../../ifc/model.js';
import { storeyLevels, planDims, spaceArea, groundLevel } from '../../metrics.js';
import { clearWidth, corridorWidth } from '../bca/index.js';
import { SEVERITY } from '../severity.js';

const f2 = (n) => (n ?? 0).toFixed(2);

const isExitDoor = (m, el) => {
  const p = findProp(m, el.id, ['SGPset_Door', 'Pset_DoorCommon'], 'FireExit');
  if (p && !isEmpty(p.value)) return isTrue(p.value);
  return /exit|escape|stair|fire ?door/i.test(textOf(el));
};

export function exitDoorWidth(rule, ctx) {
  const need = ctx.preset?.exitDoorMinClearWidth ?? 0.85;
  const fails = [], oks = [];
  let worst = null;
  for (const { m, el } of collect(ctx.models, 'IfcDoor')) {
    if (!isExitDoor(m, el)) continue;
    const w = clearWidth(m, el);
    if (!w) continue;
    if (w.value + 1e-6 < need) { fails.push({ ...ref(m, el), value: w.value }); if (!worst || w.value < worst) worst = w.value; } else oks.push(ref(m, el));
  }
  ctx.log(`> ${fails.length + oks.length} exit doors (FireExit = TRUE or named exit/stair) measured against ${need} m`);
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.WARN, code: 'NO_EXIT_DOORS', label: 'No exit doors identified — set SGPset_Door.FireExit on escape doors' }];
  const out = [];
  if (fails.length) out.push({ severity: SEVERITY.FAIL, code: 'EXIT_DOOR_WIDTH', label: `Exit door clear width ${Math.round(worst * 1000)} mm < ${Math.round(need * 1000)} mm (${plural(fails.length, 'door')})`, elements: fails, value: worst, expected: need, unit: 'm' });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'EXIT_DOOR_WIDTH_OK', label: `${plural(oks.length, 'exit door')} ≥ ${Math.round(need * 1000)} mm`, elements: oks });
  return out;
}

export function deadEnd(rule, ctx) {
  const max = ctx.preset?.maxDeadEndCorridor ?? 15;
  const long = [], ok = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    if (!spaceKind(m, el, 'corridor') || isGfaSpace(m, el)) continue;
    const declared = findProp(m, el.id, '*', 'DeadEndLength');
    const d = planDims(m, el);
    const len = declared && typeof declared.value === 'number' ? declared.value : d ? d[1] : null;
    if (len == null) continue;
    const isDeclared = !!declared;
    if (len > max) long.push({ ...ref(m, el), value: len, declared: isDeclared }); else ok.push(ref(m, el));
    ctx.log(`> ${el.longName || el.name}: ${isDeclared ? 'dead-end' : 'corridor'} length ${f2(len)} m`, len > max ? 'w' : 'i');
  }
  if (!long.length && !ok.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No corridor spaces found' }];
  const out = [];
  const declaredFails = long.filter((l) => l.declared);
  const inferred = long.filter((l) => !l.declared);
  if (declaredFails.length) out.push({ severity: SEVERITY.FAIL, code: 'DEAD_END_OVER', label: `Dead-end corridor ${f2(Math.max(...declaredFails.map((x) => x.value)))} m exceeds ${max} m`, elements: declaredFails, value: Math.max(...declaredFails.map((x) => x.value)), expected: max, unit: 'm' });
  if (inferred.length) out.push({ severity: SEVERITY.WARN, code: 'CORRIDOR_LONG_REVIEW', label: `${plural(inferred.length, 'corridor')} longer than ${max} m — confirm none is a dead end`, detail: 'Corridor topology is not in the model; declare DeadEndLength where applicable.', elements: inferred, value: Math.max(...inferred.map((x) => x.value)), expected: max, unit: 'm' });
  if (ok.length) out.push({ severity: SEVERITY.PASS, code: 'DEAD_END_OK', label: `${plural(ok.length, 'corridor')} within ${max} m`, elements: ok });
  return out;
}

// stairs serving a level: contained in it, or vertically spanning it
function stairsAt(m, lv) {
  const out = [];
  for (const el of [...(m.byType.get('IfcStair') || []), ...(m.byType.get('IfcStairFlight') || [])]) {
    if (el.type === 'IfcStairFlight' && el.parent && m.byId.get(el.parent)?.type === 'IfcStair') continue;
    const b = m.bounds.get(el.id);
    const spans = b && b.min[1] <= lv.y + 0.3 && b.max[1] >= lv.y - 0.3;
    if (el.storey === lv.id || spans) out.push(el);
  }
  return out;
}

export function exitStairs(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const g = groundLevel(m).y;
    const lvls = storeyLevels(m).filter((l) => l.y > g + 0.5 && l.count > 0);
    if (!lvls.length) continue;
    // roof levels without occupiable spaces are skipped
    const occupied = lvls.filter((l) => (m.byType.get('IfcSpace') || []).some((s) => s.storey === l.id && !isGfaSpace(m, s)));
    for (const l of occupied.length ? occupied : lvls) {
      const st = stairsAt(m, l);
      ctx.log(`> ${l.name}: ${st.length} stair(s)`, st.length < 2 ? 'f' : 'o');
      out.push(st.length < 2
        ? { severity: SEVERITY.FAIL, code: 'EXIT_STAIRS_LT_2', label: `${l.name}: ${st.length} exit stair${st.length === 1 ? '' : 's'} — two required`, elements: [ref(m, l.storey), ...st.map((s) => ref(m, s))], value: st.length, expected: 2 }
        : { severity: SEVERITY.PASS, code: 'EXIT_STAIRS_OK', label: `${l.name}: ${st.length} exit stairs`, elements: st.map((s) => ref(m, s)) });
    }
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'Single-storey building — no upper storeys to serve' }];
}

export function travelDistance(rule, ctx) {
  const limit = ctx.preset?.maxTravelDistance ?? 60;
  const fails = [], oks = [];
  let worst = 0;
  for (const m of ctx.models) {
    for (const l of storeyLevels(m)) {
      const st = stairsAt(m, l).map((s) => m.bounds.get(s.id)).filter(Boolean).map((b) => [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2]);
      if (!st.length) continue;
      for (const s of m.byType.get('IfcSpace') || []) {
        if (s.storey !== l.id || isGfaSpace(m, s) || spaceKind(m, s, 'stair')) continue;
        const b = m.bounds.get(s.id);
        if (!b) continue;
        const corners = [[b.min[0], b.min[2]], [b.max[0], b.min[2]], [b.min[0], b.max[2]], [b.max[0], b.max[2]]];
        const dist = Math.max(...corners.map((c) => Math.min(...st.map((p) => Math.hypot(c[0] - p[0], c[1] - p[1])))));
        if (dist > limit) { fails.push({ ...ref(m, s), value: dist }); worst = Math.max(worst, dist); } else oks.push(ref(m, s));
      }
    }
  }
  ctx.log(`> Straight-line distance from the farthest corner of each space to the nearest stair on its level (limit ${limit} m)`);
  if (!fails.length && !oks.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No levels with both spaces and stairs' }];
  const out = [];
  if (fails.length) out.push({ severity: SEVERITY.FAIL, code: 'TRAVEL_DISTANCE_OVER', label: `Travel distance ${f2(worst)} m exceeds ${limit} m (${plural(fails.length, 'space')})`, detail: 'Straight-line screen; actual travel path is longer.', elements: fails, value: worst, expected: limit, unit: 'm' });
  if (oks.length) out.push({ severity: SEVERITY.PASS, code: 'TRAVEL_DISTANCE_OK', label: `${plural(oks.length, 'space')} within ${limit} m of an exit stair`, elements: oks });
  return out;
}

export function fireCompartment(rule, ctx) {
  const missing = [], ok = [];
  for (const m of ctx.models) for (const el of m.byType.get('IfcSpace') || []) {
    if (isGfaSpace(m, el)) continue;
    const p = findProp(m, el.id, '*', 'FireCompartment') || findProp(m, el.id, '*', 'FireCompartmentIdentifier') || findProp(m, el.id, '*', 'FireCompartmentID');
    (p && !isEmpty(p.value) ? ok : missing).push(ref(m, el));
  }
  if (!missing.length && !ok.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No spaces in model' }];
  const out = [];
  if (missing.length) out.push({ severity: SEVERITY.FAIL, code: 'COMPARTMENT_MISSING', label: `${missing.length} of ${plural(missing.length + ok.length, 'space')} have no fire compartment identifier`, elements: missing });
  if (ok.length) out.push({ severity: SEVERITY.PASS, code: 'COMPARTMENT_OK', label: `${plural(ok.length, 'space')} assigned to a fire compartment`, elements: ok });
  return out;
}

export function selfClosing(rule, ctx) {
  const fireDoors = [];
  for (const { m, el } of collect(ctx.models, 'IfcDoor')) {
    const fr = findProp(m, el.id, ['SGPset_Door', 'Pset_DoorCommon'], 'FireRating');
    if (fr && !isEmpty(fr.value) && !/^(0|none|nil|n\/a|-)$/i.test(String(fr.value))) fireDoors.push({ m, el });
  }
  if (!fireDoors.length) return [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No fire-rated doors in model' }];
  const bad = fireDoors.filter(({ m, el }) => { const p = findProp(m, el.id, ['SGPset_Door', 'Pset_DoorCommon'], 'SelfClosing'); return !p || !isTrue(p.value); });
  const out = [];
  if (bad.length) out.push({ severity: SEVERITY.FAIL, code: 'FIRE_DOOR_NOT_SELF_CLOSING', label: `${bad.length} of ${plural(fireDoors.length, 'fire door')} not declared self-closing`, elements: bad.map(({ m, el }) => ref(m, el)) });
  if (fireDoors.length - bad.length) out.push({ severity: SEVERITY.PASS, code: 'SELF_CLOSING_OK', label: `${fireDoors.length - bad.length} fire doors self-closing`, elements: fireDoors.filter((x) => !bad.includes(x)).map(({ m, el }) => ref(m, el)) });
  return out;
}

export function refugeFloor(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    const n = m.storeys.length;
    if (n <= 40) { out.push({ severity: SEVERITY.PASS, code: 'NOT_REQUIRED', label: `${m.name}: ${n} storeys — refuge floors not required` }); continue; }
    const refuge = m.storeys.filter((s) => { const p = findProp(m, s.id, '*', 'RefugeFloor'); return (p && isTrue(p.value)) || /refuge/i.test(textOf(s)); });
    out.push(refuge.length
      ? { severity: SEVERITY.PASS, code: 'REFUGE_OK', label: `${plural(refuge.length, 'refuge floor')} declared`, elements: refuge.map((s) => ref(m, s)) }
      : { severity: SEVERITY.FAIL, code: 'REFUGE_MISSING', label: `${n} storeys but no refuge floor declared`, elements: m.storeys.map((s) => ref(m, s)) });
  }
  return out;
}

export function corridorEgress(rule, ctx) {
  return corridorWidth(rule, ctx, 'EGRESS');
}

export function exitCapacity(rule, ctx) {
  const out = [];
  for (const m of ctx.models) {
    for (const l of storeyLevels(m)) {
      const spaces = (m.byType.get('IfcSpace') || []).filter((s) => s.storey === l.id && !isGfaSpace(m, s));
      if (!spaces.length) continue;
      let load = 0;
      for (const s of spaces) {
        const f = findProp(m, s.id, '*', 'OccupantLoad');
        const factor = f && typeof f.value === 'number' ? (f.value > 1 ? 1 / f.value : f.value) : 0.1; // persons/m² (≥1 means m²/person)
        load += spaceArea(m, s).value * factor;
      }
      const doors = (m.byType.get('IfcDoor') || []).filter((d) => d.storey === l.id && isExitDoor(m, d));
      const width = doors.reduce((a, d) => a + (clearWidth(m, d)?.value || 0), 0);
      const need = Math.ceil(load / 60) * 0.5; // 60 persons per 500 mm unit width (screening)
      ctx.log(`> ${l.name}: occupant load ≈ ${Math.round(load)} → ${need.toFixed(2)} m exit width; provided ${width.toFixed(2)} m (${doors.length} exit doors)`, width + 1e-6 < need ? 'w' : 'o');
      if (load < 1) continue;
      out.push(width + 1e-6 < need
        ? { severity: SEVERITY.WARN, code: 'EXIT_CAPACITY_LOW', label: `${l.name}: exit width ${width.toFixed(2)} m < ${need.toFixed(2)} m for ~${Math.round(load)} persons`, elements: [ref(m, l.storey), ...doors.map((d) => ref(m, d))], value: width, expected: need, unit: 'm' }
        : { severity: SEVERITY.PASS, code: 'EXIT_CAPACITY_OK', label: `${l.name}: exit width ${width.toFixed(2)} m serves ~${Math.round(load)} persons`, elements: doors.map((d) => ref(m, d)) });
    }
  }
  return out.length ? out : [{ severity: SEVERITY.INFO, code: 'NOT_APPLICABLE', label: 'No occupiable storeys' }];
}
