// Workflows shared by the UI modules: intake, selection, check runs, colouring,
// edits/export, issues and projects. UI modules render; this module acts.

import { uuid, copyText } from './util/compat.js';
import { state, emit, persist, log, preset, activeModel } from './state.js';
import { call } from './ifc/engine.js';
import { buildModel, ingestGeometry, findStrays, elementsOfType, typeFamily } from './ifc/model.js';
import { identityOf, matchIdentity } from './model-id.js';
import { rulesFor, ruleById } from './checks/manifest.js';
import { runChecks as runner } from './checks/runner.js';
import { SEVERITY_COLOUR, SEVERITY_ORDER } from './checks/severity.js';
import { FORMAT, VERSION, migrate, slugify } from './project.js';
import { toast, download, fmtBytes } from './util/dom.js';
import { storeyLevels } from './metrics.js';
import * as FS from './frag/store.js';
import { convertToFragments } from './frag/convert.js';

let viewer = null;
export const setViewer = (v) => {
  viewer = v;
  // Fragments items have no resident geometry; the viewer frames and outlines them from the index
  viewer.boundsLookup = (k) => { const hit = elementByKey(k); return hit ? hit.m.bounds.get(hit.el?.id ?? Number(String(k).split(':')[1])) : null; };
};
export const getViewer = () => viewer;

let keySeq = 0;

// ============================== intake (REQ-1…4) ==============================

// engine: 'auto' (by size threshold) | 'web-ifc' | 'fragments'
export function engineFor(file, engine = 'auto') {
  if (engine !== 'auto') return engine;
  const t = state.frag.thresholdMB;
  return t >= 0 && file.size >= t * 1048576 ? 'fragments' : 'web-ifc';
}

export async function loadFiles(fileList, { engine = 'auto' } = {}) {
  const all = [...fileList];
  const files = all.filter((f) => /\.(ifc|ifcsfrag)$/i.test(f.name));
  if (!files.length) { toast('Choose one or more .ifc files (or .ifcsfrag bundles)', 'warn'); return; }
  for (const f of files) {
    try {
      if (/\.ifcsfrag$/i.test(f.name)) { await openBundleFile(f); continue; }
      const eng = engineFor(f, engine);
      if (eng === 'fragments') { await loadFragmentsFile(f); continue; }
      const projected = (state.memory.usedMB || 0) + (f.size / 1048576) * 7;
      if (projected > state.memory.budgetMB) toast(`${f.name} (${fmtBytes(f.size)}) may exceed the ${state.memory.budgetMB} MB memory budget — consider the Fragments engine (Add ▾ → Open with Fragments engine)`, 'warn', 9000);
      await loadBuffer(f.name, await f.arrayBuffer(), { file: f });
    } catch (err) {
      console.error(err);
      log(`[ERROR] ${f.name}: ${err.message}`, 'e');
      toast(`Could not parse ${f.name}: ${err.message}`, 'err', 9000);
      emit('loading', null);
    }
  }
}

export async function loadDemo() {
  try {
    emit('loading', { title: 'Fetching demo model…', pct: 1, msg: 'samples/Marina_South_Tower_A.ifc' });
    const res = await fetch('samples/Marina_South_Tower_A.ifc');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    await loadBuffer('Marina_South_Tower_A.ifc', buf, { file: new File([buf.slice(0)], 'Marina_South_Tower_A.ifc') });
  } catch (err) {
    emit('loading', null);
    toast(`Demo model unavailable: ${err.message}`, 'err');
  }
}

export async function loadBuffer(name, buffer, { file = null } = {}) {
  const key = `m${++keySeq}`;
  const size = buffer.byteLength;
  log(`Loading ${name} (${fmtBytes(size)})`);
  emit('loading', { title: `Parsing ${name}`, pct: 1, msg: `${fmtBytes(size)} · web-ifc (WASM) in a worker` });
  const pendingGeometry = [];
  const raw = await call('open', { key, name, buffer }, {
    transfer: [buffer],
    onProgress: (p) => emit('loading', { title: `Parsing ${name}`, pct: p.pct, msg: p.msg }),
    onGeometry: (items) => pendingGeometry.push(items),
  });
  const model = buildModel(raw);
  model.key = key;
  model.engine = 'web-ifc';
  model.sourceFile = file;
  // place into the session datum (the worker centred this model on its own)
  const cm = raw.coordinationMatrix;
  const shift = viewer.datumShift(cm ? [cm[12], cm[13], cm[14]] : null);
  model.shift = shift;
  if (shift.some((v) => v !== 0)) {
    for (const batch of pendingGeometry) for (const it of batch) {
      for (let a = 0; a < 3; a++) { it.min[a] += shift[a]; it.max[a] += shift[a]; }
      for (const p of it.parts) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] += shift[0]; p.pos[i + 1] += shift[1]; p.pos[i + 2] += shift[2]; }
    }
  }
  for (const batch of pendingGeometry) {
    for (const it of batch) ingestGeometry(model, it);
    viewer.addGeometry(model, batch);
  }
  return finishModel(model);
}

