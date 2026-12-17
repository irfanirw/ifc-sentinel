// IFC Sentinel — shell: boot, header, rail, menus, drag-and-drop, memory, share view.

import { state, emit, on, persist, log, consoleLines, activeModel, preset } from './state.js';
import { h, icon, mount, $, $$, openMenu, openSheet, toast, installTooltips, download, fmtBytes, ago, lsSet } from './util/dom.js';
import { Viewer } from './viewer.js';
import * as A from './actions.js';
import { initLeftPanel, openDashboard } from './ui/lpanel.js';
import { initViewerUI, renderHud } from './ui/viewer-ui.js';
import { initInspector } from './ui/inspector.js';
import { initCompliance, presetSheet } from './ui/compliance.js';
import { initIssues, ensureAuthor } from './ui/issues.js';
import { initReport } from './ui/report.js';
import { initClash, toggleClash } from './ui/clash.js';
import { MANIFEST, AUTHORITIES, AUTHORITY_NAME, rulesFor } from './checks/manifest.js';
import { SEVERITY_SHORT } from './checks/severity.js';
import { slugify } from './project.js';
import * as FS from './frag/store.js';
import { filterTree, tokens } from './util/tree-filter.js';

const viewer = new Viewer($('#canvas'), {
  onPick: (hit) => { A.select(hit ? { key: hit.key, id: hit.id } : null); },
});
A.setViewer(viewer);
window.__sentinel = { state, viewer, A }; // handy for debugging from the console

installTooltips();
initViewerUI(viewer);
initLeftPanel();
initInspector();
initCompliance();
initIssues();
initReport();
initClash();

// ---------------------------------------------------------------- tabs
function renderTab() {
  for (const b of $$('#tabs-main button')) b.classList.toggle('active', b.dataset.tab === state.tab);
  for (const v of $$('.view')) v.classList.toggle('active', v.dataset.view === state.tab);
  if (state.tab === 'takeoff') requestAnimationFrame(() => viewer.resize());
  const rail = { takeoff: 'tree', compliance: 'rules', issues: null, report: 'reports' }[state.tab];
  for (const b of $$('#rail button')) b.classList.toggle('active', b.dataset.rail === rail);
  history.replaceState(null, '', `#${state.tab}`);
}
on('tab', renderTab);
$('#tabs-main').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) A.setTab(b.dataset.tab); });

// ---------------------------------------------------------------- header
$('#hdr').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'add-ifc') $('#file-input').click();
  else if (act === 'add-menu') openMenu(b, [
    { icon: 'upload_file', label: 'Add IFC file(s)…', hint: 'local, no upload', action: () => $('#file-input').click() },
    { icon: 'apartment', label: 'Load demo model', hint: 'Marina South Tower A', action: () => A.loadDemo() },
    '-',
    { header: 'Fragments engine (large models)' },
    { icon: 'bolt', label: 'Open with Fragments engine…', hint: `auto ≥ ${state.frag.thresholdMB < 0 ? 'off' : `${state.frag.thresholdMB} MB`}`, action: () => $('#frag-input').click() },
    { icon: 'deployed_code_update', label: 'Open Fragments bundle (.ifcsfrag)…', action: () => $('#file-input').click() },
    { icon: 'save_as', label: 'Save as Fragments bundle', hint: activeModel() ? activeModel().name : '', disabled: !state.models.length, action: () => A.saveFragmentsBundle() },
    { icon: 'cached', label: 'Fragments cache…', action: fragCacheSheet },
    '-',
    { icon: 'folder_open', label: 'Open project file…', action: () => $('#project-input').click() },
    { icon: 'save', label: 'Save project file', disabled: !state.models.length, action: saveProjectFile },
    { icon: 'cloud', label: 'Projects on VPS…', hint: 'Hermes Git', action: projectsSheet },
    { icon: 'cloud_upload', label: 'Save project to VPS', disabled: !state.models.length, action: async () => { try { const j = await A.saveToVps(); toast(`Saved to VPS — commit ${j.commit}`, 'ok'); } catch (err) { toast(`VPS save failed: ${err.message}`, 'err'); } } },
    '-',
    { icon: 'download', label: 'Export IFC (with edits)', disabled: !state.models.length, action: () => A.exportIfc() },
    { icon: 'delete', label: 'Unload all models', disabled: !state.models.length, action: () => { for (const m of [...state.models]) A.removeModel(m.key); } },
  ]);
  else if (act === 'model-menu') openMenu(b, state.models.length ? [
    { header: 'Loaded models' },
    ...state.models.map((m) => ({ icon: m.key === state.activeKey ? 'radio_button_checked' : 'radio_button_unchecked', label: m.name, hint: `${m.engine === 'fragments' ? 'Fragments · ' : ''}${m.schema} · ${fmtBytes(m.size)}`, action: () => { state.activeKey = m.key; emit('models'); } })),
    '-',
    { icon: 'info', label: 'Model information…', action: modelInfo },
    { icon: 'account_tree', label: 'Spatial hierarchy…', action: treeSheet },
    { icon: 'dashboard', label: 'Dashboard…', action: openDashboard },
    { icon: 'close', label: `Unload ${activeModel()?.name}`, action: () => A.removeModel(state.activeKey) },
  ] : [{ icon: 'upload_file', label: 'Add IFC file(s)…', action: () => $('#file-input').click() }, { icon: 'apartment', label: 'Load demo model', action: () => A.loadDemo() }]);
  else if (act === 'settings') settingsSheet();
  else if (act === 'author') ensureAuthor(() => settingsSheet());
});
on('models', () => {
  const m = activeModel();
  $('#mp-name').textContent = m ? m.name : 'No model loaded';
  $('#model-picker').title = m ? `${m.name} · ${m.schema} · ${fmtBytes(m.size)}` : '';
});
on('author', renderAvatar);
function renderAvatar() {
  const a = $('#avatar');
  if (state.author.name) mount(a, state.author.name.split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase());
  else mount(a, icon('person'));
  a.title = state.author.name ? `${state.author.name} (${state.author.role || '—'})` : 'Set author for BCF';
}
renderAvatar();

