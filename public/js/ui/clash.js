// Clash Diagnostics drawer — rule set, scope, tolerance, run, results, statuses, BCF, CSV.

import { state, emit, on } from '../state.js';
import { h, icon, mount, $, toast, download, fmt, lsGet, lsSet } from '../util/dom.js';
import { RULES } from '../clash/core.js';
import { runClash, setStatus, STATUSES } from '../clash/engine.js';
import * as A from '../actions.js';

let spec = { rule: 'mep-structure', a: 'IfcPipeSegment, IfcDuctSegment', b: 'IfcBeam, IfcColumn', tolMM: 10, modelsA: [], modelsB: [], ...lsGet('ifcs.clashSpec', {}) };
let view = { status: 'open', running: false, progress: null };
let abort = null;

export function initClash() {
  on('models', () => { if (!$('#clash').hidden) render(); });
  on('clash', () => { if (!$('#clash').hidden) render(); });
}

export function toggleClash(force) {
  const d = $('#clash');
  d.hidden = force != null ? !force : !d.hidden;
  $('#app').classList.toggle('clash-open', !d.hidden);
  requestAnimationFrame(() => A.getViewer()?.resize());
  $('#rail [data-rail="clash"]')?.classList.toggle('active', !d.hidden);
  if (!d.hidden) { A.setTab('takeoff'); render(); }
}

const STATUS_CLS = { New: 'fail', Active: 'warn', Reviewed: 'info', Approved: 'pass', Resolved: 'pass' };
const open = (r) => r.status !== 'Approved' && r.status !== 'Resolved';

function saveSpec() { lsSet('ifcs.clashSpec', spec); }

async function run() {
  if (!state.models.length) return toast('Load a model first', 'warn');
  abort = new AbortController();
  view.running = true;
  view.progress = { stage: 'Starting…', pct: 0 };
  render();
  try {
    const res = await runClash(spec, {
      models: state.models, viewer: A.getViewer(), signal: abort.signal,
      onProgress: (p) => { view.progress = p; renderProgress(); },
    });
    if (res) {
      state.clash = res;
      const n = res.results.length;
      toast(n ? `${n} clash${n === 1 ? '' : 'es'} found (${res.rule}, ${res.tolMM} mm tolerance) in ${(res.ms / 1000).toFixed(1)} s` : `No clashes (${res.candidates} candidate pairs checked)`, n ? 'warn' : 'ok', 6000);
    } else toast('Clash run aborted', 'info');
  } catch (err) {
    console.error(err);
    toast(`Clash run failed: ${err.message}`, 'err');
  } finally {
    view.running = false;
    abort = null;
    emit('clash');
    render();
  }
}

function renderProgress() {
  const el = $('#clash .clash-progress');
  if (el && view.progress) el.textContent = `${view.progress.stage} · ${view.progress.pct}%`;
}

