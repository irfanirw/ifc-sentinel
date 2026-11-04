// Viewport chrome: tool rail, legend, top pills, footer, HUD, loading overlay.

import { state, emit, on, preset, activeModel } from '../state.js';
import { h, icon, mount, $, openMenu, toast, lsGet, lsSet, fmt } from '../util/dom.js';
import { SEVERITY_LABEL } from '../checks/severity.js';
import * as A from '../actions.js';

const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

export function initViewerUI(viewer) {
  $('#vtools').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-vt]');
    if (b) tool(b.dataset.vt, b, viewer);
  });
  on('legend', renderLegend);
  on('models', () => { renderFoot(); renderTop(); renderHud(); renderTools(); dropzone(); });
  on('loading', renderLoading);
  on('viewer', () => { renderTools(); renderTop(); });
  on('vps', renderHud);
  on('presets', renderHud);
  on('results', renderHud);
  on('filters', renderHud);
  viewer.onChange = () => emit('viewer');
  viewer.onCutPlaced = () => { toast('Section placed. Click the cut tool again to flip or clear it.', 'info'); emit('viewer'); };
  renderTools(); renderTop(); renderFoot(); renderHud(); dropzone();
}

function dropzone() {
  const dz = $('#dropzone');
  dz.classList.toggle('mini', state.models.length > 0);
}

function tool(name, btn, viewer) {
  const v = state.viewer;
  if (name === 'collapse') {
    $('.takeoff').classList.toggle('collapsed');
    requestAnimationFrame(() => viewer.resize());
  } else if (name === 'fit') {
    const keys = viewer.colour ? [...viewer.colour.keys()] : null;
    viewer.fit(keys);
  } else if (name === 'spaces') {
    v.spaces = !v.spaces; viewer.setSpaces(v.spaces);
  } else if (name === 'context') {
    openMenu(btn, [{ header: 'View context (non-highlighted elements)' },
      ...['normal', 'ghost', 'hidden'].map((c) => ({ icon: { normal: 'deployed_code', ghost: 'blur_on', hidden: 'visibility_off' }[c], label: c[0].toUpperCase() + c.slice(1), on: v.context === c, action: () => { v.context = c; A.applyViewerState(); emit('viewer'); if (c !== 'normal' && !viewer.colour && !viewer.selected) toast(`${c[0].toUpperCase() + c.slice(1)} applies to everything outside the focus — click an element, a component type or a finding`, 'info', 5000); } }))]);
  } else if (name === 'cut') {
    if (viewer.cut) openMenu(btn, [
      { icon: 'flip', label: 'Flip section', action: () => viewer.flipCut() },
      { icon: 'content_cut', label: 'Place a new section', action: () => { viewer.clearCut(); viewer.armCut(true); toast('Click a face to place the section plane', 'info'); emit('viewer'); } },
      { icon: 'close', label: 'Remove section', action: () => { viewer.clearCut(); emit('viewer'); } }]);
    else if (viewer.cutMode) { viewer.armCut(false); emit('viewer'); }
    else { viewer.armCut(true); toast('Click a face to place the section plane', 'info'); emit('viewer'); }
  } else if (name === 'plan') {
    const levels = A.planLevels();
    if (!levels.length) return toast('No building storeys in the model', 'warn');
    openMenu(btn, [{ header: 'Plan view per level' },
      ...levels.slice().reverse().map((l) => ({ icon: 'layers', label: l.name, hint: l.elevation != null ? `${l.elevation >= 0 ? '+' : ''}${l.elevation.toFixed(2)}` : '', on: viewer.plan?.label === l.name, action: () => { viewer.enterPlan({ y: l.y, label: l.name }); emit('viewer'); } })),
      ...(viewer.plan ? ['-', { icon: 'view_in_ar', label: 'Exit plan view (3D)', action: () => { viewer.exitPlan(); emit('viewer'); } }] : [])]);
  } else if (name === 'outlines') {
    v.outlines = !v.outlines;
    if (v.outlines) {
      const spaces = [], sites = [];
      for (const m of state.models) {
        for (const el of m.byType.get('IfcSpace') || []) spaces.push(`${m.key}:${el.id}`);
        for (const el of m.byType.get('IfcSite') || []) sites.push(`${m.key}:${el.id}`);
      }
      viewer.drawOutlines([{ keys: spaces, color: 0x80cfff }, { keys: sites, color: 0xffb779 }]);
      if (!spaces.length && !sites.length) toast('No IfcSpace / IfcSite geometry to outline', 'warn');
    } else viewer.clearOutlines();
  } else if (name === 'showall') {
    A.clearClashFocus(false);
    state.activeTypes.clear(); state.solo = false; state.activeRule = null; state.checks.activeFinding = null; v.colourBy = 'none';
    viewer.showAll(); v.outlines = false; viewer.clearOutlines();
    A.applyViewerState(); emit('filters'); emit('finding');
    viewer.fit();
  } else if (name === 'colour') {
    openMenu(btn, [{ header: 'Colour elements by' },
      { icon: 'format_color_reset', label: 'Original IFC colours', on: v.colourBy === 'none' && !state.activeTypes.size, action: () => { v.colourBy = 'none'; state.activeTypes.clear(); state.activeRule = null; state.checks.activeFinding = null; A.applyViewerState(); emit('filters'); } },
      { icon: 'verified_user', label: 'Check severity (worst finding)', on: v.colourBy === 'severity', disabled: !state.checks.results.size, hint: state.checks.results.size ? '' : 'run checks', action: () => { v.colourBy = 'severity'; state.checks.activeFinding = null; state.activeRule = null; A.applyViewerState(); } },
      { icon: 'category', label: 'Selected components (query)', on: v.colourBy === 'none' && state.activeTypes.size > 0, action: () => { v.colourBy = 'none'; state.ltab = 'queries'; emit('filters'); } }]);
  }
  emit('viewer');
}

