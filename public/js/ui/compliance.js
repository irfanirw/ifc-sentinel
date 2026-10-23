// Compliance Engine view — registry · findings & diagnostics · detail (ui-02).

import { uuid, copyText } from '../util/compat.js';
import { state, emit, on, persist, preset } from '../state.js';
import { h, icon, mount, $, fmt, toast, download, debounce, openSheet } from '../util/dom.js';
import { AUTHORITIES, AUTHORITY_NAME, rulesFor, ruleById } from '../checks/manifest.js';
import { SEVERITY_SHORT, SEVERITY_LABEL, SEVERITY_ORDER } from '../checks/severity.js';
import * as A from '../actions.js';

let view = { auth: 'All', text: '', compact: false, sev: 'all' };

export function initCompliance() {
  for (const t of ['results', 'run', 'filters', 'models', 'finding', 'presets']) on(t, render);
  render();
}

const authClass = (a) => a.replace('-', '');
const pct = (n) => `${n.toFixed(1)}%`;

function render() {
  const root = $('#compliance-root');
  if (!root) return;
  const gw = state.filters.gateway;
  const rules = rulesFor(gw);
  const authCounts = {};
  for (const r of rules) authCounts[r.authority] = (authCounts[r.authority] || 0) + 1;
  const reg = rules.filter((r) => (view.auth === 'All' || r.authority === view.auth) && (!view.text || `${r.id} ${r.title} ${r.summary}`.toLowerCase().includes(view.text.toLowerCase())));
  const sel = state.checks.selected;
  const selectedInGw = rules.filter((r) => sel.has(r.id));
  const runSet = selectedInGw.length ? selectedInGw : rules;
  const results = state.checks.results;
  const t = A.tallyResults((r) => r && r.gateways.includes(gw));
  const evaluated = t.pass + t.warn + t.fail;
  const yieldPct = evaluated ? (100 * t.pass) / evaluated : 0;
  const lr = state.checks.lastRun;

  // ---------------- left: registry
  const left = h('div.pane',
    h('div.pane-scroll',
      h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span.eyebrow', 'Statutory check registry'), h('span.dim.mono', `${AUTHORITIES.length} Authorities`)),
      h('div.big-title', 'Singapore Hardcoded Checks'),
      h('div.sub-title', AUTHORITIES.join(' · ')),
      h('div.seg.tall', { style: { margin: '10px 0' } },
        ['design', 'construction'].map((g) => h(`button${gw === g ? '.active' : ''}`, { on: { click: () => { state.filters.gateway = g; persist('filters'); emit('filters'); } } },
          g === 'design' ? 'Design Gateway' : 'Construction Gateway', h('span.n', `${rulesFor(g).length} rules${gw === g ? ' (Active)' : ''}`)))),
      h('div.search', icon('search'), (() => { const i = h('input', { type: 'search', placeholder: 'Search rule id, title…', value: view.text }); i.addEventListener('input', debounce(() => { view.text = i.value; render(); const n = $('#compliance-root .search input'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 200)); return i; })()),
      h('div.detail-label', 'Filter by authority'),
      h('div.bubbles', h(`button.bubble${view.auth === 'All' ? '.active' : ''}`, { on: { click: () => { view.auth = 'All'; render(); } } }, `ALL (${rules.length})`),
        AUTHORITIES.map((a) => h(`button.bubble${view.auth === a ? '.active' : ''}`, { on: { click: () => { view.auth = a; render(); } } }, `${a} (${authCounts[a] || 0})`))),
      h('div.yield',
        h('div.yield-top', h('span', 'Statutory compliance yield'), h('span.pct', results.size ? pct(yieldPct) : '—')),
        h('div.stack', evaluated ? [h('div', { style: { width: `${(100 * t.pass) / (evaluated + t.info)}%`, background: 'var(--sev-pass)' } }), h('div', { style: { width: `${(100 * t.warn) / (evaluated + t.info)}%`, background: 'var(--sev-warn)' } }), h('div', { style: { width: `${(100 * t.fail) / (evaluated + t.info)}%`, background: 'var(--sev-fail)' } }), h('div', { style: { width: `${(100 * t.info) / (evaluated + t.info)}%`, background: 'var(--sev-info)' } })] : null),
        h('div.yield-grid',
          h('div', h('span.c-pass', '● Compliant'), h('b', t.pass)), h('div', h('span.c-fail', '● Non-compliant'), h('b', t.fail)),
          h('div', h('span.c-warn', '● Review needed'), h('b', t.warn)), h('div', h('span.c-info', '● Informational'), h('b', t.info)))),
      h('div', { style: { display: 'flex', gap: '6px' } },
        state.checks.running
          ? h('button.btn.btn-danger', { style: { flex: 1 }, on: { click: () => A.abortRun() } }, icon('stop_circle'), `Abort (${state.checks.progress?.done || 0}/${state.checks.progress?.total || 0})`)
          : h('button.btn.btn-primary', { style: { flex: 1, height: '40px', fontSize: '15px' }, disabled: !state.models.length, on: { click: () => A.runChecks(runSet) } }, icon('play_arrow'), selectedInGw.length ? `Run Selected (${selectedInGw.length})` : `Run All (${rules.length})`),
        h('button.btn.btn-ghost', { title: selectedInGw.length ? 'Clear selection (run all)' : 'Select the filtered rules', style: { height: '40px' }, on: { click: () => { if (selectedInGw.length) for (const r of rules) sel.delete(r.id); else for (const r of reg) sel.add(r.id); persist('checks'); render(); } } }, icon(selectedInGw.length ? 'check_box' : 'check_box_outline_blank'))),
      h('button.btn.btn-ghost.btn-block', { style: { marginTop: '6px' }, on: { click: () => presetSheet() } }, icon('tune'), `Preset inputs (${preset()?.id || 'value-presets'}.json)`),
      h('div.engine',
        h('div.row', h('span', 'Client-side WASM engine'), h('span.ok', state.checks.running ? `${Math.round((100 * (state.checks.progress?.done || 0)) / (state.checks.progress?.total || 1))}%` : lr ? `100% (${(lr.engineMs / 1000).toFixed(2)}s)` : 'idle')),
        h('div.stack', h('div', { style: { width: state.checks.running ? `${(100 * (state.checks.progress?.done || 0)) / (state.checks.progress?.total || 1)}%` : lr ? '100%' : '0%', background: 'var(--tertiary)' } })),
        h('div', { style: { color: 'var(--on-v)' } }, lr ? `${lr.completed}/${lr.total} completed${lr.aborted ? ' (aborted)' : ''} · ${lr.heapMB != null ? `${lr.heapMB} MB heap` : `${Math.round(A.getViewer().geomBytes / 1048576)} MB geometry`}` : state.checks.running ? `running ${state.checks.progress?.current?.id || ''}` : 'No run yet'),
      ),
      h('div.reg-list', reg.map((r) => {
        const res = results.get(r.id);
        return h('label.reg-item', { title: r.summary },
          h('input', { type: 'checkbox', checked: sel.has(r.id), on: { change: (e) => { e.target.checked ? sel.add(r.id) : sel.delete(r.id); persist('checks'); render(); } } }),
          h(`span.auth.${authClass(r.authority)}`, r.authority),
          h('span.t', r.title),
          h('span.st', { class: res ? `c-${res.severity}` : `prio-${r.priority}` }, res ? SEVERITY_SHORT[res.severity] : r.priority.toUpperCase()));
      })),
      h('div.detail-block', { style: { marginTop: '10px' } }, h('div.eyebrow', 'Authority routing'),
        h('div', { style: { marginTop: '4px', color: 'var(--on-v)' } }, h('b', { style: { color: 'var(--on)' } }, 'CORENET X: '), 'pre-submission validation for Singapore building projects. Thresholds come from the shared value presets — screening values, confirmed by the QP.'))));

  // ---------------- centre: findings
  const rows = [];
  for (const r of rules) {
    const res = results.get(r.id);
    if (!res) continue;
    if (view.auth !== 'All' && r.authority !== view.auth) continue;
    if (view.text && !`${r.id} ${r.title}`.toLowerCase().includes(view.text.toLowerCase())) continue;
    res.findings.forEach((f, i) => {
      if (view.sev === 'issues' && !(f.severity === 'fail' || f.severity === 'warn')) return;
      if (view.sev !== 'all' && view.sev !== 'issues' && f.severity !== view.sev) return;
      rows.push({ r, res, f, i });
    });
  }
  rows.sort((a, b) => SEVERITY_ORDER.indexOf(b.f.severity) - SEVERITY_ORDER.indexOf(a.f.severity) || ['high', 'medium', 'low'].indexOf(a.r.priority) - ['high', 'medium', 'low'].indexOf(b.r.priority));
  const af = state.checks.activeFinding;
  const activeRow = af && rows.find((x) => x.r.id === af.checkId && x.i === af.index);
  const centre = h('div.pane',
    h('div.pane-h', h('h2', 'Execution Findings & Diagnostics'), h('span.counter', `${rows.length} matching entries`), h('span.grow'),
      h('div.seg', ['all', 'issues', 'fail', 'warn', 'pass', 'info'].map((s) => h(`button${view.sev === s ? '.active' : ''}`, { style: { padding: '0 8px', flex: 'none' }, on: { click: () => { view.sev = s; render(); } } }, s === 'all' ? 'All' : s === 'issues' ? 'Fail+Warn' : SEVERITY_SHORT[s]))),
      h('button.btn.btn-ghost.btn-sm', { on: { click: () => { view.compact = !view.compact; render(); } } }, icon(view.compact ? 'view_agenda' : 'view_headline'), view.compact ? 'Full' : 'Compact'),
      h('button.btn.btn-ghost.btn-sm', { disabled: !results.size, on: { click: exportCsv } }, icon('download'), 'CSV')),
    h(`div.pane-scroll${view.compact ? '.f-compact' : ''}`, { style: { padding: 0 } },
      results.size ? h('div.findings',
        h('div.f-head', h('span', 'Authority / ID'), h('span', 'Finding description'), h('span', 'Diagnostic code'), h('span', 'Entities'), h('span', { style: { textAlign: 'right' } }, 'Status / actions')),
        rows.slice(0, 600).map(({ r, res, f, i }) => h(`div.f-row${activeRow && activeRow.f === f ? '.active' : ''}`, { on: { click: () => A.focusFinding(r.id, i, { fly: false }) } },
          h('div.who', h('div.badges', h(`span.auth.${authClass(r.authority)}`, r.authority), h(`span.sev.${f.severity}`, SEVERITY_SHORT[f.severity])), h('span.cid', { title: r.id }, r.id)),
          h('div.what', h('div.t', f.label), h('div.d', f.detail || r.summary)),
          h('div.code', f.code),
          h('div.ents', f.elements.length ? h('b', `${f.elements.length.toLocaleString()} Element${f.elements.length > 1 ? 's' : ''}`) : h('span', '—'), [...new Set(f.elements.slice(0, 50).map((e) => e.type))].slice(0, 3).join(', ')),
          h('div.acts',
            f.severity === 'pass' ? h('span.c-pass', { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', fontFamily: 'var(--mono)', fontSize: '12px' } }, icon('verified'), 'Verified') : null,
            f.elements.length ? h('button.btn.btn-ghost.btn-sm', { title: 'Highlight in 3D', on: { click: (e) => { e.stopPropagation(); A.focusFinding(r.id, i, { switchTab: true }); } } }, icon('visibility'), '3D') : null,
            f.severity === 'fail' || f.severity === 'warn' ? h('button.btn.btn-ghost.btn-sm', { title: 'Raise BCF issue', on: { click: (e) => { e.stopPropagation(); A.issueFromFinding(r.id, i); A.setTab('issues'); } } }, icon('add_task')) : null))),
        rows.length > 600 ? h('div.empty', `${rows.length - 600} more — narrow the filter.`) : null)
        : h('div.empty', icon('fact_check'), state.models.length ? `Ready. ${runSet.length} rules selected for the ${gw} gateway — press Run.` : 'Load an IFC model, then run the gateway checks.'),
      activeRow ? logBox(activeRow) : null));

  // ---------------- right: detail
  mount(root, left, centre, detailPane(activeRow, rules));
}

function logBox({ r, res }) {
  return h('div.logbox',
    h('div.logbox-h', h('span', icon('terminal'), ` Spatial computation log: ${r.id}`), h('span.aside', `Execution: ${res.ms} ms on worker #main`)),
    h('pre', res.log.length ? res.log.map((l) => h('div', { class: { f: 'lf', w: 'lw', o: 'lo', i: '' }[l.level] || '' }, l.msg)) : h('div.dim', '(no log lines)')));
}

function detailPane(row, rules) {
  if (!row) {
    const t = A.tallyResults((r) => r && r.gateways.includes(state.filters.gateway));
    return h('div.pane', h('div.pane-scroll',
      h('div.eyebrow', 'Finding detail'),
      h('div.empty', icon('touch_app'), 'Select a finding to see its rule scope, inputs, differential and offending GUIDs.'),
      gateBlock(t)));
  }
  const { r, res, f, i } = row;
  const p = preset();
  const inputs = r.inputs?.length ? [['Source', 'data/value-presets.json'], ['Preset', p?.id], ['Plot zone', p?.plotZone], ['Plot area', p?.plotArea ? `${fmt(p.plotArea, 0)} m²` : null], ['Plot ratio', p?.plotRatio], ['Height control', p?.buildingHeightLimit ? `${p.buildingHeightLimit} m` : null]].filter(([, v]) => v != null) : [];
  const hasDiff = typeof f.value === 'number' && typeof f.expected === 'number';
  const delta = hasDiff ? f.value - f.expected : null;
  const t = A.tallyResults((x) => x && x.gateways.includes(state.filters.gateway));
  return h('div.pane', h('div.pane-scroll',
    h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, h('span.type-tag', r.id), h(`span.prio-tag.${r.priority === 'high' ? 'high' : r.priority === 'medium' ? 'medium' : 'low'}`, `Priority: ${r.priority}`), h('span.grow'), h(`span.sev.${f.severity}`, SEVERITY_LABEL[f.severity])),
    h('div.big-title', r.title),
    h('div.detail-block', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, h(`span.auth.${authClass(r.authority)}`, { style: { height: '36px', padding: '0 8px' } }, r.authority), h('div', h('div', { style: { fontWeight: 600 } }, AUTHORITY_NAME[r.authority]), h('div.dim', { style: { fontSize: '12px' } }, r.basis))),
    h('div.detail-label', 'Rule purpose & scope'), h('div.detail-block', r.summary, h('div.dim', { style: { marginTop: '4px', fontSize: '12px', fontFamily: 'var(--mono)' } }, `${r.module}/${r.fn} · applies to ${r.requires.entities.join(', ')} · gateways: ${r.gateways.join(', ')}`)),
    inputs.length ? [h('div.detail-label', 'Inputs loaded from presets'), h('div.detail-block', inputs.map(([k, v]) => h('div.kv', h('span.k', `${k}:`), h(`span.v${k === 'Source' ? '.sec' : ''}`, String(v)))))] : null,
    h('div.detail-label', h('span', { class: `c-${f.severity}` }, f.severity === 'pass' ? '✓ Finding' : '⚠ Non-compliance differential')),
    hasDiff ? h('div.diff',
      h('div', h('div.k', 'Measured'), h('div.v', `${fmt(f.value, 2)}${f.unit ? ' ' + f.unit : ''}`)),
      h('div', h('div.k', f.code?.includes('MAX') || f.code?.includes('OVER') ? 'Maximum' : 'Required'), h('div.v', `${fmt(f.expected, 2)}${f.unit ? ' ' + f.unit : ''}`)),
      h(`div${f.severity === 'fail' ? '.delta' : ''}`, h('div.k', 'Delta'), h('div.v', `${delta >= 0 ? '+' : ''}${fmt(delta, 2)}${f.unit ? ' ' + f.unit : ''}`))) : null,
    h('div.detail-block', { style: { marginTop: '6px' } }, h('div', { style: { fontWeight: 500 } }, f.label), f.detail ? h('div.dim', { style: { fontSize: '12.5px' } }, f.detail) : null, f.source ? h('div.mono.dim', { style: { fontSize: '11.5px', marginTop: '4px' } }, `source: ${f.source}`) : null),
    h('div.detail-label', `Offending IFC GUIDs (${f.elements.length})`, f.elements.length ? h('span.link', { style: { color: 'var(--primary)', cursor: 'pointer', textTransform: 'none' }, on: { click: () => { copyText(f.elements.map((e) => e.guid).join('\n')); toast(`${f.elements.length} GUIDs copied`, 'ok', 1500); } } }, 'Copy all') : null),
    f.elements.slice(0, 30).map((e) => h('div.guid-row', { on: { click: () => { A.setTab('takeoff'); A.selectByKey(e.k, { fly: true }); } } }, icon(e.type === 'IfcSpace' ? 'crop_free' : e.type === 'IfcSite' ? 'landscape' : 'deployed_code'), h('span.g', e.guid), h('span.ty', `(${e.type})`))),
    f.elements.length > 30 ? h('div.dim.mono', { style: { fontSize: '11.5px' } }, `+ ${f.elements.length - 30} more`) : null,
    f.elements.length ? h('button.btn.btn-primary.btn-block', { style: { marginTop: '8px', height: '38px' }, on: { click: () => A.focusFinding(r.id, i, { switchTab: true }) } }, icon('my_location'), 'Locate in viewport') : null,
    h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } },
      h('button.btn.btn-ghost.btn-sm', { style: { flex: 1 }, on: { click: () => { A.issueFromFinding(r.id, i); A.setTab('issues'); } } }, icon('assignment_add'), 'Export finding to BCF'),
      h('button.btn.btn-ghost.btn-sm', { style: { flex: 1 }, on: { click: () => waiver(r, f) } }, icon('edit_note'), 'Apply waiver note')),
    gateBlock(t)));
}