// Shared tail of every intake path: identity, duplicates, strays, framing, events.
function finishModel(model) {
  const { key, name } = model;
  model.identity = identityOf(model);
  for (const other of state.models) {
    const r = matchIdentity(other.identity, model.identity);
    if (r.verdict === 'identical') toast(`${name} has the same content as the already loaded ${other.name} — takeoff totals now count it twice. Unload one copy unless that's intended.`, 'warn', 10000);
  }
  const strays = findStrays(model);
  state.models.push(model);
  state.activeKey = key;
  log(`[OK] ${name}: ${model.schema}, ${model.elements.length} entities, ${model.stats.meshCount} meshes${model.stats.triCount != null ? `, ${(model.stats.triCount / 1000).toFixed(0)}k tris` : ''} in ${model.stats.totalMs} ms · ${model.engine === 'fragments' ? 'Fragments engine' : 'web-ifc engine'}`, 'o');
  if (strays.length) {
    // frame the building without the outliers, and say why (REQ-3)
    const keep = new Set([...model.bounds.keys()].filter((id) => !strays.includes(id)).map((id) => `${key}:${id}`));
    viewer.fit(keep, { animate: false });
    toast(`${strays.length} element${strays.length > 1 ? 's sit' : ' sits'} more than 1 km from the building — the view frames the model without them. Check the export's base point.`, 'warn', 10000);
    log(`[WARN] ${strays.length} stray elements > 1 km from the model centre`, 'w');
  } else viewer.fit(null, { animate: false });
  if (!model.elements.length) toast(`${name}: no building elements found`, 'warn');
  emit('loading', null);
  emit('models');
  matchPendingProject(model);
  toast(`${name} loaded — ${model.elements.length.toLocaleString()} entities in ${(model.stats.totalMs / 1000).toFixed(2)} s${model.engine === 'fragments' ? ` (Fragments${model.fromCache ? ', from cache' : ''})` : ''}`, 'ok');
  return model;
}

// ============================== Fragments engine ==============================
// Large IFCs: properties are indexed by the web-ifc worker (no geometry, model released
// afterwards); geometry is converted to .frag in a separate worker and drawn by That Open
// Fragments. The result (index + per-element summary + .frag) is cached in IndexedDB and
// can be saved as a .ifcsfrag bundle, which reopens without the IFC.

const toArr = (m) => [...m].map(([id, v]) => [id, v]);

export async function loadFragmentsFile(file) {
  const t0 = performance.now();
  const name = file.name;
  const title = `Opening ${name} with Fragments`;
  emit('loading', { title, pct: 1, msg: 'Checking the conversion cache…' });
  const cacheKey = state.frag.cache ? await FS.cacheKeyFor(file).catch(() => null) : null;
  const cached = cacheKey ? await FS.cacheGet(cacheKey) : null;
  if (cached && cached.meta?.indexVersion === FS.INDEX_VERSION) {
    log(`[FRAG] ${name}: cache hit (${fmtBytes(cached.frag.byteLength)} .frag)`, 'o');
    return openBundle(cached.meta, cached.frag, { file, fromCache: true, t0 });
  }
  const key = `m${++keySeq}`;
  log(`Loading ${name} (${fmtBytes(file.size)}) with the Fragments engine`);
  const raw = await call('open', { key, name, file, geometry: false }, {
    onProgress: (p) => emit('loading', { title, pct: Math.round(p.pct * 0.3), msg: `1/3 Indexing properties · ${p.msg}` }),
  });
  const { frag, ms } = await convertToFragments(file, (pct, stage) => emit('loading', { title, pct: 30 + Math.round(pct * 0.55), msg: `2/3 Converting geometry → .frag · ${stage} ${pct}%` }));
  log(`[FRAG] ${name}: converted to ${fmtBytes(frag.byteLength)} .frag in ${(ms / 1000).toFixed(1)} s`, 'o');
  const fragCopy = frag.slice(); // the viewer takes ownership of `frag`
  const meta = { source: { name, size: file.size, lastModified: file.lastModified }, raw, createdAt: new Date().toISOString(), app: 'IFC Sentinel 1.0.0', convertMs: ms };
  const model = await mountFragments(meta, frag, { key, file, t0 });
  if (cacheKey) {
    FS.cachePut(cacheKey, model.bundleMeta, fragCopy, state.frag.cacheMB)
      .then(() => log(`[FRAG] cached ${name} for instant reopen`, 'o'))
      .catch((err) => log(`[FRAG] cache write failed: ${err.message}`, 'w'));
  }
  return model;
}

