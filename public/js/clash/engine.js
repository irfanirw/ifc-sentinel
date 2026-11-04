// Clash run orchestration: element pool → broad phase → triangles (either engine) → worker.

import { candidates, ruleById, customRule, clashKey } from './core.js';
import { lsGet, lsSet } from '../util/dom.js';

const SPATIAL = /^Ifc(Project|Site|Building|BuildingStorey|Space)$/;

// Every element with bounds, tagged for the broad phase.
export function clashItems(models, modelKeys) {
  const out = [];
  for (const m of models) {
    if (modelKeys && !modelKeys.includes(m.key)) continue;
    const strays = new Set(m.strays || []);
    for (const el of m.elements) {
      const b = m.bounds.get(el.id);
      if (!b || strays.has(el.id)) continue;
      const parentEl = el.parent != null ? m.byId.get(el.parent) : null;
      out.push({ k: `${m.key}:${el.id}`, model: m.key, id: el.id, type: el.type, parent: el.parent, parentSpatial: !parentEl || SPATIAL.test(parentEl.type), min: b.min, max: b.max });
    }
  }
  return out;
}

export function resolveRule(spec) {
  return spec.rule === 'custom' ? customRule(spec.a, spec.b) : ruleById(spec.rule);
}

// spec: { rule, a, b, tolMM, modelsA, modelsB }
export async function runClash(spec, { models, viewer, onProgress = () => {}, signal } = {}) {
  const t0 = performance.now();
  const rule = resolveRule(spec);
  if (!rule) throw new Error('unknown rule set');
  const tol = Math.max(0, Number(spec.tolMM) || 0) / 1000;
  // scope: set A may be limited to some models, set B to others (e.g. MEP model vs structure model)
  const items = clashItems(models);
  // a saved scope may name a model that has since been unloaded — ignore those
  const present = new Set(models.map((m) => m.key));
  const scopeA = (spec.modelsA || []).filter((k) => present.has(k));
  const scopeB = (spec.modelsB || []).filter((k) => present.has(k));
  const inA = (it) => !scopeA.length || scopeA.includes(it.model);
  const inB = (it) => !scopeB.length || scopeB.includes(it.model);
  onProgress({ stage: 'Broad phase (bounding boxes)', pct: 2 });
  const cands = candidates(items, (it) => rule.a.test(it.type) && inA(it), (it) => rule.b.test(it.type) && inB(it), tol);
  if (signal?.aborted) return null;
  const keys = [...new Set(cands.flatMap((c) => [c.a.k, c.b.k]))];
  onProgress({ stage: `Fetching triangles for ${keys.length} elements`, pct: 10 });
  const tris = await viewer.trianglesOf(keys, (p) => onProgress({ stage: `Fetching triangles for ${keys.length} elements`, pct: 10 + Math.round(p * 30) }));
  if (signal?.aborted) return null;
  const pairs = cands.map((c) => ({ ka: c.a.k, kb: c.b.k, box: c.box, a: { min: c.a.min, max: c.a.max }, b: { min: c.b.min, max: c.b.max } }));
  const found = await new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const stop = () => { w.terminate(); resolve(null); };
    signal?.addEventListener('abort', stop, { once: true });
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress({ stage: `Narrow phase ${data.done}/${data.total} candidate pairs`, pct: 40 + Math.round((60 * data.done) / data.total) });
      else { w.terminate(); signal?.removeEventListener('abort', stop); resolve(data.clashes); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'clash worker failed')); };
    // copies, so the caller's cache keeps its arrays
    const send = {};
    for (const k of keys) if (tris.has(k)) send[k] = tris.get(k);
    w.postMessage({ pairs, tris: send });
  });
  if (!found) return null;
  const statuses = lsGet('ifcs.clashStatus', {});
  const byKey = (k) => { const [mk, id] = k.split(':'); const m = models.find((x) => x.key === mk); return { m, el: m?.byId.get(Number(id)) }; };
  const results = found.map((f, n) => {
    const c = cands[f.i];
    const A = byKey(c.a.k), B = byKey(c.b.k);
    const key = clashKey(A.el?.guid || c.a.k, B.el?.guid || c.b.k);
    const storey = (x) => (x.el?.storey != null ? x.m.byId.get(x.el.storey)?.name : null);
    return {
      n: n + 1, key, kind: f.kind, depth: f.depth, point: f.point,
      a: { k: c.a.k, guid: A.el?.guid, type: c.a.type, name: A.el?.longName || A.el?.name || '', storey: storey(A), model: A.m?.name },
      b: { k: c.b.k, guid: B.el?.guid, type: c.b.type, name: B.el?.longName || B.el?.name || '', storey: storey(B), model: B.m?.name },
      status: statuses[key] || 'New',
    };
  }).sort((p, q) => q.depth - p.depth).map((r, i) => ({ ...r, n: i + 1 }));
  return { rule: rule.label, ruleId: spec.rule, tolMM: tol * 1000, candidates: cands.length, results, ms: Math.round(performance.now() - t0), at: new Date().toISOString() };
}

export const STATUSES = ['New', 'Active', 'Reviewed', 'Approved', 'Resolved'];

export function setStatus(result, status) {
  result.status = status;
  const s = lsGet('ifcs.clashStatus', {});
  s[result.key] = status;
  lsSet('ifcs.clashStatus', s);
}
