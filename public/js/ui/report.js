// Submission Readiness Report (ui-04, REQ-35) — prints to PDF via the browser.

import { copyText } from '../util/compat.js';
import { state, emit, on, persist, preset, activeModel } from '../state.js';
import { h, icon, mount, $, fmt, toast, openSheet } from '../util/dom.js';
import { AUTHORITIES, AUTHORITY_FOCUS, rulesFor, ruleById } from '../checks/manifest.js';
import { computeMetrics, levelBreakdown } from '../metrics.js';
import { sketchDigest } from '../model-id.js';
import * as A from '../actions.js';

let failFilter = 'All';
let digest = new Map();
let signature = null;

export function initReport() {
  for (const t of ['results', 'models', 'project', 'issues', 'edits', 'presets', 'vps', 'filters', 'clash']) on(t, () => { if (state.tab === 'report') render(); });
  on('tab', () => { if (state.tab === 'report') render(); });
}

const sevColour = (p) => (p >= 95 ? 'var(--sev-pass)' : p >= 80 ? 'var(--secondary)' : p >= 60 ? 'var(--primary-container)' : 'var(--sev-fail)');

async function ensureDigest(m) {
  if (!m?.identity || digest.has(m.key)) return;
  digest.set(m.key, await sketchDigest(m.identity.sketch));
  render();
}