export async function openBundleFile(file) {
  emit('loading', { title: `Opening ${file.name}`, pct: 5, msg: 'Reading Fragments bundle…' });
  const { meta, frag } = await FS.decodeBundle(await file.arrayBuffer());
  if (meta.indexVersion !== FS.INDEX_VERSION) toast(`${file.name} was indexed by an older IFC Sentinel — reconvert from the IFC if checks look wrong`, 'warn', 9000);
  return openBundle(meta, frag, { file: null, bundleName: file.name });
}

async function openBundle(meta, frag, { file = null, fromCache = false, t0 = performance.now(), bundleName = null }) {
  const key = `m${++keySeq}`;
  return mountFragments(meta, frag, { key, file, fromCache, t0, bundleName });
}

async function mountFragments(meta, frag, { key, file, fromCache = false, t0, bundleName = null }) {
  const raw = { ...meta.raw, key, name: meta.source?.name || meta.raw.name };
  const title = `Opening ${raw.name}`;
  emit('loading', { title, pct: 86, msg: '3/3 Loading Fragments geometry…' });
  const model = buildModel(raw);
  model.key = key;
  model.engine = 'fragments';
  model.sourceFile = file;
  model.fromCache = fromCache;
  model.bundleName = bundleName;
  model.fragSize = frag.byteLength;
  const { shift } = await viewer.addFragments(model, frag);
  model.shift = shift;
  let summary = meta.summary;
  if (!summary) {
    const spaces = (model.byType.get('IfcSpace') || []).map((s) => s.id);
    const s = await viewer.summariseFragments(key, spaces, (p) => emit('loading', { title, pct: 88 + Math.round(p * 11), msg: '3/3 Summarising element bounds and space areas…' }));
    summary = { bounds: toArr(s.bounds), geomArea: toArr(s.geomArea), frame: 'fragments' };
  }
  // the summary is in the model's own frame; move it into the session datum
  const mv = (p) => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]];
  for (const [id, b] of summary.bounds) model.bounds.set(id, { min: mv(b.min), max: mv(b.max) });
  for (const [id, g] of summary.geomArea) model.geomArea.set(id, g);
  model.stats = { ...model.stats, meshCount: viewer.fragModels.get(key)?.items.size ?? 0, triCount: null, totalMs: Math.round(performance.now() - t0), convertMs: meta.convertMs };
  model.bundleMeta = { ...meta, summary };
  findStrays(model);
  return finishModel(model);
}

// Save any loaded model as a .ifcsfrag bundle (converting first if it was opened with web-ifc).
export async function saveFragmentsBundle(key = activeModel()?.key) {
  const m = state.models.find((x) => x.key === key);
  if (!m) return;
  try {
    let meta, frag;
    if (m.engine === 'fragments') {
      meta = m.bundleMeta;
      frag = await viewer.fragBuffer(key);
    } else {
      if (!m.sourceFile) throw new Error('the source IFC is not available in this session');
      emit('loading', { title: `Converting ${m.name}`, pct: 2, msg: 'IFC → .frag' });
      ({ frag } = await convertToFragments(m.sourceFile, (pct, stage) => emit('loading', { title: `Converting ${m.name}`, pct, msg: `${stage} ${pct}%` })));
      // geometry summary is rebuilt from the .frag when the bundle is opened (different frame)
      meta = { source: { name: m.name, size: m.size, lastModified: m.sourceFile.lastModified }, raw: rawFromModel(m), summary: null, createdAt: new Date().toISOString(), app: 'IFC Sentinel 1.0.0' };
    }
    const blob = await FS.encodeBundle(meta, frag);
    download(m.name.replace(/\.ifc$/i, '') + '.ifcsfrag', blob, 'application/octet-stream');
    toast(`Saved ${m.name.replace(/\.ifc$/i, '')}.ifcsfrag (${fmtBytes(blob.size)}) — opens without the IFC`, 'ok', 7000);
  } catch (err) {
    toast(`Could not save the Fragments bundle: ${err.message}`, 'err');
  } finally { emit('loading', null); }
}

function rawFromModel(m) {
  const { name, size, schema, units, application, fileDate, project, elements, geo, stats } = m;
  return { name, size, schema, units, application, fileDate, project, elements, props: [...m.props], geo, stats, coordinationMatrix: null };
}

export async function removeModel(key) {
  viewer.removeModel(key);
  state.models = state.models.filter((m) => m.key !== key);
  if (state.activeKey === key) state.activeKey = state.models[0]?.key || null;
  if (state.selection?.key === key) state.selection = null;
  state.edits = state.edits.filter((e) => e.key !== key);
  state.checks.results.clear();
  state.checks.activeFinding = null;
  state.clash = null;
  clearClashFocus(false);
  call('close', { key }).catch(() => {});
  emit('models'); emit('results'); emit('selection'); emit('edits');
  applyViewerState();
}

// ============================== selection ==============================