function render() {
  const root = $('#clash');
  const res = state.clash;
  const rows = (res?.results || []).filter((r) => view.status === 'all' || (view.status === 'open' ? open(r) : r.status === view.status));
  const counts = {};
  for (const r of res?.results || []) counts[r.status] = (counts[r.status] || 0) + 1;
  const modelOpts = (sel) => [h('option', { value: '', selected: !sel.length }, 'All models'), ...state.models.map((m) => h('option', { value: m.key, selected: sel.length === 1 && sel[0] === m.key }, state.models.filter((x) => x.name === m.name).length > 1 ? `${m.name} (${m.engine === 'fragments' ? 'Fragments' : 'web-ifc'} · ${m.key})` : m.name))];
  const ruleSel = h('select', { on: { change: (e) => { spec.rule = e.target.value; saveSpec(); render(); } } },
    RULES.map((r) => h('option', { value: r.id, selected: spec.rule === r.id }, r.label)), h('option', { value: 'custom', selected: spec.rule === 'custom' }, 'Custom classes…'));
  const rule = RULES.find((r) => r.id === spec.rule);
  mount(root,
    h('div.drawer-head', icon('emergency'), 'Clash diagnostics',
      res ? h('span.dim', { style: { textTransform: 'none', letterSpacing: 0, fontWeight: 400 } }, ` · ${res.rule} · ${res.results.length} found · ${res.candidates} pairs checked · ${(res.ms / 1000).toFixed(1)} s`) : null,
      h('span.grow'),
      h('button.icon-btn.sm', { title: 'Close', on: { click: () => toggleClash(false) } }, icon('close'))),
    h('div.clash-controls',
      h('label', 'Rule set', ruleSel),
      spec.rule === 'custom' ? [
        h('label', 'Set A classes', (() => { const i = h('input', { value: spec.a, placeholder: 'IfcPipeSegment, IfcDuctSegment', list: 'clash-classes' }); i.addEventListener('change', () => { spec.a = i.value; saveSpec(); }); return i; })()),
        h('label', 'Set B classes', (() => { const i = h('input', { value: spec.b, placeholder: 'IfcBeam, IfcColumn', list: 'clash-classes' }); i.addEventListener('change', () => { spec.b = i.value; saveSpec(); }); return i; })()),
        h('datalist#clash-classes', [...new Set(state.models.flatMap((m) => [...m.byType.keys()]))].sort().map((t) => h('option', { value: t }))),
      ] : null,
      state.models.length > 1 ? [
        h('label', 'Set A from', h('select', { on: { change: (e) => { spec.modelsA = e.target.value ? [e.target.value] : []; saveSpec(); } } }, modelOpts(spec.modelsA))),
        h('label', 'Set B from', h('select', { on: { change: (e) => { spec.modelsB = e.target.value ? [e.target.value] : []; saveSpec(); } } }, modelOpts(spec.modelsB))),
      ] : null,
      h('label', 'Tolerance (mm)', (() => { const i = h('input', { type: 'number', min: 0, step: 5, value: spec.tolMM, style: { width: '80px' }, title: 'Ignore overlaps shallower than this on any axis (touching faces are never clashes)' }); i.addEventListener('change', () => { spec.tolMM = Math.max(0, Number(i.value) || 0); saveSpec(); }); return i; })()),
      view.running
        ? h('button.btn.btn-danger.btn-sm', { on: { click: () => abort?.abort() } }, icon('stop_circle'), 'Abort')
        : h('button.btn.btn-primary.btn-sm', { disabled: !state.models.length, on: { click: run } }, icon('play_arrow'), 'Run clash test'),
      view.running ? h('span.clash-progress.mono.dim', view.progress ? `${view.progress.stage} · ${view.progress.pct}%` : '') : h('span.dim', { style: { fontSize: '12px' } }, rule?.note || ''),
      h('span.grow'),
      res ? h('label', 'Show', h('select', { on: { change: (e) => { view.status = e.target.value; render(); } } },
        [['open', `Open (${res.results.filter(open).length})`], ['all', `All (${res.results.length})`], ...STATUSES.map((s) => [s, `${s} (${counts[s] || 0})`])].map(([v, t]) => h('option', { value: v, selected: view.status === v }, t)))) : null,
      res?.results.length ? h('button.btn.btn-ghost.btn-sm', { on: { click: exportCsv } }, icon('download'), 'CSV') : null),
    h('div.clash-body',
      !res ? h('div.empty', icon('emergency'), state.models.length ? 'Choose a rule set and run the clash test. Clashes are computed in your browser from the loaded geometry; touching faces and doors/windows in their host walls are not clashes.' : 'Load one or more IFC models (e.g. architecture + MEP) to test them against each other.')
        : !rows.length ? h('div.empty', icon('task_alt'), res.results.length ? 'No clashes with this status.' : `No clashes for ${res.rule} at ${res.tolMM} mm.`)
        : h('table.lv.clash-table',
          h('tr', h('th', '#'), h('th', 'Status'), h('th', 'Element A'), h('th', 'Element B'), h('th.num', 'Overlap'), h('th', 'Kind'), h('th', 'Level'), h('th', '')),
          rows.slice(0, 500).map((r) => h(`tr${state.clashFocus?.key === r.key ? '.active' : ''}`, { on: { click: (e) => { if (!e.target.closest('select,button')) A.focusClash(r); } } },
            h('td.mono', r.n),
            h('td', h('select', { class: `clash-status sev ${STATUS_CLS[r.status]}`, on: { change: (e) => { setStatus(r, e.target.value); emit('clash'); } } }, STATUSES.map((s) => h('option', { value: s, selected: r.status === s }, s)))),
            h('td', h('span.swatch', { style: { background: '#ffb779' } }), h('b.mono', r.a.type), ' ', r.a.name),
            h('td', h('span.swatch', { style: { background: '#80cfff' } }), h('b.mono', r.b.type), ' ', r.b.name),
            h('td.num', `${fmt(r.depth * 1000, 0)} mm`),
            h('td.mono', r.kind === 'contained' ? 'inside' : r.kind === 'bounds' ? 'bounds*' : 'hard'),
            h('td', r.a.storey || r.b.storey || '—'),
            h('td', { style: { whiteSpace: 'nowrap' } },
              h('button.icon-btn.sm', { title: 'Locate in 3D', on: { click: () => A.focusClash(r) } }, icon('my_location')),
              h('button.icon-btn.sm', { title: 'Raise BCF issue', on: { click: () => { A.issueFromClash(r); toast(`Issue raised for clash #${r.n}`, 'ok'); } } }, icon('add_task'))))),
          rows.length > 500 ? h('tr', h('td', { colSpan: 8 }, h('span.dim', `${rows.length - 500} more — export CSV for the full list`))) : null)),
  );
}

function exportCsv() {
  const res = state.clash;
  const lines = [['n', 'status', 'kind', 'overlap_mm', 'a_type', 'a_guid', 'a_name', 'a_model', 'b_type', 'b_guid', 'b_name', 'b_model', 'level', 'x', 'y', 'z']];
  for (const r of res.results) lines.push([r.n, r.status, r.kind, Math.round(r.depth * 1000), r.a.type, r.a.guid, r.a.name, r.a.model, r.b.type, r.b.guid, r.b.name, r.b.model, r.a.storey || r.b.storey || '', ...r.point.map((v) => v.toFixed(3))]);
  download(`clashes-${res.ruleId}-${res.at.slice(0, 10)}.csv`, lines.map((l) => l.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
}