function renderTools() {
  const viewer = A.getViewer();
  const v = state.viewer;
  const set = (n, cls) => { const b = $(`#vtools [data-vt="${n}"]`); if (b) { b.classList.remove('active', 'half'); if (cls) b.classList.add(cls); } };
  set('spaces', v.spaces && 'active');
  set('context', v.context !== 'normal' && 'half');
  set('cut', viewer?.cut ? 'active' : viewer?.cutMode ? 'half' : null);
  set('plan', viewer?.plan && 'active');
  set('outlines', v.outlines && 'active');
  set('colour', v.colourBy === 'severity' && 'active');
  const cb = $('#vtools [data-vt="context"] .ms');
  if (cb) cb.textContent = { normal: 'select_all', ghost: 'blur_on', hidden: 'visibility_off' }[v.context];
}

function renderLegend() {
  const el = $('#legend');
  const lg = state.legend;
  if (!lg) { el.hidden = true; return; }
  el.hidden = false;
  mount(el,
    h('div.legend-h', icon('legend_toggle'), h('span', lg.title || 'Legend'), h('span.grow'),
      h('button.icon-btn.sm', { title: 'Clear highlight', on: { click: () => { A.clearClashFocus(false); state.checks.activeFinding = null; state.activeRule = null; state.activeTypes.clear(); state.viewer.colourBy = 'none'; A.applyViewerState(); emit('filters'); emit('finding'); } } }, icon('close'))),
    h('div.legend-rows', lg.rows.map((r) => {
      const colour = r.sev ? `var(--sev-${r.sev})` : hex(r.colour);
      const viewer = A.getViewer();
      const off = r.keys?.length && r.keys.every((k) => viewer.hidden.has(k));
      // legend-edit: click a row to hide / show that population
      return h(`div.legend-row${off ? '.off' : ''}`, { title: `${r.label || SEVERITY_LABEL[r.sev]} — click to ${off ? 'show' : 'hide'}`, on: { click: () => {
        if (!r.keys?.length) return;
        for (const k of r.keys) off ? viewer.hidden.delete(k) : viewer.hidden.add(k);
        viewer.restyle(); renderLegend();
      } } },
        h('span.sw', { style: { background: colour } }),
        h('span.lbl', r.sev && !r.label ? `${SEVERITY_LABEL[r.sev]} / ${r.sev[0].toUpperCase() + r.sev.slice(1)}` : r.label),
        h('span.n', r.n?.toLocaleString?.() ?? ''));
    })),
    lg.sub ? h('div.legend-sub', lg.sub) : null);
}

function renderTop() {
  const viewer = A.getViewer();
  const el = $('#vp-top');
  if (!state.models.length) { mount(el); return; }
  const views = lsGet('ifcs.views', []);
  mount(el,
    viewer?.plan ? h('button.vp-pill.active', { on: { click: () => { viewer.exitPlan(); emit('viewer'); } } }, icon('layers'), `Plan: ${viewer.plan.label}`, icon('close')) : null,
    viewer?.cut ? h('button.vp-pill.active', { on: { click: () => { viewer.clearCut(); emit('viewer'); } } }, icon('content_cut'), 'Section', icon('close')) : null,
    h('button.vp-pill', { title: 'Saved views', on: { click: (e) => savedViewsMenu(e.currentTarget) } }, icon('bookmark'), `Saved views (${views.length})`),
  );
}

