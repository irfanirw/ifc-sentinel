// Issues & BCF (ui-03) — list, detail, viewpoint snapshot, discussion, BCF in/out.

import { uuid, copyText } from '../util/compat.js';
import { state, emit, on, persist } from '../state.js';
import { h, icon, mount, $, ago, toast, download, openMenu, openSheet } from '../util/dom.js';
import { exportBcf, importBcf } from '../bcf/bcf.js';
import { AUTHORITIES } from '../checks/manifest.js';
import * as A from '../actions.js';

let view = { text: '', sort: 'severity', author: 'All' };
const PRIO = ['Critical', 'High', 'Medium', 'Low'];
const STATUS = ['Open', 'In Progress', 'Review', 'Waiver requested', 'Resolved', 'Closed'];
const isDone = (i) => /resolved|closed/i.test(i.status);

export function initIssues() {
  on('issues', render);
  on('models', render);
  on('tab', () => { if (state.tab === 'issues') render(); });
  $('#bcf-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { version, topics } = await importBcf(await f.arrayBuffer());
      const known = new Set(state.issues.map((i) => i.guid));
      let n = 0;
      for (const t of topics) {
        if (known.has(t.guid)) continue;
        t.number = (state.issues.reduce((a, i) => Math.max(a, i.number || 0), 0) || 0) + 1;
        state.issues.push(t); n++;
      }
      A.saveIssues();
      toast(`Imported ${n} topic${n === 1 ? '' : 's'} from BCF ${version}${topics.length - n ? ` (${topics.length - n} already present)` : ''}`, 'ok');
    } catch (err) { toast(`BCF import failed: ${err.message}`, 'err'); }
  });
  render();
}

function sorted() {
  let list = state.issues.slice();
  const q = view.text.toLowerCase();
  if (q) list = list.filter((i) => `${i.title} ${i.description} ${i.authority || ''} ${(i.viewpoint?.components || []).join(' ')} ${i.guid}`.toLowerCase().includes(q));
  if (view.author !== 'All') list = list.filter((i) => i.author === view.author);
  if (view.sort === 'severity') list.sort((a, b) => isDone(a) - isDone(b) || PRIO.indexOf(a.priority) - PRIO.indexOf(b.priority) || String(b.createdAt).localeCompare(String(a.createdAt)));
  else list.sort((a, b) => String(b.modifiedAt || b.createdAt).localeCompare(String(a.modifiedAt || a.createdAt)));
  return list;
}

function render() {
  const root = $('#issues-root');
  const all = state.issues;
  const counts = { total: all.length, open: all.filter((i) => /open|progress/i.test(i.status)).length, review: all.filter((i) => /review|waiver/i.test(i.status)).length, resolved: all.filter(isDone).length };
  const list = sorted();
  if (!state.activeIssue && list.length) state.activeIssue = list[0].guid;
  const active = all.find((i) => i.guid === state.activeIssue);
  const authors = [...new Set(all.map((i) => i.author).filter(Boolean))];
  const projName = state.project.name || A.getViewer() && state.models[0]?.project?.name || 'Project';
  mount(root,
    h('div.issues-top',
      h('h2', icon('emergency'), `${projName} — Issue Tracker`, h('span.dim.mono', { style: { fontSize: '12px', fontWeight: 400 } }, 'BCF 2.1 / 3.0')),
      h('span.counter', h('span', 'TOTAL ', h('b', counts.total)), h('span.c-warn', `OPEN ${counts.open}`), h('span', { style: { color: 'var(--primary)' } }, `REVIEW ${counts.review}`), h('span.c-pass', `RESOLVED ${counts.resolved}`)),
      h('span.grow'),
      h('button.btn.btn-primary', { disabled: !state.models.length, on: { click: () => { A.newIssue(); render(); } } }, icon('add_a_photo'), 'New issue from viewport'),
      h('button.btn.btn-ghost', { on: { click: () => $('#bcf-input').click() } }, icon('download'), 'Import .bcfzip'),
      h('button.btn.btn-ghost', { disabled: !all.length, on: { click: exportPackage } }, icon('upload'), 'Export package'),
      h('button.btn.btn-ghost', { on: { click: (e) => openMenu(e.currentTarget, [{ header: 'Filter by author' }, ...['All', ...authors].map((a) => ({ icon: 'person', label: a === 'All' ? 'All authors' : a, on: view.author === a, action: () => { view.author = a; render(); } }))]) } }, icon('filter_list'), `Filter: ${view.author === 'All' ? 'All authors' : view.author}`)),
    h('div.issues-body',
      h('div.pane', h('div.pane-h',
        h('div.search', { style: { flex: 1 } }, icon('search'), (() => { const i = h('input', { type: 'search', placeholder: 'Search GUID, topic, or IFC class', value: view.text }); i.addEventListener('input', () => { view.text = i.value; renderList(); }); return i; })()),
        h('button.btn.btn-ghost.btn-sm', { on: { click: () => { view.sort = view.sort === 'severity' ? 'recent' : 'severity'; render(); } } }, icon('sort'), `Sort: ${view.sort === 'severity' ? 'Severity' : 'Recent'}`)),
        h('div.pane-scroll', h('div.issue-list#issue-list'))),
      h('div.pane', h('div.pane-scroll', active ? detail(active) : h('div.empty', icon('task_alt'), all.length ? 'Select an issue.' : 'No issues yet. Use "New issue from viewport" to capture the current 3D view, or raise one from a compliance finding.')))));
  renderList();
}

