// Element inspector (REQ-9) with in-place property edits (REQ-27) and the edits bar (REQ-28).

import { copyText } from '../util/compat.js';
import { state, emit, on } from '../state.js';
import { h, icon, mount, $, fmtValue, fmt, toast } from '../util/dom.js';
import { label, storeyName, quantity, findProp } from '../ifc/model.js';
import { spaceArea, spaceHeight, planDims } from '../metrics.js';
import { call } from '../ifc/engine.js';
import * as A from '../actions.js';

export function initInspector() {
  on('selection', render);
  on('edits', () => { render(); renderEditsBar(); });
  on('models', render);
  render(); renderEditsBar();
}

function setOpen(open) {
  $('.takeoff').classList.toggle('no-insp', !open);
  requestAnimationFrame(() => A.getViewer()?.resize());
}

function kpisFor(m, el) {
  if (el.type === 'IfcSpace') {
    const a = spaceArea(m, el), ht = spaceHeight(m, el);
    const per = quantity(m, el.id, ['GrossPerimeter', 'NetPerimeter']);
    return [['Net area', a.value ? `${fmt(a.value, 1)} m²` : '—', a.source], ['Gross perim', per ? `${fmt(per.value, 1)} m` : '—', per?.source, 'sec'], ['Cl. height', ht.value ? `${fmt(ht.value, 2)} m` : '—', ht.source, 'sec']];
  }
  if (el.type === 'IfcDoor' || el.type === 'IfcWindow') {
    return [['Width', el.overallWidth ? `${fmt(el.overallWidth, 3)} m` : '—', 'OverallWidth'], ['Height', el.overallHeight ? `${fmt(el.overallHeight, 3)} m` : '—', 'OverallHeight', 'sec'], ['Storey', storeyName(m, el) || '—', null, 'sec']];
  }
  if (el.type === 'IfcBuildingStorey') {
    const n = m.elements.filter((e) => e.storey === el.id).length;
    return [['Elevation', el.elevation != null ? `${fmt(el.elevation, 3)} m` : '—', 'Elevation'], ['Elements', n.toLocaleString(), null, 'sec'], ['Spaces', (m.byType.get('IfcSpace') || []).filter((s) => s.storey === el.id).length, null, 'sec']];
  }
  const d = planDims(m, el);
  const b = m.bounds.get(el.id);
  return [['Plan', d ? `${fmt(d[1], 2)} × ${fmt(d[0], 2)}` : '—', 'bounding box (m)'], ['Height', b ? `${fmt(b.max[1] - b.min[1], 2)} m` : '—', 'bounding box', 'sec'], ['Storey', storeyName(m, el) || '—', null, 'sec']];
}