$('#file-input').addEventListener('change', (e) => { A.loadFiles(e.target.files); e.target.value = ''; });
$('#frag-input').addEventListener('change', (e) => { A.loadFiles(e.target.files, { engine: 'fragments' }); e.target.value = ''; });
$('#project-input').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { A.loadProject(JSON.parse(await f.text()), { source: f.name }); } catch (err) { toast(`Not a project file: ${err.message}`, 'err'); }
});
$('#dropzone').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b?.dataset.act === 'add-ifc') $('#file-input').click();
  if (b?.dataset.act === 'load-demo') A.loadDemo();
});

// drag & drop anywhere
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('#app').classList.add('dragging'); } });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#app').classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0; $('#app').classList.remove('dragging');
  const files = [...(e.dataTransfer?.files || [])];
  const proj = files.find((f) => /\.(json|ifcsentinel)$/i.test(f.name));
  const bcf = files.find((f) => /\.bcf(zip)?$/i.test(f.name));
  if (proj) try { A.loadProject(JSON.parse(await proj.text()), { source: proj.name }); } catch (err) { toast(`Not a project file: ${err.message}`, 'err'); }
  if (bcf) { const dt = new DataTransfer(); dt.items.add(bcf); $('#bcf-input').files = dt.files; $('#bcf-input').dispatchEvent(new Event('change')); }
  if (files.some((f) => /\.(ifc|ifcsfrag)$/i.test(f.name))) { A.setTab('takeoff'); A.loadFiles(files); }
});

function saveProjectFile() {
  const p = A.buildProject();
  download(`${slugify(p.project.name)}.ifcsentinel.json`, JSON.stringify(p, null, 2), 'application/json');
  toast('Project file saved', 'ok');
}

// ---------------------------------------------------------------- rail
$('#rail').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-rail]');
  if (!b) return;
  const r = b.dataset.rail;
  if (r === 'tree') { A.setTab('takeoff'); if (state.models.length) treeSheet(); }
  else if (r === 'rules') { A.setTab('compliance'); rulesSheet(); }
  else if (r === 'clash') toggleClash();
  else if (r === 'spatial') { A.setTab('takeoff'); state.ltab = 'queries'; emit('filters'); setTimeout(() => $('#lpanel-body .search input')?.focus(), 50); }
  else if (r === 'ids') toast('IDS Specifications is planned for v2 (P2).', 'info');
  else if (r === 'reports') A.setTab('report');
  else if (r === 'terminal') toggleTerminal();
  else if (r === 'help') helpSheet();
});