function renderList() {
  const el = $('#issue-list');
  if (!el) return;
  const list = sorted();
  mount(el, list.length ? list.map((i) => h(`div.issue-card${state.activeIssue === i.guid ? '.active' : ''}${isDone(i) ? '.resolved' : ''}`, { on: { click: () => { state.activeIssue = i.guid; render(); } } },
    h('div.ih', h(`span.prio-tag.${isDone(i) ? 'resolved' : String(i.priority).toLowerCase()}`, isDone(i) ? 'Resolved' : i.priority), h('span', `#${String(i.number || '').padStart(2, '0')}`), i.authority ? h('span.auth', i.authority) : null, h('span.ago', isDone(i) ? 'Verified' : ago(i.modifiedAt || i.createdAt))),
    h('div.it', i.title),
    h('div.id', (i.description || '').slice(0, 160)),
    h('div.if', icon('person'), h('span', `${i.author || '—'}${i.role ? ` (${i.role})` : ''}`), h('span.grow'), icon('chat'), h('span', (i.comments || []).length), icon('image'), h('span', i.viewpoint?.snapshot ? 1 : 0)))) : h('div.empty', 'No matching issues.'));
}

function update(issue, patch) {
  Object.assign(issue, patch, { modifiedAt: new Date().toISOString(), modifiedBy: state.author.name || 'Anonymous' });
  A.saveIssues();
}