function gateBlock(t) {
  if (!state.checks.results.size) return null;
  const blocked = t.fail > 0;
  return [h('div.detail-label', { style: { marginTop: '16px' } }, 'CORENET X submission readiness'),
    h(`div.gate${blocked ? '' : '.ok'}`, h('div.ico', icon(blocked ? 'priority_high' : 'check')),
      h('div', h('div.t', blocked ? 'Gate clearance blocked' : 'Gate clear'), h('div.d', blocked ? `${t.fail} non-compliant check${t.fail > 1 ? 's' : ''} must be resolved or waived before the BCF submission package can be sealed.` : `No non-compliant checks. ${t.warn} item${t.warn === 1 ? '' : 's'} flagged for review.`)))];
}

function waiver(r, f) {
  const note = prompt(`Waiver note for ${r.id} (${f.code}) — recorded as a BCF issue comment:`);
  if (!note) return;
  const issue = A.issueFromFinding(r.id, state.checks.results.get(r.id).findings.indexOf(f));
  if (issue) {
    issue.status = 'Waiver requested';
    issue.comments.push({ guid: uuid(), author: state.author.name || 'Anonymous', role: state.author.role, date: new Date().toISOString(), text: `WAIVER: ${note}` });
    A.saveIssues();
    toast('Waiver note recorded on a new BCF issue', 'ok');
  }
}