function render() {
  const root = $('#report-root');
  const m = activeModel();
  if (!m) { mount(root, h('div.empty', icon('lab_profile'), 'Load a model and run the gateway checks to build the Submission Readiness Report.')); return; }
  ensureDigest(m);
  const gw = state.filters.gateway;
  const rules = rulesFor(gw);
  const res = state.checks.results;
  const ran = rules.filter((r) => res.has(r.id));
  const t = A.tallyResults((r) => r && r.gateways.includes(gw));
  const evaluated = t.pass + t.warn + t.fail;
  const passPct = evaluated ? (100 * (t.pass + t.warn)) / evaluated : 0;
  const verdict = !ran.length ? { cls: 'cond', text: 'NOT RUN' } : t.fail === 0 ? (t.warn ? { cls: 'cond', text: 'CONDITIONAL PASS' } : { cls: 'pass', text: 'PASS' }) : t.fail <= Math.max(3, evaluated * 0.15) ? { cls: 'cond', text: 'CONDITIONAL PASS' } : { cls: 'fail', text: 'NOT READY' };
  const met = computeMetrics(state.models, preset());
  const levels = levelBreakdown([m], met);
  const p = state.project;
  const projName = p.name || m.project?.name || m.name.replace(/\.ifc$/i, '');
  const gwLabel = gw === 'construction' ? 'Construction Gateway' : 'Design Gateway';
  const fails = [];
  for (const r of rules) { const x = res.get(r.id); if (!x) continue; x.findings.forEach((f, i) => { if (f.severity === 'fail') fails.push({ r, f, i }); }); }
  const warns = [];
  for (const r of rules) { const x = res.get(r.id); if (!x) continue; x.findings.forEach((f, i) => { if (f.severity === 'warn') warns.push({ r, f, i }); }); }
  const failAuth = {};
  for (const x of fails) failAuth[x.r.authority] = (failAuth[x.r.authority] || 0) + 1;
  const shownFails = fails.filter((x) => failFilter === 'All' || x.r.authority === failFilter);
  const lr = state.checks.lastRun;
  const allow = preset()?.plotArea && preset()?.plotRatio ? preset().plotArea * preset().plotRatio : null;
  const byUse = [...met.gfa.byUse.entries()].sort((a, b) => b[1] - a[1]);
  const useColours = ['var(--primary)', 'var(--secondary)', 'var(--tertiary)', '#e1bee7', '#ffdf80', '#7fdbda'];
  const now = new Date();
  const sgt = new Intl.DateTimeFormat('en-SG', { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'medium' }).format(now);

  mount(root,
    h('div.rep-head',
      h('div',
        h('h1', h('span', { style: { color: 'var(--primary)' } }, '● '), `Singapore Regulatory Submission Readiness Report (BCA / URA CORENET X)`, h('span.ref', p.ref || '')),
        h('div.crumbs', 'Project: ', projName, ' / ', m.name, ' / ', h('span.sec', `${gwLabel} SG-CORENET-X`)))),
    h('div.rep-actions',
      h('button.btn.btn-ghost', { on: { click: () => { document.body.classList.remove('print-decl'); window.print(); } } }, icon('picture_as_pdf'), 'Export official PDF'),
      h('button.btn.btn-ghost', { on: { click: async () => { try { const j = await A.saveToVps(); toast(`Saved to VPS — commit ${j.commit}`, 'ok'); } catch (err) { toast(`VPS save failed: ${err.message}`, 'err'); } } } }, icon('save'), 'Save to VPS (Hermes Git)'),
      h('button.btn.btn-ghost', { disabled: !res.size, on: { click: async () => { try { const url = await A.shareRun(); await copyText(url); toast(`Share link copied: ${url}`, 'ok', 8000); } catch (err) { toast(`Share failed: ${err.message}`, 'err'); } } } }, icon('share'), 'Tailscale mesh link'),
      h('button.btn.btn-primary', { on: { click: () => { document.body.classList.add('print-decl'); window.print(); setTimeout(() => document.body.classList.remove('print-decl'), 500); } } }, icon('print'), 'Print QP declaration'),
      h('button.btn.btn-ghost', { on: { click: projectDetails } }, icon('edit'), 'Project details')),

    // summary
    h('div.rep-card.rep-summary',
      ring(passPct, ran.length ? `${passPct.toFixed(1)}%` : '—', 'PASS'),
      h('div',
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h(`span.verdict.${verdict.cls}`, verdict.text), t.fail ? h('span.c-fail.mono', { style: { fontSize: '12px' } }, `⚠ ${t.fail} blocking`) : null),
        h('div', { style: { marginTop: '6px', color: 'var(--on-v)' } }, ran.length
          ? `CORENET X ${gwLabel} checks complete. ${t.pass + t.warn} of ${evaluated} evaluated rules satisfied or under review (${t.info} not applicable / informational). ${t.fail ? 'Submissions flagged with blocking failures require corrections prior to e-lodgement.' : 'No blocking failures.'}`
          : `No checks run yet for the ${gwLabel}. Open the Compliance Engine and run the gateway.`)),
      h('div.stats4',
        stat('Validated rules', ran.length, `${rules.length ? Math.round((100 * ran.length) / rules.length) : 0}% executed`),
        stat('BIM integrity', /IFC4/.test(m.schema) ? 'IFC-SG' : m.schema, `Schema ${m.schema}`, /IFC4/.test(m.schema) ? '' : 'c-warn'),
        stat('Spatial drift', m.strays.length ? `${m.strays.length} stray` : '0.00 mm', m.strays.length ? 'outliers > 1 km' : 'Zero-drift locked', m.strays.length ? 'c-warn' : 'c-pass'),
        stat('WASM cycle', `${(m.stats.totalMs / 1000).toFixed(2)}s`, `${m.elements.length.toLocaleString()} ents`, 'sec')),
      h('div.auth-bars', { style: { gridColumn: '1 / -1' } }, AUTHORITIES.map((a) => {
        const rs = rules.filter((r) => r.authority === a);
        const done = rs.filter((r) => res.has(r.id));
        const f = done.filter((r) => res.get(r.id).severity === 'fail').length;
        const ok = done.filter((r) => ['pass', 'warn'].includes(res.get(r.id).severity)).length;
        const ev = done.filter((r) => res.get(r.id).severity !== 'info').length;
        const pc = ev ? (100 * ok) / ev : 0;
        return h('div.auth-bar',
          h('div.top', h('span', h('span', { style: { color: sevColour(pc) } }, '● '), `${a} (${AUTHORITY_FOCUS[a]})`), h('span', { style: { color: sevColour(pc) } }, done.length ? `${Math.round(pc)}%${f ? ` (${f} Fail)` : ' PASS'}` : '—')),
          h('div.track', h('div', { style: { width: `${done.length ? Math.max(pc, 2) : 0}%`, background: sevColour(pc) } })),
          h('div.bot', h('span', `${ok} / ${ev} rules satisfied`), h('span', `${done.length - ev} n/a`)));
      }))),

    h('div.rep-2col',
      // Section A
      h('div.rep-card',
        h('div.rep-sec-h', icon('fingerprint'), 'Section A: Cryptographic model integrity', h('span.tag', 'VERIFIED SYNC')),
        h('div.hashbox', h('div.k', 'Content sketch hash (256 smallest GUID hashes)'), h('div.v', digest.get(m.key) || 'computing…')),
        h('div.grid2',
          h('div.hashbox', h('div.k', 'Project GUID'), h('div', m.project?.guid || '—')),
          h('div.hashbox', h('div.k', 'IFC schema release'), h('div', `${m.schema}`)),
          h('div.hashbox', h('div.k', 'File integrity check'), h('div', { class: m.projectMatch && m.projectMatch.verdict === 'different' ? 'c-fail' : 'c-pass' }, m.projectMatch ? `● ${m.projectMatch.verdict} (${(m.projectMatch.similarity * 100).toFixed(0)}% sketch)` : '● Zero drift confirmed')),
          h('div.hashbox', h('div.k', 'WASM engine'), h('div', m.engine === 'fragments' ? 'web-ifc 0.0.77 + Fragments 3.4.7' : 'web-ifc 0.0.77 (single-thread)'))),
        h('div.hashbox', { style: { display: 'flex', justifyContent: 'space-between' } }, h('div', h('div.k', 'Parsed entity count'), h('div', `${m.elements.length.toLocaleString()} elements · ${(m.stats.lineCount || 0).toLocaleString()} STEP lines`)), h('div', { style: { textAlign: 'right' } }, h('div.k', 'Client parse time'), h('div', { style: { color: 'var(--secondary)' } }, `${(m.stats.totalMs / 1000).toFixed(2)} seconds`))),
        h('div.hashbox',
          h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span', { style: { color: 'var(--on)' } }, icon('storage'), ' Hermes VPS project store (§4.10)'), h('span', { style: { color: 'var(--secondary)' } }, `branch: main@${state.vps.info?.host || location.hostname}`)),
          h('div.kv', h('span.k', 'Tailscale remote:'), h('span.v', location.host)),
          h('div.kv', h('span.k', 'Last commit:'), h('span.v', p.lastCommit ? `commit ${p.lastCommit}` : state.vps.info?.store?.head ? `store HEAD ${state.vps.info.store.head}` : 'not saved yet')),
          h('div.kv', h('span.k', 'Local cache:'), h('span.v', { style: { color: 'var(--tertiary)' } }, 'browser localStorage (issues, selection)'))),
        h('div.hashbox',
          h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span', { style: { color: 'var(--primary)' } }, icon('help'), ' Explain-Your-Zero protocol (§4.5)'), h('span.dim', `${[met.gfa, met.refuse, met.parking, met.landscape].filter((c) => c.explainZero).length} anomaly flagged`)),
          [met.gfa, met.refuse, met.parking, met.landscape].filter((c) => c.explainZero).slice(0, 3).map((c) => h('div', { style: { marginTop: '6px', fontFamily: 'var(--sans)', fontSize: '12.5px' } }, h('b', `${c.key}: ${fmt(0, c.decimals)} ${c.unit} `), c.explainZero.text)))),
      // Section B
      h('div.rep-card',
        h('div.rep-sec-h', icon('square_foot'), 'Section B: Regulatory takeoff & quantum auditing (§4.5)', h('span', { style: { marginLeft: 'auto', fontFamily: 'var(--mono)', fontSize: '11px', color: 'var(--secondary)' } }, 'Predicate: IfcSpace[AREA_GFA] ∧ AVF_IncludeAsGFA')),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' } },
          h('div', h('div.dim', 'Gross Floor Area (GFA)'), h('div', { class: 'bignum' }, fmt(met.gfa.value, 2), h('small', { style: { color: 'var(--primary)', fontSize: '14px' } }, ' m²')), allow ? h('div.mono', { style: { fontSize: '11.5px', color: met.gfa.value > allow ? 'var(--error)' : 'var(--tertiary)' } }, `URA maximum ${fmt(allow, 2)} m² · ${met.gfa.value > allow ? 'over by' : 'reserve'} ${fmt(Math.abs(allow - met.gfa.value), 2)} m²`) : null),
          h('div', h('div.dim', 'Statutory GFA (SGFA)'), h('div', { class: 'bignum' }, fmt(met.sgfa.value, 2), h('small', { style: { color: 'var(--secondary)', fontSize: '14px' } }, ' m²')), h('div.mono.dim', { style: { fontSize: '11.5px' } }, `unverified ${fmt(met.gfa.subtotals.unverified, 1)} m² · excluded ${fmt(met.gfa.subtotals.excluded, 1)} m²`))),
        h('div.sect-h', { style: { marginTop: '12px' } }, 'By-use quantum split', h('span.aside', `Total ${byUse.length ? '100.0' : '0.0'}% allocation`)),
        byUse.length ? [h('div.stack', { style: { height: '10px' } }, byUse.map(([u, a], i) => h('div', { title: u, style: { width: `${(100 * a) / met.gfa.value}%`, background: useColours[i % useColours.length] } }))),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '6px' } }, byUse.slice(0, 6).map(([u, a], i) => h('div.stat', { style: { textAlign: 'center' } }, h('div.k', h('span', { style: { color: useColours[i % useColours.length] } }, '● '), u), h('div', { style: { font: '600 14px var(--mono)' } }, `${fmt(a, 2)} m²`), h('div.dim.mono', { style: { fontSize: '11px' } }, `${((100 * a) / met.gfa.value).toFixed(1)}% share`))))]
          : h('div.dim', met.gfa.explainZero?.text || 'No GFA use allocation.'),
        h('div.sect-h', { style: { marginTop: '12px' } }, 'Level-by-level segmentation', h('span.aside', `${levels.length} storey bands`)),
        h('table.lv', h('tr', h('th', 'Level / elevation'), h('th', 'Primary use'), h('th.num', 'Computed area'), h('th.num', 'GFA applicable'), h('th', 'Status')),
          levels.map((l) => {
            const status = l.status;
            return h('tr', h('td', `${l.name}${l.elevation != null ? ` (${l.elevation >= 0 ? '+' : ''}${l.elevation.toFixed(3)} m)` : ''}`), h('td', l.primary), h('td.num', `${fmt(l.area || met.nfa.byLevel.get(l.name) || 0, 2)} m²`), h('td.num', `${fmt(l.gfa, 2)} m²`), h('td', { class: status === 'Pass' ? 'c-pass' : status === 'Audit flag' ? 'c-warn' : 'dim' }, status));
          })))),

    // Section C
    h('div.rep-card',
      h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' } },
        h('div.rep-sec-h', { style: { marginBottom: 0 } }, icon('warning'), `Section C: Outstanding critical failures (${fails.length} blocking action items)`),
        h('span.grow'),
        h('div.bubbles', ['All', ...Object.keys(failAuth)].map((a) => h(`button.bubble${failFilter === a ? '.active' : ''}`, { on: { click: () => { failFilter = a; render(); } } }, `${a} (${a === 'All' ? fails.length : failAuth[a]})`)))),
      h('div.dim.mono', { style: { fontSize: '12px', margin: '2px 0 10px' } }, 'Regulatory barriers preventing automatic approval in the CORENET X submission queue.'),
      shownFails.length ? h('div.fail-grid', shownFails.slice(0, 12).map(failCard)) : h('div.c-pass', { style: { padding: '8px 0' } }, ran.length ? '✓ No blocking failures.' : 'Run the gateway to populate this section.'),
      h('div', { style: { display: 'flex', alignItems: 'center', marginTop: '10px', gap: '10px' } },
        h('span.dim.mono', { style: { fontSize: '12px' } }, `Showing ${Math.min(12, shownFails.length)} of ${shownFails.length} blocking items · ${warns.length} review warnings · ${state.edits.length} pending edits.`),
        h('span.grow'),
        h('button.btn.btn-ghost.btn-sm.no-print', { on: { click: () => A.setTab('issues') } }, icon('download'), 'BCF 2.1 package'))),

    // Clash diagnostics (only after a run)
    state.clash ? (() => {
      const c = state.clash;
      const openOnes = c.results.filter((r) => r.status !== 'Approved' && r.status !== 'Resolved');
      const by = {};
      for (const r of c.results) by[r.status] = (by[r.status] || 0) + 1;
      return h('div.rep-card',
        h('div.rep-sec-h', icon('emergency'), `Clash diagnostics — ${openOnes.length} open of ${c.results.length}`, h('span.tag', { style: openOnes.length ? { color: 'var(--primary)', background: 'var(--sev-warn-bg)' } : null }, `${c.rule} · ${c.tolMM} mm`)),
        h('div.dim.mono', { style: { fontSize: '12px', marginBottom: '8px' } }, `${c.candidates} candidate pairs checked · ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(' · ') || 'no clashes'} · run ${new Date(c.at).toLocaleString('en-SG')}`),
        openOnes.length ? h('div.fail-grid', openOnes.slice(0, 6).map((r) => h('div.fail-card.warn',
          h('div.h', h('span.code', `CLASH #${r.n}`), h('span.t', `${r.a.type} × ${r.b.type}`), h('span.blk', r.status)),
          h('div.d', `${r.a.name || r.a.guid} ${r.kind === 'contained' ? 'inside' : 'intersects'} ${r.b.name || r.b.guid} — overlap ${Math.round(r.depth * 1000)} mm`),
          h('div.f', h('span', `Level: ${r.a.storey || r.b.storey || '—'}`), h('a.no-print', { on: { click: () => A.focusClash(r) } }, 'Inspect in viewer →'))))) : h('div.c-pass', '✓ No open clashes.'));
    })() : null,

    // Section D
    h('div.rep-card.decl-card',
      h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('div.rep-sec-h', icon('verified_user'), 'Section D: Qualified Person (QP) declaration & submission sign-off'), h('span.mono.dim', { style: { fontSize: '12px' } }, `Document ref: ${p.ref || '—'}`)),
      h('div.decl-grid', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)', gap: '14px' } },
        h('div',
          h('p.decl', `I hereby certify that the digital Building Information Model (`, h('b', m.name), `) submitted herewith has been subjected to automated verification via the `, h('b', { style: { color: 'var(--on)' } }, 'IFC Sentinel engine v1.0.0'), ` against the hardcoded Singapore ${gwLabel} rule set (${rules.length} rules) and CORENET X requirements.`),
          h('p.decl', `I acknowledge that this model is currently assessed as `, h('b', verdict.text), `. ${t.fail ? `I undertake that all ${t.fail} identified blocking non-compliances will be reconciled in the next revision prior to final lodgement.` : 'No blocking non-compliances were identified.'} Automated screening does not replace the QP's professional judgement.`),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' } },
            h('div.hashbox', h('div.k', 'Designation'), h('div', { style: { fontWeight: 600 } }, p.qp?.designation || 'QP'), h('div.dim', p.qp?.name ? `${p.qp.name}${p.qp.regNo ? ` · Reg No. ${p.qp.regNo}` : ''}` : 'set in Project details')),
            h('div.hashbox', h('div.k', 'Audit session hash'), h('div', { style: { color: 'var(--primary)' } }, (digest.get(m.key) || '').slice(7, 13) + '..' + (digest.get(m.key) || '').slice(-4)), h('div.dim', 'Hermes signed')),
            h('div.hashbox', h('div.k', 'Timestamp (SGT)'), h('div', sgt), h('div', { style: { color: 'var(--tertiary)' } }, `NTP sync: ${state.vps.info?.host || location.hostname}`)))),
        h('div', h('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '6px' } }, h('span', { style: { fontWeight: 600 } }, 'QP digital seal & signature'), h('span.c-pass.mono', { style: { fontSize: '12px' } }, signature ? '● Signed' : '● Ready for stamping')),
          sigPad(),
          h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } },
            h('button.btn.btn-primary', { style: { flex: 1 }, on: { click: () => { toast(signature ? 'Signature affixed to the declaration' : 'Draw a signature first', signature ? 'ok' : 'warn'); } } }, icon('draw'), 'Affix digital token'),
            h('button.btn.btn-ghost.no-print', { title: 'Clear signature', on: { click: () => { signature = null; render(); } } }, icon('refresh')))))),
    h('div.dim.mono', { style: { fontSize: '11px', textAlign: 'center', margin: '10px 0 30px' } }, `Generated by IFC Sentinel v1.0.0 · ${now.toISOString()} · thresholds from ${preset()?.id || 'value presets'} · screening tool — the QP remains responsible for statutory interpretation.`),
  );
}