export function select(sel, { fly = false } = {}) {
  state.selection = sel && sel.key != null ? { key: sel.key, id: sel.id } : null;
  viewer.setSelected(state.selection ? `${state.selection.key}:${state.selection.id}` : null);
  if (fly && state.selection) viewer.fit([`${state.selection.key}:${state.selection.id}`]);
  emit('selection');
}

export function selectByKey(k, opts) {
  const [key, id] = k.split(':');
  select({ key, id: Number(id) }, opts);
}

export function elementByKey(k) {
  const [key, id] = String(k).split(':');
  const m = state.models.find((x) => x.key === key);
  return m ? { m, el: m.byId.get(Number(id)) } : null;
}

export function findByGuid(guid) {
  for (const m of state.models) { const el = m.byGuid.get(guid); if (el) return { m, el, k: `${m.key}:${el.id}` }; }
  return null;
}

// ============================== check runs (REQ-15…19) ==============================

let abortCtl = null;

export function gatewayRules() {
  return rulesFor(state.filters.gateway);
}

export function selectedRules() {
  const all = gatewayRules();
  const sel = all.filter((r) => state.checks.selected.has(r.id));
  return sel.length ? sel : all;
}

export async function runChecks(rules = selectedRules(), { quiet = false } = {}) {
  if (!state.models.length) { toast('Load an IFC model first', 'warn'); return; }
  if (state.checks.running) return;
  abortCtl = new AbortController();
  state.checks.running = true;
  state.checks.progress = { done: 0, total: rules.length };
  emit('run');
  const t0 = performance.now();
  log(`Running ${rules.length} checks (${state.filters.gateway} gateway) on ${state.models.map((m) => m.name).join(', ')}`);
  const { results, ms, aborted } = await runner(rules, {
    models: state.models, preset: preset(), gateway: state.filters.gateway, signal: abortCtl.signal,
    onProgress: (p) => { state.checks.progress = p; emit('run'); },
    onResult: (r) => { state.checks.results.set(r.checkId, r); },
  });
  state.checks.running = false;
  state.checks.lastRun = { at: new Date().toISOString(), ms: Math.round(performance.now() - t0), engineMs: ms, total: rules.length, completed: results.size, gateway: state.filters.gateway, aborted, heapMB: heapMB() };
  const tally = tallyResults();
  log(`${aborted ? '[ABORTED]' : '[DONE]'} ${results.size}/${rules.length} checks in ${ms} ms — pass ${tally.pass} · info ${tally.info} · warn ${tally.warn} · fail ${tally.fail}`, aborted ? 'w' : 'o');
  if (!quiet) toast(aborted ? `Run aborted after ${results.size} checks` : `${results.size} checks complete — ${tally.fail} non-compliant, ${tally.warn} for review`, aborted ? 'warn' : tally.fail ? 'warn' : 'ok');
  emit('run'); emit('results');
  applyViewerState();
}

export function abortRun() { abortCtl?.abort(); }

export function tallyResults(filter) {
  const t = { pass: 0, info: 0, warn: 0, fail: 0 };
  for (const r of state.checks.results.values()) {
    if (filter && !filter(ruleById.get(r.checkId))) continue;
    t[r.severity] = (t[r.severity] || 0) + 1;
  }
  return t;
}

export function heapMB() {
  const pm = performance.memory;
  return pm ? Math.round(pm.usedJSHeapSize / 1048576) : null;
}

// ============================== viewer colouring (REQ-8, 14, 18) ==============================

const TYPE_PALETTE = [0xffb779, 0x80cfff, 0x8ad987, 0xe1bee7, 0xffdf80, 0x7fdbda, 0xb8c4ff, 0xffab91, 0xc5e1a5, 0xf48fb1];

export function keysOfType(type) {
  const out = [];
  for (const m of state.models) for (const el of elementsOfType(m, type)) out.push(`${m.key}:${el.id}`);
  return out;
}

