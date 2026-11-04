// Left panel of Takeoff & Viewer: QUERIES · COMPLIANCE · ISSUES (REQ-10…14)
// plus the Quantum Takeoff dock (REQ-22…26).

import { state, emit, on, persist, preset } from '../state.js';
import { h, icon, mount, $, fmt, fmtInt, debounce, openSheet } from '../util/dom.js';
import { MANIFEST, AUTHORITIES, rulesFor, ruleById } from '../checks/manifest.js';
import { SEVERITY_SHORT, worstOf } from '../checks/severity.js';
import { elementsOfType, typeFamily } from '../ifc/model.js';
import { computeMetrics, levelBreakdown } from '../metrics.js';
import * as A from '../actions.js';

const body = () => $('#lpanel-body');

export function initLeftPanel() {
  for (const b of document.querySelectorAll('.ltabs button')) {
    b.addEventListener('click', () => { state.ltab = b.dataset.ltab; render(); });
  }
  for (const t of ['models', 'filters', 'results', 'issues', 'run', 'edits', 'presets', 'tab']) on(t, () => render());
  on('selection', () => {});
  render();
}

function render() {
  for (const b of document.querySelectorAll('.ltabs button')) b.classList.toggle('active', b.dataset.ltab === state.ltab);
  const open = state.issues.filter((i) => !/resolved|closed/i.test(i.status)).length;
  const badge = $('#ltab-issue-count');
  badge.hidden = !open; badge.textContent = open;
  if (state.ltab === 'queries') renderQueries();
  else if (state.ltab === 'compliance') renderCompliance();
  else renderIssues();
  renderDock();
}

// ---------------------------------------------------------------- filters

function rulesUnderFilters({ ignoreAuthority = false } = {}) {
  const f = state.filters;
  return rulesFor(f.gateway).filter((r) => (ignoreAuthority || f.authority === 'All' || r.authority === f.authority) && (f.priority === 'All' || r.priority === f.priority.toLowerCase()));
}

function setFilter(k, v) {
  state.filters[k] = v;
  persist('filters');
  emit('filters');
}

function filterTiers() {
  const f = state.filters;
  const counts = { design: rulesFor('design').length, construction: rulesFor('construction').length };
  const authCounts = {};
  for (const r of rulesFor(f.gateway)) authCounts[r.authority] = (authCounts[r.authority] || 0) + 1;
  const prioCounts = {};
  for (const r of rulesUnderFilters()) prioCounts[r.priority] = (prioCounts[r.priority] || 0) + 1;
  return [
    h('div.sect',
      h('div.sect-h', 'Gateway stage', h('span.aside', 'BCA CORENET X')),
      h('div.seg', ['design', 'construction'].map((g) => h(`button${f.gateway === g ? '.active' : ''}`, { on: { click: () => setFilter('gateway', g) } },
        g === 'design' ? 'Design Gateway' : 'Construction', h('span.n', `(${counts[g]})`))))),
    h('div.sect',
      h('div.sect-h', 'Regulatory authority', f.authority !== 'All' || f.priority !== 'All' || f.text ? h('span.link', { on: { click: () => { state.filters = { ...state.filters, authority: 'All', priority: 'All', text: '' }; persist('filters'); emit('filters'); } } }, 'Reset') : null),
      h('div.bubbles',
        h(`button.bubble${f.authority === 'All' ? '.active' : ''}`, { on: { click: () => setFilter('authority', 'All') } }, 'All', h('span.n', `(${AUTHORITIES.length})`)),
        AUTHORITIES.map((a) => h(`button.bubble${f.authority === a ? '.active' : ''}`, { title: `${authCounts[a] || 0} rules`, on: { click: () => setFilter('authority', a) } }, a)))),
    h('div.sect',
      h('div.sect-h', 'Audit criticality'),
      h('div.seg', ['All', 'High', 'Medium', 'Low'].map((p) => h(`button${f.priority === p ? '.active' : ''}${p !== 'All' ? `.prio-${p.toLowerCase()}` : ''}`, { title: p === 'All' ? '' : `${prioCounts[p.toLowerCase()] || 0} rules`, on: { click: () => setFilter('priority', p) } }, p)))),
  ];
}