// ---------------------------------------------------------------- terminal
function toggleTerminal(force) {
  const t = $('#terminal');
  t.hidden = force != null ? !force : !t.hidden;
  $('#rail [data-rail="terminal"]').classList.toggle('active', !t.hidden);
  renderTerminal();
}
function renderTerminal() {
  const t = $('#terminal');
  if (t.hidden) return;
  const body = $('#term-body');
  mount(body, consoleLines.map((l) => h('div', { class: l.level === 'e' ? 'e' : l.level === 'w' ? 'w' : l.level === 'o' ? 'o' : '' }, `${l.t}  ${l.msg}`)));
  $('#term-count').textContent = `${consoleLines.length} lines`;
  body.scrollTop = body.scrollHeight;
}
on('console', renderTerminal);
$('#terminal').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b?.dataset.act === 'term-close') toggleTerminal(false);
  if (b?.dataset.act === 'term-clear') { consoleLines.length = 0; renderTerminal(); }
});

// ---------------------------------------------------------------- sheets
function treeSheet() {
  const m = activeModel();
  if (!m) return;
  const kids = new Map();
  for (const el of m.elements) { if (el.parent == null) continue; if (!kids.has(el.parent)) kids.set(el.parent, []); kids.get(el.parent).push(el); }
  const roots = m.elements.filter((e) => e.type === 'IfcProject');
  const LIMIT = 500;
  let f = null; // null = unfiltered; else { hits, keep, toks } from filterTree
  // Highlight every query token inside a label.
  const label = (text, hit = true) => {
    text = String(text ?? '');
    if (!f || !hit) return text;
    const low = text.toLowerCase(), marks = [];
    for (const t of f.toks) for (let i = low.indexOf(t); i >= 0; i = low.indexOf(t, i + t.length)) marks.push([i, i + t.length]);
    if (!marks.length) return text;
    marks.sort((a, b) => a[0] - b[0]);
    const out = []; let at = 0;
    for (const [a, b] of marks) { if (b <= at) continue; const s0 = Math.max(a, at); if (s0 > at) out.push(text.slice(at, s0)); out.push(h('mark', text.slice(s0, b))); at = b; }
    if (at < text.length) out.push(text.slice(at));
    return out;
  };
  const leaf = (el) => h(`div.leaf${f?.hits.has(el.id) ? '.hit' : ''}`, { title: el.guid, on: { click: () => { A.setTab('takeoff'); A.select({ key: m.key, id: el.id }, { fly: true }); } } },
    h('span.ty', label(el.type, f?.hits.has(el.id))), ' ', label(el.longName || el.name || el.guid, f?.hits.has(el.id)));
  const more = (n) => n > 0 ? h('div.leaf.dim', `+${n} more — refine the search`) : null;
  // `all`: under a matching container, show its whole subtree (collapsed) so the hit can be browsed.
  const node = (el, depth, all = false) => {
    const sub = all || !!f?.hits.has(el.id);
    const ch = (kids.get(el.id) || []).filter((c) => !f || sub || f.keep.has(c.id));
    const open = !f ? depth < 3 : !all;
    if (!ch.length) return leaf(el);
    const groups = new Map();
    for (const c of ch) { if (!groups.has(c.type)) groups.set(c.type, []); groups.get(c.type).push(c); }
    return h('details', { open },
      h(`summary${f?.hits.has(el.id) ? '.hit' : ''}`, h('span.ty', label(el.type, f?.hits.has(el.id))), ' ', label(el.longName || el.name || el.guid, f?.hits.has(el.id)), h('span.dim', ` (${ch.length})`)),
      [...groups.entries()].map(([t, list]) => /IfcSpace|IfcBuildingStorey|IfcBuilding|IfcSite/.test(t) ? list.map((c) => node(c, depth + 1, sub))
        : h('details', { open: !!f && !sub }, h('summary', h('span.ty', label(t, !sub)), h('span.dim', ` (${list.length})`)), list.slice(0, LIMIT).map((c) => node(c, depth + 1, sub)), more(list.length - LIMIT))));
  };
  const tree = h('div.tree');
  const count = h('span.dim.tree-count');
  const render = () => {
    if (!roots.length) { mount(tree, h('div.dim', 'No IfcProject root found.')); count.textContent = ''; return; }
    const shown = roots.filter((r) => !f || f.keep.has(r.id));
    count.textContent = f ? `${f.hits.size.toLocaleString()} match${f.hits.size === 1 ? '' : 'es'}` : `${m.elements.length.toLocaleString()} elements`;
    mount(tree, shown.length ? shown.map((r) => node(r, 0)) : h('div.tree-empty.dim', icon('search_off'), `No elements match “${input.value.trim()}”.`));
  };
  const input = h('input', { type: 'search', placeholder: 'Filter by name, IFC class or GUID…', 'aria-label': 'Filter spatial hierarchy', autocomplete: 'off', spellcheck: false });
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { const r = filterTree(m.elements, input.value); f = r && { ...r, toks: tokens(input.value) }; render(); }, 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; f = null; render(); }
    if (e.key === 'Enter') tree.querySelector('.hit')?.click();
  });
  const bar = h('div.tree-bar', h('div.search', icon('search'), input), count);
  render();
  openSheet({ title: `Spatial hierarchy — ${m.name}`, icon: 'account_tree', wide: true, body: h('div', bar, tree) });
  input.focus();
}