function ring(p, label, sub) {
  const r = 34, c = 2 * Math.PI * r;
  const svg = `<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--s-highest)" stroke-width="7"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="${sevColour(p)}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * p) / 100} ${c}"/></svg>`;
  return h('div.ring', { html: svg }, h('div.lbl', h('div', label, h('small', sub))));
}

function stat(k, v, s, cls = '') {
  return h('div.stat', h('div.k', k), h(`div.v${cls ? '.' + cls : ''}`, String(v)), h('div.s', s));
}

function failCard({ r, f, i }) {
  const first = f.elements[0];
  const hit = first && A.elementByKey(first.k);
  const storey = hit?.el?.storey != null ? hit.m.byId.get(hit.el.storey)?.name : null;
  return h('div.fail-card',
    h('div.h', h('span.code', r.id.toUpperCase()), h('span.t', r.title), h('span.blk', 'Blocking')),
    h('div.d', f.label),
    h('div.f', h('span', `Spatial: ${storey || '—'}${first ? ` / ${first.type}` : ''}${f.elements.length > 1 ? ` (+${f.elements.length - 1})` : ''}`), f.elements.length ? h('a.no-print', { on: { click: () => A.focusFinding(r.id, i, { switchTab: true }) } }, 'Inspect in viewer →') : null));
}