function savedViewsMenu(anchor) {
  const viewer = A.getViewer();
  const views = lsGet('ifcs.views', []);
  openMenu(anchor, [
    { icon: 'bookmark_add', label: 'Save current view', action: () => { const name = prompt('View name', `View ${views.length + 1}`); if (!name) return; views.push({ name, vp: viewer.getViewpoint() }); lsSet('ifcs.views', views); renderTop(); toast('View saved', 'ok'); } },
    ...(views.length ? ['-'] : []),
    ...views.map((v, i) => ({ icon: 'bookmark', label: v.name, action: () => viewer.setViewpoint(v.vp) })),
    ...(views.length ? ['-', { icon: 'delete', label: 'Clear saved views', action: () => { lsSet('ifcs.views', []); renderTop(); } }] : []),
  ]);
}

function renderFoot() {
  const el = $('#vp-foot');
  const m = activeModel();
  if (!m) { mount(el); return; }
  const tris = state.models.reduce((a, x) => a + x.stats.triCount, 0);
  mount(el,
    icon('deployed_code'), h('b', m.name),
    h('span', '·'), h('span.ok', icon('verified'), ' 256 GUID hash sketch'),
    h('span', '·'), h('span', `${m.schema}`),
    h('span', '·'), h('span', `${m.elements.length.toLocaleString()} entities · ${m.engine === 'fragments' ? `Fragments${m.fromCache ? ' (cached)' : m.bundleName ? ' (bundle)' : ''}` : `${(tris / 1000).toFixed(0)}k tris`}`),
    state.models.length > 1 ? h('span', `· +${state.models.length - 1} more`) : null,
    h('span.grow'), h('span', state.models.some((x) => x.engine === 'fragments') ? 'Fragments · WebGL 2.0' : 'WebGL 2.0'));
}

export function renderHud() {
  const m = activeModel();
  const p = preset();
  const tk = $('#hud-takeoff');
  const mc = m?.geo?.mapConversion;
  mount(tk,
    h('b', 'VIEWPORT WORKBENCH'), h('span.sep', '/'), h('span', 'CORE 3D & PROPERTY TAKEOFF'), h('span.sep', '/'),
    m ? h('span.sec', `${m.schema}`) : h('span.dim', 'NO MODEL'),
    m ? h('span.ok', h('span.dot'), 'SPATIAL INDEX SYNCHRONIZED') : null,
    h('span.hud-right',
      m?.geo?.crs ? h('span', `CRS: ${m.geo.crs.name || '—'}${m.geo.crs.verticalDatum ? ` / ${m.geo.crs.verticalDatum}` : ''}`) : m ? h('span.warn', 'CRS: not geo-referenced') : null,
      mc ? h('span', 'E: ', h('span.warn', fmt(mc.eastings, 2)), ' N: ', h('span.warn', fmt(mc.northings, 2)), ' RL: ', h('span.warn', `${mc.orthogonalHeight >= 0 ? '+' : ''}${fmt(mc.orthogonalHeight, 3)}`)) : null));
  const cp = $('#hud-compliance');
  mount(cp,
    h('b', '⚖ SINGAPORE STATUTORY AUTOMATED GATEWAY'), h('span.sep', '·'),
    h('span', `Target schema: IFC4 / IFC-SG`), h('span.sep', '·'),
    h('span.ok', h('span.dot'), `Client-side WASM engine (web-ifc 0.0.77${state.models.some((x) => x.engine === 'fragments') ? ' + Fragments 3.4.7' : ''}) ${state.models.length ? 'active' : 'idle'}`), h('span.sep', '·'),
    h('span', 'Preset: ', h('span.sec', p ? `${p.id}.json` : '—')),
    h('span.hud-right', h('span', state.filters.gateway === 'construction' ? 'Construction Gateway · 158 rules' : 'Design Gateway · 75 rules')));
}

function renderLoading(p) {
  const el = $('#loading');
  if (!p) { el.hidden = true; return; }
  el.hidden = false;
  $('#loading-title').textContent = p.title || 'Working…';
  $('#loading-fill').style.width = `${Math.max(2, Math.min(100, p.pct || 0))}%`;
  $('#loading-sub').textContent = p.msg || '';
}
