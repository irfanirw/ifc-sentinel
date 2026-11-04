// Shared application state + a minimal event bus.
// Modules mutate `state` then call emit('<topic>') so dependants re-render.

import { lsGet, lsSet } from './util/dom.js';

const listeners = new Map();
export function on(topic, fn) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(fn);
  return () => listeners.get(topic).delete(fn);
}
export function emit(topic, payload) {
  for (const fn of listeners.get(topic) || []) {
    try { fn(payload); } catch (err) { console.error(`[${topic}]`, err); }
  }
  if (topic !== '*') for (const fn of listeners.get('*') || []) fn(topic, payload);
}

export const state = {
  tab: 'takeoff',
  ltab: 'queries',
  models: [],            // see ifc/model.js — one per loaded file
  activeKey: null,       // focused model (header picker)
  filters: lsGet('ifcs.filters', { gateway: 'design', authority: 'All', priority: 'All', onlyPresent: true, text: '' }),
  activeTypes: new Set(),  // component chips selected
  solo: false,
  activeRule: null,      // query rule focused in QUERIES tab
  selection: null,       // { key, id } — inspector target
  viewer: { context: 'ghost', spaces: false, outlines: false, colourBy: 'none', cut: false, plan: null },
  checks: {
    selected: new Set(lsGet('ifcs.checks', [])),
    running: false,
    progress: null,      // { done, total, current }
    results: new Map(),  // checkId -> { severity, findings, ms, log, error }
    lastRun: null,       // { at, ms, total, gateway, modelKeys }
    activeFinding: null, // { checkId, index }
  },
  edits: [],             // { key, elementId, guid, type, pset, prop, value, old, vt }
  issues: lsGet('ifcs.issues', []),
  activeIssue: null,
  author: lsGet('ifcs.author', { name: '', role: 'BIM Lead' }),
  project: lsGet('ifcs.project', { name: '', slug: '', gateway: 'design', ref: 'STG-P1-REV1', qp: { name: '', designation: 'QP (Architectural)', regNo: '' } }),
  presetsDoc: null,
  presetId: lsGet('ifcs.preset', null),
  vps: { ok: null, info: null },
  // 2048 was the old default; a browser that saved it is moved to the new 4096 default
  memory: { usedMB: 0, budgetMB: ((b) => (b === 2048 ? 4096 : b))(lsGet('ifcs.budget', 4096)) },
  // Fragments engine: IFCs at or above thresholdMB open through That Open Fragments
  // (-1 = never automatically). Converted models are cached in IndexedDB up to cacheMB.
  frag: { thresholdMB: 40, cacheMB: 2048, cache: true, ...lsGet('ifcs.frag', {}) },
  share: null,           // read-only shared run being viewed
  clash: null,           // last clash run: { rule, tolMM, results:[…], candidates, ms, at }
  clashFocus: null,      // clash result being shown in 3D
};

export function persist(what) {
  if (what === 'filters') lsSet('ifcs.filters', state.filters);
  if (what === 'checks') lsSet('ifcs.checks', [...state.checks.selected]);
  if (what === 'issues') lsSet('ifcs.issues', state.issues);
  if (what === 'author') lsSet('ifcs.author', state.author);
  if (what === 'project') lsSet('ifcs.project', state.project);
  if (what === 'preset') lsSet('ifcs.preset', state.presetId);
  if (what === 'frag') lsSet('ifcs.frag', state.frag);
}

export const activeModel = () => state.models.find((m) => m.key === state.activeKey) || state.models[0] || null;

export function preset() {
  const doc = state.presetsDoc;
  if (!doc) return null;
  const id = state.presetId && doc.presets[state.presetId] ? state.presetId : doc.active;
  return { id, file: 'data/value-presets.json', ...doc.presets[id] };
}

// ---------- console (terminal drawer) ----------
export const consoleLines = [];
export function log(msg, level = 'i') {
  const t = new Date().toTimeString().slice(0, 8);
  consoleLines.push({ t, msg: String(msg), level });
  if (consoleLines.length > 2000) consoleLines.splice(0, consoleLines.length - 2000);
  emit('console');
}