function searchBox(placeholder) {
  const input = h('input', { type: 'search', placeholder, value: state.filters.text || '', autocomplete: 'off', spellcheck: false });
  const commit = debounce(() => { state.filters.text = input.value; persist('filters'); emit('filters'); setTimeout(() => { const i = body().querySelector('.search input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 220);
  input.addEventListener('input', commit);
  return h('div.search', icon('search'), input, state.filters.text ? h('button', { title: 'Clear', on: { click: () => { state.filters.text = ''; persist('filters'); emit('filters'); } } }, icon('cancel')) : null);
}

// ---------------------------------------------------------------- QUERIES

function componentVocabulary() {
  const rules = rulesUnderFilters();
  const vocab = new Map(); // family -> { rules:[], count }
  for (const r of rules) for (const ent of r.requires.entities) {
    if (ent === 'IfcProduct' || ent === 'IfcProject') continue;
    const fam = typeFamily(ent);
    if (!vocab.has(fam)) vocab.set(fam, { type: fam, rules: [] });
    vocab.get(fam).rules.push(r);
  }
  // also every class actually in the model, so any population can be selected
  if (state.filters.authority === 'All' && state.filters.priority === 'All') {
    for (const m of state.models) for (const t of m.byType.keys()) {
      const fam = typeFamily(t);
      if (/IfcProject|IfcBuilding$/.test(fam)) continue;
      if (!vocab.has(fam)) vocab.set(fam, { type: fam, rules: [] });
    }
  }
  for (const v of vocab.values()) v.count = state.models.reduce((a, m) => a + elementsOfType(m, v.type).length, 0);
  return [...vocab.values()];
}

function renderQueries() {
  const vocab = componentVocabulary();
  const text = (state.filters.text || '').trim().toLowerCase();
  const matches = (v) => !text || v.type.toLowerCase().includes(text) || v.rules.some((r) => `${r.title} ${r.params?.prop || ''} ${r.id}`.toLowerCase().includes(text));
  const present = vocab.filter((v) => v.count > 0);
  let shown = vocab.filter(matches);
  if (state.filters.onlyPresent && state.models.length) shown = shown.filter((v) => v.count > 0);
  shown.sort((a, b) => (b.count > 0) - (a.count > 0) || b.count - a.count || a.type.localeCompare(b.type));

  const sevOf = (v) => worstOf(v.rules.map((r) => state.checks.results.get(r.id)?.severity).filter(Boolean));
  const chip = (v) => {
    const active = state.activeTypes.has(v.type);
    const sev = sevOf(v);
    return h(`button.chip${active ? '.active' : ''}${v.count ? '' : '.absent'}`, {
      title: `${v.rules.length} rule${v.rules.length === 1 ? '' : 's'}${sev ? ` · worst ${SEVERITY_SHORT[sev]}` : ''}`,
      on: { click: (e) => toggleType(v.type, e.shiftKey || e.metaKey || e.ctrlKey) },
    }, h('span.pip', { style: { background: sev ? `var(--sev-${sev})` : null } }), v.type, h('span.n', `(${v.count})`), active ? icon('check_circle') : null);
  };

  const activeList = [...state.activeTypes];
  const focusRules = activeList.length ? rulesUnderFilters().filter((r) => r.requires.entities.some((e) => activeList.includes(typeFamily(e)))).filter((r) => !text || `${r.title} ${r.params?.prop || ''} ${r.id}`.toLowerCase().includes(text)) : [];

  mount(body(),
    h('label.check-row', h('input', { type: 'checkbox', checked: state.filters.onlyPresent, on: { change: (e) => setFilter('onlyPresent', e.target.checked) } }), 'Only components present in model',
      h('span.count', `${present.length} / ${vocab.length}`)),
    filterTiers(),
    h('div.sect', searchBox('Filter component or property…')),
    h('div.sect',
      h('div.sect-h', h('span', 'Components ', h('span.aside', `${shown.length} shown${state.activeTypes.size ? ` · ${state.activeTypes.size} active` : ''}`)),
        h('div.chip-tools',
          h('button.icon-btn.sm', { title: 'Select all shown', on: { click: () => { for (const v of shown) if (v.count) state.activeTypes.add(v.type); changed(); } } }, icon('select_all')),
          h('button.icon-btn.sm', { title: 'Clear selection', on: { click: () => { state.activeTypes.clear(); state.solo = false; state.activeRule = null; changed(); } } }, icon('deselect')),
          h(`button.icon-btn.sm${state.solo ? '.active' : ''}`, { title: state.solo ? 'Solo on — showing only the selection' : 'Solo: isolate the selected population', style: state.solo ? { color: 'var(--primary)' } : null, on: { click: () => { state.solo = !state.solo; changed(); } } }, icon(state.solo ? 'visibility' : 'visibility_off')))),
      shown.length ? h('div.chips', shown.map(chip)) : h('div.empty', state.models.length ? 'No components match.' : 'Load a model to see which components are present.')),
    focusRules.length ? h('div.sect',
      h('div.sect-h', 'Property queries', h('span.aside', `${focusRules.length} rules`)),
      h('div.rules-list', focusRules.map((r) => {
        const res = state.checks.results.get(r.id);
        const pass = res?.findings.filter((f) => f.severity === 'pass').reduce((a, f) => a + f.elements.length, 0) || 0;
        const bad = res?.findings.filter((f) => f.severity === 'fail' || f.severity === 'warn').reduce((a, f) => a + f.elements.length, 0) || 0;
        return h(`div.rule-q${state.activeRule === r.id ? '.active' : ''}`, { on: { click: () => queryRule(r) } },
          h('span.auth.' + r.authority.replace('-', ''), r.authority),
          h('div', { style: { minWidth: 0 } },
            h('div.rq-prop', r.params?.prop || r.title),
            h('div.rq-pset', r.params?.psets ? r.params.psets.join(' / ') : r.title)),
          h('div.rq-cov', res ? h('span', { class: `c-${res.severity}` }, res.severity === 'info' ? 'n/a' : `${pass}/${pass + bad}`) : h('span.dim', 'run')));
      }))) : null,
  );
}

function toggleType(t, additive) {
  if (state.activeTypes.has(t)) state.activeTypes.delete(t);
  else { if (!additive) state.activeTypes.clear(); state.activeTypes.add(t); }
  state.activeRule = null;
  state.checks.activeFinding = null;
  changed();
  const keys = [...state.activeTypes].flatMap((x) => A.keysOfType(x));
  if (keys.length) A.getViewer().fit(keys);
}

async function queryRule(rule) {
  state.activeRule = state.activeRule === rule.id ? null : rule.id;
  state.checks.activeFinding = null;
  if (state.activeRule && !state.checks.results.has(rule.id)) await A.runChecks([rule], { quiet: true });
  changed();
}

function changed() {
  A.applyViewerState();
  render();
}

// ---------------------------------------------------------------- COMPLIANCE (mini)

function renderCompliance() {
  const rules = rulesUnderFilters();
  const text = (state.filters.text || '').toLowerCase();
  const list = rules.filter((r) => !text || `${r.id} ${r.title} ${r.authority}`.toLowerCase().includes(text));
  const run = state.checks;
  const t = A.tallyResults((r) => r && list.includes(r));
  mount(body(),
    filterTiers(),
    h('div.sect', searchBox('Filter checks…')),
    h('div.sect',
      h('div.seg', { style: { marginBottom: '8px' } },
        h(`button${state.viewer.colourBy === 'severity' ? '.active' : ''}`, { on: { click: () => { state.viewer.colourBy = state.viewer.colourBy === 'severity' ? 'none' : 'severity'; state.checks.activeFinding = null; A.applyViewerState(); render(); } } }, icon('palette'), 'Colour model by severity')),
      run.running
        ? h('button.btn.btn-danger.btn-block', { on: { click: () => A.abortRun() } }, icon('stop_circle'), `Abort (${run.progress?.done || 0}/${run.progress?.total || 0})`)
        : h('button.btn.btn-primary.btn-block', { disabled: !state.models.length, on: { click: () => A.runChecks(list) } }, icon('play_arrow'), `Run ${list.length} checks`),
      run.results.size ? h('div.yield-grid', { style: { marginTop: '8px' } },
        h('div', h('span.c-pass', '● Compliant'), h('b', t.pass)), h('div', h('span.c-fail', '● Non-compliant'), h('b', t.fail)),
        h('div', h('span.c-warn', '● Review'), h('b', t.warn)), h('div', h('span.c-info', '● Information'), h('b', t.info))) : null),
    h('div.reg-list', list.map((r) => {
      const res = run.results.get(r.id);
      return h('div.reg-item', { on: { click: () => { const i = res?.findings.findIndex((f) => f.severity !== 'pass') ?? -1; if (res) A.focusFinding(r.id, i >= 0 ? i : 0); } } },
        h('span.sw', { style: { background: res ? `var(--sev-${res.severity})` : 'var(--s-highest)' } }),
        h('span.auth.' + r.authority.replace('-', ''), r.authority),
        h('span.t', { title: r.summary }, r.title),
        h('span.st', { class: res ? `c-${res.severity}` : 'dim' }, res ? SEVERITY_SHORT[res.severity] : r.priority[0].toUpperCase()));
    })),
  );
}

// ---------------------------------------------------------------- ISSUES (mini)

function renderIssues() {
  const list = state.issues;
  mount(body(),
    h('div.sect', { style: { display: 'flex', gap: '6px' } },
      h('button.btn.btn-primary', { style: { flex: 1 }, disabled: !state.models.length, on: { click: () => { const i = A.newIssue(); A.setTab('issues'); } } }, icon('add_a_photo'), 'New issue from viewport'),
      h('button.btn.btn-ghost', { on: { click: () => A.setTab('issues') } }, icon('open_in_new'))),
    list.length ? h('div.issue-list', list.map((i) => h(`div.issue-card${/resolved|closed/i.test(i.status) ? '.resolved' : ''}`, { on: { click: () => { A.restoreIssueViewpoint(i); state.activeIssue = i.guid; } } },
      h('div.ih', h(`span.prio-tag.${/resolved|closed/i.test(i.status) ? 'resolved' : String(i.priority).toLowerCase()}`, /resolved|closed/i.test(i.status) ? 'resolved' : i.priority), h('span', `#${String(i.number || '').padStart(2, '0')}`), i.authority ? h('span.dim', i.authority) : null),
      h('div.it', i.title),
      h('div.id', (i.description || '').slice(0, 140)))))
      : h('div.empty', icon('task_alt'), 'No issues yet. Raise one from the viewport, or from a finding in the Compliance Engine.'),
  );
}

// ---------------------------------------------------------------- Quantum takeoff dock

// Metrics only change with the models, their edits or the preset — not with check
// progress, which re-renders this panel on every tick (costly on large models).
let metCache = { key: null, met: null };
function currentMetrics() {
  const p = preset();
  const key = JSON.stringify([state.models.map((m) => m.key), state.edits.map((e) => [e.key, e.elementId, e.pset, e.prop, e.value]), p]);
  if (metCache.key !== key) metCache = { key, met: computeMetrics(state.models, p) };
  return metCache.met;
}

function renderDock() {
  const dock = $('#takeoff-dock');
  if (!state.models.length) { dock.hidden = true; return; }
  dock.hidden = false;
  const met = currentMetrics();
  state.metrics = met;
  const sg = met.gfaSpaces.length > 0;
  const cards = sg ? [met.gfa, met.sgfa] : [met.nfa, met.coverage];
  const allow = preset()?.plotArea && preset()?.plotRatio ? preset().plotArea * preset().plotRatio : null;
  const zero = [met.gfa, met.sgfa, met.refuse, met.parking, met.landscape].find((c) => c.explainZero && (sg || c.id !== 'gfa'));
  mount(dock,
    h('div.dock-h', h('span', icon('analytics'), 'Quantum takeoff'), h('span.aside', sg ? 'SG URA/BCA ruleset' : 'model quantities')),
    h('div.cards', cards.map((c, i) => h('div.card', { title: `${c.where}\nSource: ${c.source}`, on: { click: () => openDashboard() } },
      h('div.k', c.key),
      h(`div.v${c.value ? (i ? '.sec' : '.pri') : '.zero'}`, fmt(c.value, c.decimals), h('small', c.unit)),
      h(`div.meter${i ? '.sec' : ''}`, h('div', { style: { width: `${Math.min(100, allow && c.unit === 'm²' ? (100 * c.value) / allow : c.unit === '%' ? c.value : 60)}%` } }))))),
    zero ? h('div.explain', icon('help'), h('b', 'Explain-Your-Zero: '), `${zero.key}: 0 ${zero.unit}. `, zero.explainZero.text) : null,
    h('div', { style: { display: 'flex', gap: '6px', marginTop: '8px' } },
      h('button.btn.btn-ghost.btn-sm', { style: { flex: 1 }, on: { click: openDashboard } }, icon('dashboard'), 'Dashboard'),
      h('button.btn.btn-ghost.btn-sm', { style: { flex: 1 }, on: { click: () => A.setTab('report') } }, icon('lab_profile'), 'Report')),
  );
}

export function openDashboard() {
  const met = computeMetrics(state.models, preset());
  const rows = levelBreakdown(state.models, met);
  const card = (c, extra) => h('div.card', { style: { cursor: 'default' } },
    h('div.k', c.key), h(`div.v${c.value ? '' : '.zero'}`, fmt(c.value, c.decimals), h('small', c.unit)),
    c.sub ? h('div.sub', c.sub) : null, extra,
    h('div.sub', { title: c.source }, h('span.dim', 'where '), c.where),
    h('div.sub', h('span.dim', 'source '), c.source || '—'),
    c.explainZero ? h('div.explain', icon('help'), h('b', c.explainZero.reason === 'false' ? 'Zero — property FALSE: ' : 'Zero — property missing: '), c.explainZero.text) : null);
  const gfaSubs = met.gfaSpaces.length ? h('div.sub', `Verified ${fmt(met.gfa.subtotals.verified, 1)} · Not yet verified ${fmt(met.gfa.subtotals.unverified, 1)} · Excluded ${fmt(met.gfa.subtotals.excluded, 1)} m²`) : null;
  const byUse = [...met.gfa.byUse.entries()].sort((a, b) => b[1] - a[1]);
  openSheet({
    title: 'Dashboard — takeoff metrics', icon: 'dashboard', wide: true,
    body: [
      h('div.cards', { style: { gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' } },
        card(met.gfa, gfaSubs), card(met.sgfa), card(met.nfa), card(met.parking), card(met.refuse), card(met.coverage), card(met.landscape)),
      byUse.length ? h('div', { style: { marginTop: '14px' } }, h('div.sect-h', 'By-use quantum (GFA group-by AGF_DevelopmentUse)'),
        h('table.lv', h('tr', h('th', 'Use'), h('th.num', 'GFA m²'), h('th.num', 'Share')),
          byUse.map(([u, a]) => h('tr', h('td', u), h('td.num', fmt(a, 2)), h('td.num', `${((100 * a) / (met.gfa.value || 1)).toFixed(1)}%`))))) : null,
      h('div', { style: { marginTop: '14px' } }, h('div.sect-h', 'Segment by level'),
        h('table.lv', h('tr', h('th', 'Level'), h('th.num', 'Elevation'), h('th', 'Primary use'), h('th.num', 'Spaces'), h('th.num', 'SGFA m²'), h('th.num', 'GFA m²'), h('th.num', 'Room area m²')),
          rows.map((r) => h('tr', h('td', r.name), h('td.num', r.elevation != null ? `${r.elevation >= 0 ? '+' : ''}${r.elevation.toFixed(3)}` : '—'), h('td', r.primary), h('td.num', fmtInt(r.spaces)), h('td.num', fmt(r.sgfa, 2)), h('td.num', fmt(r.gfa, 2)), h('td.num', fmt(met.nfa.byLevel.get(r.name) || 0, 2)))))),
    ],
  });
}