// Compute colour map + legend from the current focus, then push it to the viewer.
export function applyViewerState() {
  if (!viewer) return;
  const legend = { title: null, rows: [], sub: null };
  let colour = null, isolate = null;
  const af = state.checks.activeFinding;
  const cf = state.clashFocus;
  if (cf) {
    colour = new Map([[cf.a.k, 0xffb779], [cf.b.k, 0x80cfff]]);
    legend.title = `Clash #${cf.n}`;
    legend.rows.push({ colour: 0xffb779, label: `A · ${cf.a.type} ${cf.a.name}`.trim(), n: 1, keys: [cf.a.k] });
    legend.rows.push({ colour: 0x80cfff, label: `B · ${cf.b.type} ${cf.b.name}`.trim(), n: 1, keys: [cf.b.k] });
    legend.sub = `${cf.kind === 'contained' ? 'one inside the other' : 'hard clash'} · overlap ${Math.round(cf.depth * 1000)} mm`;
  } else if (af) {
    const res = state.checks.results.get(af.checkId);
    const f = res?.findings[af.index];
    if (f) {
      colour = new Map();
      for (const e of f.elements) colour.set(e.k, SEVERITY_COLOUR[f.severity]);
      legend.title = `${ruleById.get(af.checkId)?.id || af.checkId}`;
      legend.rows.push({ sev: f.severity, label: f.label, n: f.elements.length, keys: f.elements.map((e) => e.k) });
      legend.sub = f.code;
    }
  } else if (state.viewer.colourBy === 'severity' && state.checks.results.size) {
    colour = new Map();
    const worst = new Map();
    for (const r of state.checks.results.values()) for (const f of r.findings) for (const e of f.elements) {
      const prev = worst.get(e.k);
      if (!prev || SEVERITY_ORDER.indexOf(f.severity) > SEVERITY_ORDER.indexOf(prev)) worst.set(e.k, f.severity);
    }
    const bySev = { pass: [], info: [], warn: [], fail: [] };
    for (const [k, s] of worst) { colour.set(k, SEVERITY_COLOUR[s]); bySev[s].push(k); }
    legend.title = 'Compliance diagnostics';
    for (const s of ['pass', 'warn', 'fail', 'info']) legend.rows.push({ sev: s, n: bySev[s].length, keys: bySev[s] });
  } else if (state.activeRule) {
    const res = state.checks.results.get(state.activeRule);
    if (res) {
      colour = new Map();
      const bySev = {};
      for (const f of res.findings) for (const e of f.elements) { colour.set(e.k, SEVERITY_COLOUR[f.severity]); (bySev[f.severity] ||= []).push(e.k); }
      legend.title = state.activeRule;
      for (const s of ['pass', 'warn', 'fail', 'info']) if (bySev[s]) legend.rows.push({ sev: s, n: bySev[s].length, keys: bySev[s] });
    }
  }
  if (!colour && state.activeTypes.size) {
    colour = new Map();
    legend.title = 'Components';
    [...state.activeTypes].forEach((t, i) => {
      const c = TYPE_PALETTE[i % TYPE_PALETTE.length];
      const keys = keysOfType(t);
      for (const k of keys) colour.set(k, c);
      legend.rows.push({ colour: c, label: t, n: keys.length, keys });
    });
  }
  if (state.solo && colour) isolate = new Set(colour.keys());
  viewer.context = state.viewer.context;
  viewer.colour = colour && colour.size ? colour : null;
  viewer.isolate = isolate && isolate.size ? isolate : null;
  viewer.restyle();
  state.legend = colour ? legend : null;
  emit('legend');
}

export function focusFinding(checkId, index, { fly = true, switchTab = false } = {}) {
  clearClashFocus(false);
  state.checks.activeFinding = checkId == null ? null : { checkId, index };
  applyViewerState();
  emit('finding');
  const f = checkId != null ? state.checks.results.get(checkId)?.findings[index] : null;
  if (switchTab) setTab('takeoff');
  if (fly && f?.elements.length) requestAnimationFrame(() => viewer.fit(f.elements.map((e) => e.k)));
}

// ---- clash diagnostics ----
export function focusClash(r) {
  state.checks.activeFinding = null;
  state.clashFocus = r;
  setTab('takeoff');
  applyViewerState();
  viewer.setMarker(r.point);
  requestAnimationFrame(() => viewer.fit([r.a.k, r.b.k]));
  emit('clash');
}

export function clearClashFocus(restyle = true) {
  if (!state.clashFocus) return;
  state.clashFocus = null;
  viewer?.setMarker(null);
  if (restyle) applyViewerState();
  emit('clash');
}

export function issueFromClash(r) {
  focusClash(r);
  const mm = Math.round(r.depth * 1000);
  return newIssue({
    title: `Clash #${r.n}: ${r.a.type} × ${r.b.type}`,
    description: `${r.a.type} ${r.a.name} (${r.a.guid}) ${r.kind === 'contained' ? 'lies inside' : 'intersects'} ${r.b.type} ${r.b.name} (${r.b.guid}) — overlap ${mm} mm${r.a.storey || r.b.storey ? ` on ${r.a.storey || r.b.storey}` : ''}.`,
    priority: mm >= 50 ? 'High' : 'Medium',
    components: [r.a.guid, r.b.guid].filter(Boolean),
    comments: [{ guid: uuid(), author: 'IFC Sentinel', role: 'SYSTEM BOT', date: new Date().toISOString(), text: `Clash diagnostics (${state.clash?.rule || 'clash test'}, ${state.clash?.tolMM ?? '?'} mm tolerance) found ${r.kind === 'contained' ? 'one element inside the other' : 'intersecting geometry'}, overlap ≈ ${mm} mm.` }],
  });
}

export function setTab(tab) {
  state.tab = tab;
  emit('tab');
  if (tab === 'takeoff') requestAnimationFrame(() => viewer.resize());
}