function detail(i) {
  const sel = (label, value, options, key) => h('label', label, h('select', { on: { change: (e) => update(i, { [key]: e.target.value }) } }, options.map((o) => h('option', { value: o, selected: o === value }, o))));
  const comps = (i.viewpoint?.components || []).map((g) => ({ g, hit: A.findByGuid(g) }));
  const vp = i.viewpoint;
  const fov = vp?.fov ? vp.fov.toFixed(1) : '—';
  const posTxt = vp?.position ? `POS: X:${vp.position[0].toFixed(1)} Y:${(-vp.position[2]).toFixed(1)} Z:${vp.position[1].toFixed(1)}` : '';
  const tgtTxt = vp?.target ? `TARGET: X:${vp.target[0].toFixed(1)} Y:${(-vp.target[2]).toFixed(1)} Z:${vp.target[1].toFixed(1)}` : '';
  const titleInput = h('input', { value: i.title });
  titleInput.addEventListener('change', () => update(i, { title: titleInput.value }));
  const desc = h('textarea', { style: { width: '100%', minHeight: '54px', background: 'var(--s-lowest)', border: '1px solid var(--line)', borderRadius: 'var(--r)', padding: '6px 8px', outline: 0 }, placeholder: 'Description' }, i.description || '');
  desc.addEventListener('change', () => update(i, { description: desc.value }));
  const compose = h('textarea', { placeholder: 'Add resolution comment or reference drawing note…' });
  return [
    h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      h('span.type-tag', `ISSUE #${String(i.number || '').padStart(2, '0')}`), h('span.mono.dim', { style: { fontSize: '12px' } }, `GUID: ${i.guid}`), h('span.grow'),
      h('button.btn.btn-ghost.btn-sm', { on: { click: () => { copyText(`${location.origin}${location.pathname}#issue=${i.guid}`); toast('Issue link copied', 'ok', 1500); } } }, icon('share'), 'Share'),
      h('button.btn.btn-ghost.btn-sm', { on: { click: () => { if (confirm('Delete this issue?')) { state.issues = state.issues.filter((x) => x !== i); state.activeIssue = null; A.saveIssues(); } } } }, icon('delete'), 'Delete')),
    h('div.ttl', titleInput),
    h('div.fields',
      sel('Status', i.status, STATUS.includes(i.status) ? STATUS : [i.status, ...STATUS], 'status'),
      sel('Priority', i.priority, PRIO.includes(i.priority) ? PRIO : [i.priority, ...PRIO], 'priority'),
      sel('Stage', i.stage || 'Design Gateway', ['Design Gateway', 'Construction Gateway'], 'stage'),
      sel('Authority', i.authority || '—', ['—', ...AUTHORITIES], 'authority')),
    h('div', { style: { marginTop: '8px' } }, desc),
    h('div.snap',
      h('div.snap-h', icon('photo_camera'), 'BCF 3D viewpoint & markup', h('span.grow'),
        vp?.position || comps.length ? h('button.btn.btn-primary.btn-sm', { on: { click: () => A.restoreIssueViewpoint(i) } }, icon('videocam'), 'Restore viewpoint in 3D') : null,
        h('button.btn.btn-ghost.btn-sm', { disabled: !state.models.length, on: { click: () => { const v = A.getViewer(); update(i, { viewpoint: { ...v.getViewpoint(), snapshot: v.snapshot(1280), components: vp?.components || [] } }); toast('Snapshot replaced with the current viewport', 'ok'); } } }, icon('flip_camera_ios'), 'Replace snapshot')),
      vp?.snapshot ? h('img', { src: vp.snapshot, alt: 'Viewpoint snapshot' }) : h('div.noimg', 'No snapshot'),
      vp?.position ? h('div.cam', `${posTxt}  ${tgtTxt}  FOV: ${fov}°`) : null),
    h('div.detail-label', `Linked BIM entities (${comps.length})`, comps.some((c) => c.hit) ? h('span', { style: { color: 'var(--secondary)', cursor: 'pointer', textTransform: 'none' }, on: { click: () => A.restoreIssueViewpoint(i) } }, 'Select all in viewer') : null),
    comps.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '4px' } }, comps.slice(0, 40).map(({ g, hit }) => h('div.guid-row', { on: { click: () => { if (hit) { A.setTab('takeoff'); A.selectByKey(hit.k, { fly: true }); } else toast('Element not in the loaded model', 'warn'); } } }, icon(hit ? 'deployed_code' : 'link_off'), h('span.ty', { style: { color: 'var(--secondary)' } }, hit?.el.type || '?'), h('span.g', `#${g}`)))) : h('div.dim', 'No linked elements — select an element before creating the issue to link it.'),
    comps.length > 40 ? h('div.dim.mono', { style: { fontSize: '11.5px' } }, `+ ${comps.length - 40} more`) : null,
    h('div.detail-label', { style: { marginTop: '16px' } }, h('span', icon('forum'), ` Discussion thread `, h('span.dim', `${(i.comments || []).length} items`)), h('span.dim', { style: { textTransform: 'none' } }, `Sync target: ${state.vps.ok ? 'Hermes VPS (on save)' : 'local'}`)),
    (i.comments || []).map((c) => h('div.comment', h(`div.av${c.role === 'SYSTEM BOT' ? '.bot' : ''}`, c.role === 'SYSTEM BOT' ? icon('smart_toy') : (c.author || '?')[0].toUpperCase()),
      h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } }, h('span.who', c.author || '—', c.role ? h('span.role', c.role) : null), h('span.when', c.date ? ago(c.date) : '')), h('div.txt', c.text)))),
    h('div.compose', compose, h('div.row',
      h('button.btn.btn-ghost.btn-sm', { disabled: !state.models.length, on: { click: () => { const v = A.getViewer(); update(i, { viewpoint: { ...v.getViewpoint(), snapshot: v.snapshot(1280), components: vp?.components || [] } }); toast('Viewport snapshot attached', 'ok'); } } }, icon('add_a_photo'), 'Attach viewport snapshot'),
      h('button.btn.btn-primary.btn-sm', { on: { click: () => { if (!compose.value.trim()) return; ensureAuthor(() => { (i.comments ||= []).push({ guid: uuid(), author: state.author.name, role: state.author.role, date: new Date().toISOString(), text: compose.value.trim() }); update(i, {}); }); } } }, icon('send'), 'Post comment'))),
  ];
}

export function ensureAuthor(then) {
  if (state.author.name) return then();
  const name = h('input', { placeholder: 'Your name', value: '' });
  const role = h('input', { placeholder: 'Role (e.g. BIM Lead)', value: state.author.role || '' });
  openSheet({ title: 'Who is commenting?', icon: 'person', body: [h('div.form-row', h('label', 'Name'), name), h('div.form-row', h('label', 'Role'), role, h('div.hint', 'Stored in this browser and written to BCF as the author.'))],
    actions: [{ label: 'Save', kind: 'btn-primary', action: () => { if (!name.value.trim()) return true; state.author = { name: name.value.trim(), role: role.value.trim() }; persist('author'); emit('author'); then(); } }] });
}

function exportPackage() {
  const blob = exportBcf(state.issues, { projectName: state.project.name || state.models[0]?.project?.name || 'IFC Sentinel' });
  download(`${(state.project.name || 'ifc-sentinel').replace(/[^\w-]+/g, '_')}_issues.bcfzip`, blob, 'application/zip');
  toast(`Exported ${state.issues.length} topics as BCF 2.1`, 'ok');
}