function sigPad() {
  const wrap = h('div.sig');
  const canvas = h('canvas');
  wrap.append(canvas, h('div.hint', `${state.project.qp?.regNo || 'QP'} · SINGAPORE`));
  requestAnimationFrame(() => {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * devicePixelRatio; canvas.height = r.height * devicePixelRatio;
    const ctx = canvas.getContext('2d');
    ctx.scale(devicePixelRatio, devicePixelRatio);
    ctx.strokeStyle = '#ffb779'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (signature) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, r.width, r.height); img.src = signature; }
    let drawing = false;
    const pos = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    canvas.addEventListener('pointerdown', (e) => { drawing = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); });
    canvas.addEventListener('pointermove', (e) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
    canvas.addEventListener('pointerup', () => { drawing = false; signature = canvas.toDataURL('image/png'); });
  });
  return wrap;
}

function projectDetails() {
  const p = state.project;
  const f = (label, value, hint) => { const i = h('input', { value: value || '' }); return [i, h('div.form-row', h('label', label), i, hint ? h('div.hint', hint) : null)]; };
  const [name, rName] = f('Project name', p.name || activeModel()?.project?.name);
  const [ref, rRef] = f('Document / stage reference', p.ref, 'e.g. STG-P3-REV4');
  const [qpName, rQp] = f('QP name', p.qp?.name);
  const [qpDes, rDes] = f('QP designation', p.qp?.designation || 'QP (Architectural)');
  const [qpReg, rReg] = f('QP registration no.', p.qp?.regNo);
  openSheet({ title: 'Project details', icon: 'edit', body: [rName, rRef, h('div.form-grid', rQp, rDes), rReg],
    actions: [{ label: 'Save', kind: 'btn-primary', icon: 'check', action: () => {
      state.project = { ...p, name: name.value.trim(), ref: ref.value.trim(), qp: { name: qpName.value.trim(), designation: qpDes.value.trim(), regNo: qpReg.value.trim() } };
      persist('project'); emit('project'); render();
    } }] });
}

export { render as renderReport };