// ============================== edits + export (REQ-27/28) ==============================

export function setPropValue(model, elId, pset, prop, value, vt) {
  const el = model.byId.get(elId);
  const psets = model.props.get(elId) || {};
  if (!model.props.has(elId)) model.props.set(elId, psets);
  const ps = psets[pset] || (psets[pset] = { props: {}, pids: {}, q: false, created: true });
  const old = prop in ps.props ? ps.props[prop] : undefined;
  const existing = state.edits.find((e) => e.key === model.key && e.elementId === elId && e.pset === pset && e.prop === prop);
  const coerced = coerce(value, vt || ps.pids?.[prop]?.[1], old);
  if (existing) existing.value = coerced;
  else state.edits.push({ key: model.key, file: model.name, elementId: elId, guid: el?.guid, type: el?.type, pset, prop, value: coerced, old, vt: vt || ps.pids?.[prop]?.[1] || (typeof coerced === 'boolean' ? 'BOOLEAN' : typeof coerced === 'number' ? 'REAL' : 'LABEL'), at: new Date().toISOString() });
  ps.props[prop] = coerced;
  ps.modified = true;
  model._levels = null;
  emit('edits'); emit('selection');
}

function coerce(value, vt, old) {
  const s = String(value).trim();
  if (/^(true|false)$/i.test(s) && (vt === 'BOOLEAN' || typeof old === 'boolean' || !vt)) return /^true$/i.test(s);
  if (s !== '' && !Number.isNaN(Number(s)) && (typeof old === 'number' || /MEASURE|REAL|INTEGER|Q_/i.test(vt || '') || !vt)) return Number(s);
  return s;
}

export function discardEdits() {
  for (const e of [...state.edits].reverse()) {
    const m = state.models.find((x) => x.key === e.key);
    const ps = m?.props.get(e.elementId)?.[e.pset];
    if (!ps) continue;
    if (e.old === undefined) delete ps.props[e.prop]; else ps.props[e.prop] = e.old;
    if (ps.created && !Object.keys(ps.props).length) delete m.props.get(e.elementId)[e.pset];
    ps.modified = false;
  }
  state.edits = [];
  emit('edits'); emit('selection');
  toast('Edits discarded', 'info');
}

export async function exportIfc(key = activeModel()?.key) {
  const m = state.models.find((x) => x.key === key);
  if (!m) return;
  const edits = state.edits.filter((e) => e.key === key);
  emit('loading', { title: `Exporting ${m.name}`, pct: 50, msg: `${edits.length} edits → IFC STEP` });
  try {
    const out = await call('export', { key, edits: edits.map(({ elementId, pset, prop, value, vt }) => ({ elementId, pset, prop, value, vt: String(vt || '').replace(/^Q_/, '') })), filename: m.name, file: m.sourceFile, units: m.units });
    const name = m.name.replace(/\.ifc$/i, '') + (edits.length ? '_patched' : '') + '.ifc';
    download(name, new Uint8Array(out.bytes), 'application/x-step');
    const r = out.report;
    log(`[EXPORT] ${name}: ${r.applied} values set, ${r.created} properties created (${r.psetsCreated} new psets)${r.errors.length ? `, ${r.errors.length} errors` : ''}`, r.errors.length ? 'w' : 'o');
    toast(`Exported ${name} — ${r.applied + r.created} of ${edits.length} edits written${r.errors.length ? `, ${r.errors.length} failed (see console)` : ''}`, r.errors.length ? 'warn' : 'ok', 7000);
    for (const e of r.errors) log(`[EXPORT ERROR] ${e}`, 'e');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'err');
  } finally { emit('loading', null); }
}

// ============================== issues (REQ-30/31) ==============================

export function saveIssues() { persist('issues'); emit('issues'); }

export function newIssue(partial = {}) {
  const now = new Date().toISOString();
  const vp = viewer.getViewpoint();
  const components = partial.components || (state.selection ? [elementByKey(`${state.selection.key}:${state.selection.id}`)?.el?.guid].filter(Boolean) : []);
  const issue = {
    guid: uuid(), number: (state.issues.reduce((a, i) => Math.max(a, i.number || 0), 0) || 0) + 1,
    title: partial.title || 'New issue', description: partial.description || '', status: 'Open',
    priority: partial.priority || 'Medium', stage: state.filters.gateway === 'construction' ? 'Construction Gateway' : 'Design Gateway',
    authority: partial.authority || null, labels: partial.authority ? [partial.authority] : [],
    author: state.author.name || 'Anonymous', role: state.author.role, createdAt: now, modifiedAt: now,
    comments: partial.comments || [],
    viewpoint: { ...vp, snapshot: viewer.snapshot(1280), components },
    finding: partial.finding || null,
  };
  state.issues.unshift(issue);
  state.activeIssue = issue.guid;
  saveIssues();
  return issue;
}