function rulesSheet() {
  const gw = state.filters.gateway;
  const rules = rulesFor(gw);
  openSheet({ title: `Validation rules — ${gw === 'design' ? 'Design' : 'Construction'} Gateway (${rules.length})`, icon: 'rule', wide: true,
    body: [h('div.dim', { style: { marginBottom: '10px' } }, 'Hardcoded Singapore check set. Each rule is a manifest row; its implementation module is lazy-loaded on first run.'),
      AUTHORITIES.map((a) => {
        const rs = rules.filter((r) => r.authority === a);
        return h('details', { open: false, style: { marginBottom: '6px' } },
          h('summary', { style: { cursor: 'pointer', padding: '6px 0', fontWeight: 600 } }, h('span.auth.' + a.replace('-', ''), a), ` ${AUTHORITY_NAME[a]} — ${rs.length} rules`),
          h('table.lv', h('tr', h('th', 'ID'), h('th', 'Title'), h('th', 'Priority'), h('th', 'Applies to'), h('th', 'Result')),
            rs.map((r) => { const res = state.checks.results.get(r.id); return h('tr', h('td.mono', r.id), h('td', { title: r.summary }, r.title), h('td', { class: `prio-${r.priority}` }, r.priority), h('td.mono', r.requires.entities.join(', ')), h('td', res ? h(`span.sev.${res.severity}`, SEVERITY_SHORT[res.severity]) : h('span.dim', '—'))); })));
      })] });
}

function modelInfo() {
  const m = activeModel();
  if (!m) return;
  const types = [...m.byType.entries()].sort((a, b) => b[1].length - a[1].length);
  const kv = (k, v) => h('div.kv', h('span.k', k), h('span.v', v ?? '—'));
  openSheet({ title: m.name, icon: 'info', wide: true, body: [
    h('div.form-grid',
      h('div', kv('Schema', m.schema), kv('Size', fmtBytes(m.size)), kv('Authoring tool', m.application), kv('File date', m.fileDate), kv('Length unit', m.units.lengthName), kv('Project', m.project?.name), kv('Project GUID', m.project?.guid)),
      h('div', kv('Engine', m.engine === 'fragments' ? `That Open Fragments 3.4.7${m.fromCache ? ' (from cache)' : m.bundleName ? ` (bundle ${m.bundleName})` : ''}` : 'web-ifc 0.0.77 (direct tessellation)'), kv('Entities indexed', m.elements.length.toLocaleString()), kv('STEP lines', m.stats.lineCount?.toLocaleString()), kv('Property sets', m.stats.psetCount?.toLocaleString()), kv(m.engine === 'fragments' ? 'Items with geometry / .frag' : 'Meshes / triangles', m.engine === 'fragments' ? `${m.stats.meshCount.toLocaleString()} / ${fmtBytes(m.fragSize)}` : `${m.stats.meshCount.toLocaleString()} / ${m.stats.triCount.toLocaleString()}`), kv(m.engine === 'fragments' ? 'Open time' : 'Parse / total', m.engine === 'fragments' ? `${(m.stats.totalMs / 1000).toFixed(2)} s${m.stats.convertMs && !m.fromCache ? ` (conversion ${(m.stats.convertMs / 1000).toFixed(1)} s)` : ''}` : `${m.stats.parseMs} ms / ${m.stats.totalMs} ms`), kv('Source IFC in session', m.sourceFile ? 'yes — edits can be exported' : 'no — edits cannot be exported'), kv('Stray elements', m.strays.length), kv('CRS', m.geo?.crs?.name || 'not geo-referenced'))),
    m.projectMatch ? h('div.detail-block', { style: { marginTop: '10px' } }, `Identity vs project record "${m.projectMatch.record}": ${m.projectMatch.verdict} — ${(m.projectMatch.similarity * 100).toFixed(1)}% element sketch overlap, project GUID ${m.projectMatch.sameProject ? 'matches' : 'differs'}.`) : null,
    h('div.sect-h', { style: { marginTop: '12px' } }, 'Entity classes'),
    h('div.chips', types.map(([t, l]) => h('span.chip', t, h('span.n', `(${l.length})`)))),
  ] });
}