function exportCsv() {
  const lines = [['check_id', 'authority', 'priority', 'severity', 'code', 'label', 'value', 'expected', 'unit', 'element_count', 'guids']];
  for (const r of rulesFor(state.filters.gateway)) {
    const res = state.checks.results.get(r.id);
    if (!res) continue;
    for (const f of res.findings) lines.push([r.id, r.authority, r.priority, f.severity, f.code, f.label, f.value ?? '', f.expected ?? '', f.unit ?? '', f.elements.length, f.elements.slice(0, 200).map((e) => e.guid).join(' ')]);
  }
  const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  download(`ifc-sentinel-findings-${state.filters.gateway}-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
}

export function presetSheet() {
  const doc = state.presetsDoc;
  if (!doc) return toast('Presets not loaded', 'warn');
  const ids = Object.keys(doc.presets);
  let current = state.presetId || doc.active;
  const ta = h('textarea', { style: { width: '100%', minHeight: '340px', fontFamily: 'var(--mono)', fontSize: '12px' }, spellcheck: false });
  const sel = h('select', ids.map((id) => h('option', { value: id, selected: id === current }, `${id} — ${doc.presets[id].label}`)));
  const fill = () => { ta.value = JSON.stringify(doc.presets[sel.value], null, 2); };
  sel.addEventListener('change', fill);
  fill();
  openSheet({ title: 'Value presets (team-shared)', icon: 'tune', wide: true,
    body: [h('div.form-row', h('label', 'Active preset for this browser'), sel, h('div.hint', 'Shared at /data/value-presets.json on the VPS and versioned in the Hermes git store. Thresholds used by checks marked with preset inputs.')),
      h('div.form-row', h('label', 'Values (JSON)'), ta)],
    actions: [
      { label: 'Use this preset', icon: 'check', action: () => { state.presetId = sel.value; persist('preset'); emit('presets'); emit('filters'); toast(`Preset ${sel.value} active — re-run checks to apply`, 'ok'); } },
      { label: 'Save to VPS (team)', icon: 'cloud_upload', kind: 'btn-primary', action: async () => {
        try {
          const val = JSON.parse(ta.value);
          const next = { ...doc, presets: { ...doc.presets, [sel.value]: val } };
          const j = await A.savePresets(next);
          toast(`Presets saved to VPS (commit ${j.commit})`, 'ok');
        } catch (err) { toast(`Not saved: ${err.message}`, 'err'); return true; }
      } },
    ] });
}