export function issueFromFinding(checkId, index) {
  const res = state.checks.results.get(checkId);
  const f = res?.findings[index];
  const rule = ruleById.get(checkId);
  if (!f) return;
  focusFinding(checkId, index, { fly: false });
  const keys = f.elements.map((e) => e.k);
  if (keys.length) viewer.fit(keys, { animate: false });
  const sevToPrio = { fail: rule?.priority === 'high' ? 'Critical' : 'High', warn: 'Medium', info: 'Low', pass: 'Low' };
  const delta = f.value != null && f.expected != null && typeof f.value === 'number' ? ` Measured ${f.value.toFixed(2)}${f.unit ? ' ' + f.unit : ''} vs ${Number(f.expected).toFixed(2)}${f.unit ? ' ' + f.unit : ''} required.` : '';
  return newIssue({
    title: f.label, description: `${rule?.title}: ${f.detail || rule?.summary || ''}${delta}`.trim(),
    priority: sevToPrio[f.severity], authority: rule?.authority, components: f.elements.map((e) => e.guid).filter(Boolean).slice(0, 200),
    finding: { checkId, code: f.code },
    comments: [{ guid: uuid(), author: 'IFC Sentinel', role: 'SYSTEM BOT', date: new Date().toISOString(), text: `Check ${checkId} reported ${f.severity.toUpperCase()} (${f.code}) during the ${state.filters.gateway} gateway run.${delta}` }],
  });
}

export function restoreIssueViewpoint(issue) {
  setTab('takeoff');
  requestAnimationFrame(() => {
    if (issue.viewpoint?.position) viewer.setViewpoint(issue.viewpoint);
    const keys = (issue.viewpoint?.components || []).map((g) => findByGuid(g)?.k).filter(Boolean);
    if (keys.length) {
      state.checks.activeFinding = null;
      const c = new Map(keys.map((k) => [k, 0xffb779]));
      viewer.colour = c; viewer.context = 'ghost'; viewer.restyle();
      state.legend = { title: `Issue #${issue.number || ''}`, rows: [{ colour: 0xffb779, label: issue.title, n: keys.length }] };
      emit('legend');
      if (!issue.viewpoint?.position) viewer.fit(keys);
    }
  });
}

// ============================== projects (REQ-32…34, 36) ==============================

export function buildProject() {
  const p = state.project;
  return {
    format: FORMAT, version: VERSION, app: 'IFC Sentinel 1.0.0',
    project: { name: p.name || activeModel()?.project?.name || 'Untitled project', gateway: state.filters.gateway, ref: p.ref, qp: p.qp },
    preset: preset()?.id || null,
    files: state.models.map((m) => ({ name: m.name, size: m.size, schema: m.schema, ...m.identity })),
    checks: [...state.checks.selected],
    selection: state.selection ? [elementByKey(`${state.selection.key}:${state.selection.id}`)?.el?.guid].filter(Boolean) : [],
    results: [...state.checks.results.values()].map((r) => ({ checkId: r.checkId, severity: r.severity, findings: r.findings.map((f) => ({ severity: f.severity, code: f.code, label: f.label, n: f.elements.length })) })),
    lastRun: state.checks.lastRun,
    edits: state.edits.map(({ file, guid, type, pset, prop, value, old, vt, at }) => ({ file, guid, type, pset, prop, value, old, vt, at })),
    issues: state.issues.map((i) => ({ ...i, viewpoint: i.viewpoint ? { ...i.viewpoint, snapshot: i.viewpoint.snapshot && i.viewpoint.snapshot.length < 600000 ? i.viewpoint.snapshot : null } : null })),
  };
}

let pendingProject = null;

export function loadProject(raw, { source = 'file' } = {}) {
  const p = migrate(raw);
  for (const w of p.warnings || []) toast(w, 'warn');
  state.project = { ...state.project, name: p.project.name, slug: p.slug || slugify(p.project.name), ref: p.project.ref || state.project.ref, qp: { ...state.project.qp, ...(p.project.qp || {}) } };
  persist('project');
  if (p.project.gateway) { state.filters.gateway = p.project.gateway; persist('filters'); }
  if (p.preset && state.presetsDoc?.presets[p.preset]) { state.presetId = p.preset; persist('preset'); }
  if (p.checks?.length) { state.checks.selected = new Set(p.checks); persist('checks'); }
  if (p.issues?.length) {
    const known = new Set(state.issues.map((i) => i.guid));
    for (const i of p.issues) if (!known.has(i.guid)) state.issues.push(i);
    saveIssues();
  }
  pendingProject = p;
  for (const m of state.models) matchPendingProject(m);
  emit('project'); emit('filters');
  toast(`Project "${p.project.name}" loaded from ${source}${p.files.length ? ` — ${p.files.length} file record${p.files.length > 1 ? 's' : ''}` : ''}`, 'ok');
  if (p.files.length && !state.models.length) toast(`Now add the IFC file${p.files.length > 1 ? 's' : ''}: ${p.files.map((f) => f.name).join(', ')}`, 'info', 9000);
  return p;
}