async function projectsSheet() {
  let list = [];
  try { list = await A.listVpsProjects(); } catch (err) { toast(`VPS store unavailable: ${err.message}`, 'err'); return; }
  const body = h('div');
  const showHistory = async (slug, row) => {
    const r = await fetch(`/api/projects/${slug}/history`);
    const hist = await r.json();
    mount(row, hist.map((c) => h('div.guid-row', { on: { click: async () => { try { await A.loadVpsProject(slug, c.hash); sheet.close(); } catch (err) { toast(err.message, 'err'); } } } }, icon('commit'), h('span.g', `${c.hash} · ${c.subject}`), h('span.ty', ago(c.date)))));
  };
  mount(body, list.length ? list.map((p) => {
    const hist = h('div', { style: { marginLeft: '24px' } });
    return h('div', { style: { marginBottom: '8px' } },
      h('div.guid-row', { on: { click: async () => { try { await A.loadVpsProject(p.slug); sheet.close(); } catch (err) { toast(err.message, 'err'); } } } },
        icon('folder'), h('span.g', h('b', p.name), h('span.dim', ` · ${p.files.join(', ') || 'no files'} · ${p.gateway || ''}`)), h('span.ty', ago(p.savedAt)),
        h('button.icon-btn.sm', { title: 'History', on: { click: (e) => { e.stopPropagation(); showHistory(p.slug, hist); } } }, icon('history'))),
      hist);
  }) : h('div.empty', icon('cloud_off'), 'No projects on the VPS yet. Load a model, then "Save project to VPS".'));
  const sheet = openSheet({ title: 'Projects on Hermes VPS (git store)', icon: 'cloud', wide: true, body,
    actions: state.models.length ? [{ label: 'Save current project', icon: 'cloud_upload', kind: 'btn-primary', action: async () => { try { const j = await A.saveToVps(); toast(`Saved — commit ${j.commit}`, 'ok'); } catch (err) { toast(err.message, 'err'); return true; } } }] : [] });
}