function render() {
  const root = $('#inspector');
  const sel = state.selection;
  const hit = sel && A.elementByKey(`${sel.key}:${sel.id}`);
  if (!hit?.el) {
    setOpen(false);
    mount(root);
    return;
  }
  setOpen(true);
  const { m, el } = hit;
  const psets = m.props.get(el.id) || {};
  const names = Object.keys(psets).sort((a, b) => (/^SGPset_/.test(b) - /^SGPset_/.test(a)) || (psets[a].q - psets[b].q) || a.localeCompare(b));
  const edited = new Set(state.edits.filter((e) => e.key === m.key && e.elementId === el.id).map((e) => `${e.pset}.${e.prop}`));
  const findingsHere = [];
  for (const r of state.checks.results.values()) r.findings.forEach((f, i) => { if (f.severity !== 'pass' && f.elements.some((e) => e.k === `${m.key}:${el.id}`)) findingsHere.push({ r, f, i }); });

  mount(root,
    h('div.insp-scroll',
      h('div.insp-head',
        h('div.insp-top', h('span.type-tag', el.type), h('span.grow'),
          h('button.icon-btn.sm', { title: 'Copy GlobalId', on: { click: () => { copyText(el.guid); toast('GlobalId copied', 'ok', 1500); } } }, icon('content_copy')),
          h('button.icon-btn.sm', { title: 'Zoom to element', on: { click: () => A.getViewer().fit([`${m.key}:${el.id}`]) } }, icon('center_focus_strong')),
          h('button.icon-btn.sm', { title: 'Close', on: { click: () => A.select(null) } }, icon('close'))),
        h('div.insp-title', label(el)),
        h('div.insp-guid', 'GUID: ', h('b', el.guid), ` #${el.id}`),
        el.typeName ? h('div.insp-guid', 'Type: ', el.typeName) : null,
        el.materials?.length ? h('div.insp-guid', 'Material: ', el.materials.join(', ')) : null),
      h('div.kpis', kpisFor(m, el).map(([k, v, src, cls]) => h('div.kpi', { title: src || '' }, h('div.k', k), h(`div.v${cls ? '.' + cls : ''}`, v)))),
      findingsHere.length ? h('div.pset', h('div.pset-h', h('span.nm', { style: { color: 'var(--error)' } }, 'Findings on this element'), h('span.tag', findingsHere.length)),
        findingsHere.slice(0, 12).map(({ r, f, i }) => h('div.prow', { style: { cursor: 'pointer' }, on: { click: () => A.focusFinding(r.checkId, i, { fly: false }) } }, h('span.pk', h(`span.sev.${f.severity}`, f.severity), ' ', r.checkId), h('span.pv', { style: { fontWeight: 400, fontFamily: 'var(--sans)', fontSize: '12px' } }, f.label)))) : null,
      names.length ? names.map((n) => psetBlock(m, el, n, psets[n], edited)) : h('div.insp-empty', 'No property sets on this element.'),
      addPropForm(m, el, names),
      h('details.pset', { on: { toggle: async (e) => { if (e.target.open && !e.target.dataset.loaded) { e.target.dataset.loaded = 1; const raw = await call('line', { key: m.key, id: el.id }); const box = e.target.querySelector('.raw'); if (raw?._unavailable) { mount(box, h('div.dim', { style: { padding: '6px' } }, raw._unavailable)); return; } mount(box, Object.entries(raw || {}).map(([k, v]) => h('div.prow', h('span.pk', k), h('span.pv', fmtValue(Array.isArray(v) ? v.join(', ') : v))))); } } } },
        h('summary.pset-h', h('span.nm', { style: { color: 'var(--muted)' } }, 'IFC attributes (raw)')), h('div.raw', h('div.dim', 'Loading…')))),
    h('div.insp-foot',
      h('button.btn.btn-primary.btn-block', { disabled: !state.edits.length, title: 'Edits are applied to the in-memory model immediately; checks re-run against them.', on: { click: () => { A.runChecks(undefined, { quiet: false }); } } }, icon('save'), state.edits.length ? `Save to model buffer & re-check (${state.edits.length})` : 'Save to model buffer'),
      h('button.btn.btn-tonal.btn-block', { on: { click: () => A.exportIfc(m.key) } }, icon('download'), state.edits.filter((e) => e.key === m.key).length ? 'Export IFC patch (.ifc)' : 'Export IFC (.ifc)')));
}

function psetBlock(m, el, name, ps, edited) {
  const sg = /^SGPset_/i.test(name);
  const modified = [...edited].some((k) => k.startsWith(name + '.'));
  const entries = Object.entries(ps.props);
  return h('div.pset',
    h('div.pset-h', h(`span.nm${sg ? '.sg' : ''}`, name), h(`span.tag${modified ? '.mod' : ps.q ? '' : sg ? '.ok' : ''}`, modified ? 'modified' : ps.q ? 'quantities' : ps.fromType ? 'type' : sg ? 'IFC-SG' : 'pset')),
    entries.map(([k, v]) => propRow(m, el, name, k, v, ps, edited.has(`${name}.${k}`))));
}