// Identity check when a model meets a project record (REQ-33/34)
function matchPendingProject(model) {
  const p = pendingProject;
  if (!p?.files?.length || !model.identity) return;
  let best = null;
  for (const rec of p.files) {
    const r = matchIdentity(rec, model.identity);
    if (!best || r.similarity > best.r.similarity) best = { rec, r };
  }
  if (!best) return;
  const { rec, r } = best;
  model.projectMatch = { record: rec.name, ...r };
  const pct = (r.similarity * 100).toFixed(0);
  if (rec.name === model.name && r.verdict === 'different') toast(`⚠ ${model.name} on disk is NOT the model recorded in this project (${pct}% element overlap). Same name, different content.`, 'err', 12000);
  else if (rec.name !== model.name && (r.verdict === 'identical' || r.verdict === 'revision')) toast(`Recognised ${model.name} as "${rec.name}" (renamed re-export, ${pct}% element sketch match).`, 'ok', 9000);
  else if (r.verdict === 'revision') toast(`${model.name}: revision of the recorded model (${pct}% sketch match).`, 'info', 7000);
  else if (r.verdict === 'identical') log(`[IDENTITY] ${model.name} matches the project record exactly`, 'o');
  log(`[IDENTITY] ${model.name} vs record "${rec.name}": ${r.verdict}, sketch ${pct}%, project GUID ${r.sameProject ? 'match' : 'differs'}`);
  // re-apply edits recorded against this file
  const edits = (p.edits || []).filter((e) => e.file === rec.name);
  let applied = 0;
  for (const e of edits) {
    const el = model.byGuid.get(e.guid);
    if (el) { setPropValue(model, el.id, e.pset, e.prop, e.value, e.vt); applied++; }
  }
  if (applied) toast(`Re-applied ${applied} recorded edits to ${model.name}`, 'info');
  emit('models');
}

// ---- VPS store ----
export async function vpsHealth() {
  // GitHub Pages is static-only: no /api there, so don't probe (a 404 would hit the console).
  if (location.hostname.endsWith('.github.io')) { state.vps = { ok: false, info: null }; emit('vps'); return; }
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    const json = (r.headers.get('content-type') || '').includes('application/json');
    state.vps = { ok: r.ok && json, info: json ? await r.json() : null };
  } catch { state.vps = { ok: false, info: null }; }
  emit('vps');
}

export async function saveToVps() {
  const proj = buildProject();
  const slug = state.project.slug || slugify(proj.project.name);
  const r = await fetch(`/api/projects/${slug}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(proj) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  state.project.slug = slug;
  state.project.lastCommit = j.commit;
  persist('project');
  log(`[VPS] Saved project ${slug} → commit ${j.commit}`, 'o');
  emit('project'); vpsHealth();
  return j;
}

export async function listVpsProjects() {
  const r = await fetch('/api/projects');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function loadVpsProject(slug, rev) {
  const r = await fetch(`/api/projects/${slug}${rev ? `?rev=${rev}` : ''}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const p = loadProject(await r.json(), { source: `VPS (${slug}${rev ? '@' + rev : ''})` });
  state.project.slug = slug;
  persist('project');
  return p;
}

export async function shareRun() {
  const body = {
    kind: 'run', project: buildProject().project, files: state.models.map((m) => ({ name: m.name, schema: m.schema, elements: m.elements.length })),
    lastRun: state.checks.lastRun,
    results: [...state.checks.results.values()].map((r) => ({ checkId: r.checkId, severity: r.severity, ms: r.ms, findings: r.findings.map((f) => ({ severity: f.severity, code: f.code, label: f.label, detail: f.detail, value: f.value, expected: f.expected, unit: f.unit, guids: f.elements.slice(0, 50).map((e) => e.guid) })) })),
  };
  const r = await fetch('/api/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return `${location.origin}${location.pathname}?share=${j.id}`;
}

// ---- presets ----
export async function loadPresets() {
  try {
    const r = await fetch('data/value-presets.json', { cache: 'no-store' });
    state.presetsDoc = await r.json();
    if (state.presetId && !state.presetsDoc.presets[state.presetId]) state.presetId = null;
  } catch (err) {
    toast('Could not load value presets', 'warn');
  }
  emit('presets');
}

export async function savePresets(doc) {
  const r = await fetch('/api/presets', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  state.presetsDoc = doc;
  emit('presets');
  return j;
}

// ---- plan view helper ----
export function planLevels() {
  const out = [];
  for (const m of state.models) for (const l of storeyLevels(m)) out.push({ ...l, model: m });
  return out.sort((a, b) => a.y - b.y);
}

export { typeFamily };