function settingsSheet() {
  const name = h('input', { value: state.author.name || '', placeholder: 'Your name' });
  const role = h('input', { value: state.author.role || '', placeholder: 'Role' });
  const budget = h('input', { type: 'number', min: 256, step: 256, value: state.memory.budgetMB });
  const pname = h('input', { value: state.project.name || activeModel()?.project?.name || '' });
  const slug = h('input', { value: state.project.slug || '', placeholder: 'auto from project name' });
  const fragT = h('input', { type: 'number', min: -1, step: 10, value: state.frag.thresholdMB });
  const fragCap = h('input', { type: 'number', min: 128, step: 256, value: state.frag.cacheMB });
  const fragCache = h('input', { type: 'checkbox', checked: state.frag.cache });
  openSheet({ title: 'Settings', icon: 'settings', body: [
    h('div.form-grid', h('div.form-row', h('label', 'Author name (BCF)'), name), h('div.form-row', h('label', 'Role'), role)),
    h('div.form-grid', h('div.form-row', h('label', 'Project name'), pname), h('div.form-row', h('label', 'VPS project id'), slug)),
    h('div.form-grid',
      h('div.form-row', h('label', 'Fragments engine from (MB)'), fragT, h('div.hint', 'IFCs at or above this size open with That Open Fragments. -1 = only when chosen from the Add menu; 0 = always.')),
      h('div.form-row', h('label', 'Fragments cache cap (MB)'), fragCap, h('div.hint', h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', textTransform: 'none', letterSpacing: 0 } }, fragCache, 'Cache converted models in this browser (IndexedDB)')))),
    h('div.form-row', h('label', 'Memory budget (MB)'), budget, h('div.hint', 'The header bar warns at 70% and 90% of this budget. Parsing happens in your browser, so the device sets the real limit.')),
    h('div.form-row', h('label', 'Value presets'), h('button.btn.btn-ghost', { on: { click: () => presetSheet() } }, icon('tune'), `Edit presets (active: ${preset()?.id || '—'})`)),
    h('div.form-row', h('label', 'Local data'), h('button.btn.btn-ghost', { on: { click: () => { if (confirm('Clear issues, filters, selection and saved views stored in this browser?')) { for (const k of Object.keys(localStorage)) if (k.startsWith('ifcs.')) localStorage.removeItem(k); location.reload(); } } } }, icon('delete_sweep'), 'Clear browser storage')),
    h('div.dim.mono', { style: { fontSize: '11.5px' } }, `IFC Sentinel v1.0.0 · server ${state.vps.info ? `${state.vps.info.hostname} ${state.vps.info.host}:${state.vps.info.port}` : 'offline'} · store HEAD ${state.vps.info?.store?.head || '—'}`)],
    actions: [{ label: 'Save', kind: 'btn-primary', icon: 'check', action: () => {
      state.author = { name: name.value.trim(), role: role.value.trim() }; persist('author'); emit('author');
      state.memory.budgetMB = Math.max(256, Number(budget.value) || 4096); lsSet('ifcs.budget', state.memory.budgetMB);
      state.frag = { thresholdMB: Math.max(-1, Number(fragT.value)), cacheMB: Math.max(128, Number(fragCap.value) || 2048), cache: fragCache.checked }; persist('frag');
      state.project = { ...state.project, name: pname.value.trim(), slug: slugify(slug.value.trim() || pname.value.trim()) }; persist('project'); emit('project');
      tickMemory();
    } }] });
}

async function fragCacheSheet() {
  const list = await FS.cacheList();
  const total = list.reduce((a, r) => a + r.bytes, 0);
  const body = h('div');
  const render = (rows) => mount(body,
    h('p.dim', `Converted models are kept in this browser (IndexedDB) so reopening the same IFC skips the conversion. ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} · ${fmtBytes(rows.reduce((a, r) => a + r.bytes, 0))} of a ${state.frag.cacheMB} MB cap (least recently used are evicted).`),
    rows.length ? h('table.lv', h('tr', h('th', 'Model'), h('th', 'Schema'), h('th.num', 'Elements'), h('th.num', 'Size'), h('th', 'Last used'), h('th', '')),
      rows.map((r) => h('tr', h('td', r.name), h('td', r.schema || '—'), h('td.num', r.elements?.toLocaleString() ?? '—'), h('td.num', fmtBytes(r.bytes)), h('td', ago(r.lastUsed)),
        h('td', h('button.icon-btn.sm', { title: 'Remove from cache', on: { click: async () => { await FS.cacheDelete(r.key); render(await FS.cacheList()); } } }, icon('delete'))))))
      : h('div.empty', icon('cached'), 'Nothing cached yet. Open a large IFC (or use Add ▾ → Open with Fragments engine).'));
  render(list);
  openSheet({ title: 'Fragments cache', icon: 'cached', wide: true, body,
    actions: total ? [{ label: 'Clear cache', icon: 'delete_sweep', action: async () => { await FS.cacheClear(); toast('Fragments cache cleared', 'ok'); } }] : [] });
}

function helpSheet() {
  const li = (k, v) => h('div.kv', h('span.k', k), h('span.v', { style: { textAlign: 'left' } }, v));
  openSheet({ title: 'IFC Sentinel — help', icon: 'help', wide: true, body: [
    h('p', 'Drop one or more ', h('b', '.ifc'), ' files anywhere. Parsing runs in your browser (web-ifc WASM in a worker) — the model never leaves this device. The VPS only serves the app, the shared value presets, the git-backed project store and share links.'),
    h('div.sect-h', 'Workflow'),
    li('1 · Takeoff & Viewer', 'Filter by gateway → authority → priority; click component chips to colour a population, solo to isolate; click a property query to colour coverage. Click an element to inspect and edit properties.'),
    li('2 · Compliance Engine', 'Run the hardcoded Singapore gateway (Design 75 / Construction 158). Click a finding for the differential, GUIDs and computation log; "3D" highlights the failing elements.'),
    li('3 · Issues & BCF', 'Raise issues from the viewport or from findings (snapshot + linked GUIDs). Import / export BCF 2.1 packages.'),
    li('4 · Readiness Report', 'Summary by authority, integrity hash, takeoff, blocking failures, QP declaration. "Export official PDF" uses the browser print dialog.'),
    li('Clash diagnostics', 'Rail → Clash Diagnostics: pick a rule set (MEP vs Structure, MEP vs MEP, …) or custom classes, optionally set A and B to different models, and run. Touching faces and doors/windows in their host walls are not clashes. Click a clash to isolate it in 3D; set its status or raise a BCF issue.'),
    li('Large models', 'IFCs over the Settings threshold (default 40 MB) open with the Fragments engine: converted once in a background worker, cached in this browser, and saveable as a .ifcsfrag bundle that opens without the IFC (Add ▾ menu).'),
    h('div.sect-h', { style: { marginTop: '12px' } }, 'Viewer'),
    li('Mouse', 'Left-drag orbit · right-drag / two-finger pan · wheel zoom · click select · double-click zoom to element'),
    li('Rail', 'Collapse · Fit · Spaces · View context (normal / ghost / hidden) · Section cut (click a face) · Plan per level · Survey outlines · Show all · Colour by'),
    li('Keys', 'F fit · S spaces · C section · P plan · Esc clear selection · 1–4 tabs · ` console'),
    h('div.sect-h', { style: { marginTop: '12px' } }, 'Caveats'),
    h('p.dim', 'Checks are screening aids for CORENET X pre-submission coordination. Geometric checks (setbacks, travel distance, overlaps) use plan bounding boxes; thresholds come from the shared value presets. The QP remains responsible for statutory interpretation.')] });
}

// ---------------------------------------------------------------- memory (REQ-2)
let memLevel = 0;
function tickMemory() {
  const pm = performance.memory;
  const geo = viewer.geomBytes / 1048576;
  const used = pm ? pm.usedJSHeapSize / 1048576 + geo : state.models.reduce((a, m) => a + (m.size / 1048576) * 3, 0) + geo;
  state.memory.usedMB = Math.round(used);
  const b = state.memory.budgetMB;
  const pct = Math.min(100, (100 * used) / b);
  $('#mem-val').textContent = `${state.memory.usedMB} / ${b} MB`;
  $('#mem-fill').style.width = `${pct}%`;
  const mem = $('#mem');
  mem.classList.toggle('warn', pct >= 70 && pct < 90);
  mem.classList.toggle('crit', pct >= 90);
  mem.title = `${pm ? 'JS heap' : 'Estimated'} ${state.memory.usedMB} MB incl. ${Math.round(geo)} MB geometry · budget ${b} MB`;
  const level = pct >= 90 ? 2 : pct >= 70 ? 1 : 0;
  if (level > memLevel) toast(level === 2 ? `Memory at ${Math.round(pct)}% of budget — unload a model before adding more.` : `Memory at ${Math.round(pct)}% of the ${b} MB budget.`, level === 2 ? 'err' : 'warn', 8000);
  memLevel = level;
}
setInterval(tickMemory, 2000);
tickMemory(); // replace the static placeholder in index.html straight away
on('models', tickMemory);

// ---------------------------------------------------------------- VPS chip
function renderHost() {
  const chip = $('#host-chip');
  chip.classList.toggle('ok', !!state.vps.ok);
  chip.classList.toggle('down', state.vps.ok === false);
  $('#host-ip').textContent = state.vps.info?.host && state.vps.info.host !== '0.0.0.0' ? state.vps.info.host : location.hostname;
  chip.title = state.vps.ok ? `VPS online · ${state.vps.info.hostname} · store HEAD ${state.vps.info.store?.head || '—'}` : 'VPS API unreachable — working offline';
}
on('vps', renderHost);
$('#host-chip').addEventListener('click', projectsSheet);

// ---------------------------------------------------------------- keyboard
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '`') { toggleTerminal(); return; }
  if (/^[1-4]$/.test(e.key)) { A.setTab(['takeoff', 'compliance', 'issues', 'report'][Number(e.key) - 1]); return; }
  if (state.tab !== 'takeoff') return;
  const k = e.key.toLowerCase();
  if (k === 'f') viewer.fit(viewer.colour ? [...viewer.colour.keys()] : null);
  else if (k === 's') $('#vtools [data-vt="spaces"]').click();
  else if (k === 'c') $('#vtools [data-vt="cut"]').click();
  else if (k === 'p') $('#vtools [data-vt="plan"]').click();
  else if (e.key === 'Escape') { if (viewer.cutMode) { viewer.armCut(false); emit('viewer'); } else A.select(null); }
});