function propRow(m, el, pset, prop, value, ps, isEdited) {
  const vt = ps.pids?.[prop]?.[1];
  const unit = /AREA/.test(vt || '') ? ' m²' : /VOLUME/.test(vt || '') ? ' m³' : /LENGTH/.test(vt || '') ? ' m' : '';
  const cls = value === false ? '.f' : value === true ? '.t' : '';
  const row = h('div.prow.editable', { title: `${vt || ''} — click to edit` },
    h('span.pk', prop),
    h(`span.pv${isEdited ? '.edited' : cls}`, `${fmtValue(value)}${value != null && typeof value === 'number' ? unit : ''}`));
  row.addEventListener('click', () => {
    if (row.querySelector('input')) return;
    const input = h('input', { value: value == null ? '' : String(value) });
    const pv = row.querySelector('.pv');
    pv.replaceWith(input);
    input.focus(); input.select();
    const commit = () => {
      const nv = input.value;
      if (nv !== String(value ?? '')) { A.setPropValue(m, el.id, pset, prop, nv, vt); toast(`${pset}.${prop} = ${nv}`, 'ok', 1800); }
      else render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') render(); });
    input.addEventListener('blur', commit);
  });
  return row;
}

function addPropForm(m, el, names) {
  const pset = h('input', { placeholder: 'Pset (e.g. SGPset_Door)', list: 'pset-names', value: names.find((n) => /^SGPset_/.test(n)) || '' });
  const prop = h('input', { placeholder: 'Property' });
  const val = h('input', { placeholder: 'Value', style: { gridColumn: 'span 2' } });
  const dl = h('datalist#pset-names', [...new Set([...names, `SGPset_${el.type.replace(/^Ifc/, '').replace(/StandardCase$/, '')}`])].map((n) => h('option', { value: n })));
  return h('details.pset',
    h('summary.pset-h', h('span.nm', { style: { color: 'var(--muted)' } }, '+ Set a property value')),
    h('div.add-prop', dl, pset, prop, val,
      h('button.btn.btn-tonal.btn-sm', { on: { click: () => {
        if (!pset.value.trim() || !prop.value.trim()) return toast('Pset and property name are required', 'warn');
        A.setPropValue(m, el.id, pset.value.trim(), prop.value.trim(), val.value);
        toast(`Added ${pset.value}.${prop.value}`, 'ok');
      } } }, icon('add'), 'Set value')));
}

function renderEditsBar() {
  const bar = $('#edits-bar');
  if (!state.edits.length) { bar.hidden = true; return; }
  bar.hidden = false;
  const files = [...new Set(state.edits.map((e) => e.key))];
  mount(bar, icon('edit_note'), h('span', h('b', `${state.edits.length} edit${state.edits.length > 1 ? 's' : ''}`), ` pending on ${files.length} model${files.length > 1 ? 's' : ''} — applied in memory; checks see them.`),
    h('span.grow'),
    h('button.btn.btn-ghost.btn-sm', { on: { click: () => showEdits() } }, icon('list'), 'Review'),
    h('button.btn.btn-ghost.btn-sm', { on: { click: () => { if (confirm(`Discard ${state.edits.length} edits?`)) A.discardEdits(); } } }, icon('undo'), 'Discard'),
    ...files.map((k) => { const m = state.models.find((x) => x.key === k); return h('button.btn.btn-primary.btn-sm', { on: { click: () => A.exportIfc(k) } }, icon('download'), `Export ${m?.name || 'IFC'}`); }));
}

async function showEdits() {
  const { openSheet } = await import('../util/dom.js');
  openSheet({ title: `Pending edits (${state.edits.length})`, icon: 'edit_note', wide: true,
    body: h('table.lv', h('tr', h('th', 'File'), h('th', 'Element'), h('th', 'Property'), h('th', 'Old'), h('th', 'New')),
      state.edits.map((e) => h('tr', { style: { cursor: 'pointer' }, on: { click: () => A.select({ key: e.key, id: e.elementId }, { fly: true }) } }, h('td', e.file), h('td', `${e.type} ${e.guid}`), h('td', `${e.pset}.${e.prop}`), h('td', fmtValue(e.old)), h('td', { style: { color: 'var(--primary)' } }, fmtValue(e.value))))) });
}