// ---------------------------------------------------------------- panel resize
(() => {
  const handle = $('#panel-resize');
  let start = null;
  handle.addEventListener('pointerdown', (e) => { start = { x: e.clientX, w: $('#lpanel').offsetWidth }; handle.classList.add('drag'); handle.setPointerCapture(e.pointerId); });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    const w = Math.max(260, Math.min(560, start.w + e.clientX - start.x));
    document.documentElement.style.setProperty('--lpanel-w', `${w}px`);
    viewer.resize();
  });
  handle.addEventListener('pointerup', () => { start = null; handle.classList.remove('drag'); });
})();

// ---------------------------------------------------------------- shared run view (REQ-38)
async function openShare(id) {
  try {
    const r = await fetch(`/api/share/${id}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = await r.json();
    const fails = s.results.flatMap((x) => x.findings.filter((f) => f.severity === 'fail').map((f) => ({ ...f, checkId: x.checkId })));
    const t = { pass: 0, info: 0, warn: 0, fail: 0 };
    for (const x of s.results) t[x.severity]++;
    openSheet({ title: `Shared run — ${s.project?.name || 'project'}`, icon: 'share', wide: true, body: [
      h('div.dim.mono', `${s.files.map((f) => `${f.name} (${f.schema}, ${f.elements} entities)`).join(' · ')} · ${s.lastRun?.gateway || ''} gateway · shared ${ago(s.sharedAt)}`),
      h('div.yield-grid', { style: { margin: '10px 0' } }, h('div', h('span.c-pass', '● Compliant'), h('b', t.pass)), h('div', h('span.c-fail', '● Non-compliant'), h('b', t.fail)), h('div', h('span.c-warn', '● Review'), h('b', t.warn)), h('div', h('span.c-info', '● Information'), h('b', t.info))),
      h('div.sect-h', `Non-compliant findings (${fails.length})`),
      h('table.lv', h('tr', h('th', 'Check'), h('th', 'Code'), h('th', 'Finding'), h('th.num', 'Elements')), fails.map((f) => h('tr', h('td.mono', f.checkId), h('td.mono', f.code), h('td', f.label), h('td.num', f.guids.length)))),
      h('p.dim', 'Read-only snapshot. Load the same IFC to explore the findings in 3D.')] });
  } catch (err) { toast(`Share ${id} not found (${err.message})`, 'err'); }
}

// ---------------------------------------------------------------- boot
(async function boot() {
  const v = await A.vpsHealth();
  await A.loadPresets();
  renderHud();
  const params = new URLSearchParams(location.search);
  const hash = location.hash.replace('#', '');
  if (['takeoff', 'compliance', 'issues', 'report'].includes(hash)) state.tab = hash;
  renderTab();
  emit('models');
  if (params.get('share')) openShare(params.get('share'));
  if (params.get('demo') != null) A.loadDemo();
  log(`IFC Sentinel v1.0.0 ready · ${MANIFEST.length} rules hardcoded (Design ${rulesFor('design').length} / Construction ${rulesFor('construction').length}) · VPS ${state.vps.ok ? 'online' : 'offline'}`, 'o');
})();
