// Tiny DOM helpers — no framework.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// h('div.cls#id', { attrs, on: { click } }, ...children)
export function h(tag, attrs, ...children) {
  if (attrs == null || typeof attrs !== 'object' || Array.isArray(attrs) || attrs instanceof Node) {
    if (attrs !== undefined && attrs !== null) children.unshift(attrs);
    attrs = {};
  }
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag);
  const el = document.createElement(m?.[1] || 'div');
  if (m?.[2]) for (const part of m[2].match(/[.#][\w-]+/g)) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const icon = (name, cls = '') => h(`span.ms${cls ? '.' + cls : ''}`, name);

export function mount(root, ...children) {
  root.replaceChildren();
  append(root, children);
  return root;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmt(n, d = 2) {
  if (n == null || Number.isNaN(n)) return '—';
  if (typeof n !== 'number') return String(n);
  return n.toLocaleString('en-SG', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export const fmtInt = (n) => (n == null ? '—' : Math.round(n).toLocaleString('en-SG'));
export function fmtBytes(b) {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function ago(ts) {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function fmtValue(v) {
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  if (v == null || v === '') return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : fmt(v, Math.abs(v) < 10 ? 3 : 2);
  return String(v);
}

// ---------- toasts ----------
export function toast(msg, kind = 'info', ms = 4200) {
  const ico = { ok: 'check_circle', warn: 'warning', err: 'error', info: 'info' }[kind] || 'info';
  const t = h(`div.toast.${kind}`, icon(ico), h('div', msg));
  document.getElementById('toasts').append(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, ms);
  return t;
}

// ---------- popup menu ----------
let menuCleanup = null;
export function openMenu(anchor, items) {
  closeMenu();
  const menu = document.getElementById('menu');
  mount(menu, items.map((it) => {
    if (it === '-') return h('hr');
    if (it.header) return h('div.mh', it.header);
    return h(`button${it.on ? '.on' : ''}`, { disabled: it.disabled, on: { click: () => { closeMenu(); it.action?.(); } } },
      icon(it.icon || 'chevron_right'), h('span', it.label), it.hint ? h('span.hint', it.hint) : null);
  }));
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = r.left, y = r.bottom + 4;
  if (x + mw > innerWidth - 8) x = Math.max(8, r.right - mw);
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 4);
  menu.style.left = `${x}px`; menu.style.top = `${y}px`;
  const off = (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  const key = (e) => { if (e.key === 'Escape') closeMenu(); };
  setTimeout(() => { document.addEventListener('pointerdown', off); document.addEventListener('keydown', key); });
  menuCleanup = () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', key); };
}
export function closeMenu() {
  document.getElementById('menu').hidden = true;
  menuCleanup?.(); menuCleanup = null;
}

// ---------- modal sheet ----------
export function openSheet({ title, icon: ico = 'tune', body, actions = [], wide = false, onClose }) {
  const sheet = document.getElementById('sheet');
  const close = () => { sheet.hidden = true; sheet.replaceChildren(); document.removeEventListener('keydown', key); onClose?.(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const card = h(`div.sheet-card${wide ? '.wide' : ''}`,
    h('div.sheet-h', icon(ico), h('span', title), h('span.grow'), h('button.icon-btn.sm', { title: 'Close', on: { click: close } }, icon('close'))),
    h('div.sheet-b', body),
    actions.length ? h('div.sheet-f', actions.map((a) => h(`button.btn.${a.kind || 'btn-ghost'}`, { on: { click: async () => { const keep = await a.action?.(); if (keep !== true) close(); } } }, a.icon ? icon(a.icon) : null, a.label))) : null);
  mount(sheet, card);
  sheet.hidden = false;
  sheet.onclick = (e) => { if (e.target === sheet) close(); };
  document.addEventListener('keydown', key);
  return { close, card };
}

// ---------- tooltips ----------
export function installTooltips() {
  let tip = null;
  const show = (el) => {
    const text = el.getAttribute('data-tip') || el.getAttribute('title');
    if (!text) return;
    if (el.hasAttribute('title')) { el.setAttribute('data-tip', text); el.removeAttribute('title'); }
    tip?.remove();
    tip = h('div.tip', text);
    document.body.append(tip);
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.right + 8, y = r.top + r.height / 2 - th / 2;
    if (x + tw > innerWidth - 4) { x = r.left + r.width / 2 - tw / 2; y = r.bottom + 6; }
    if (x < 4) x = 4;
    if (y + th > innerHeight - 4) y = r.top - th - 6;
    tip.style.left = `${x}px`; tip.style.top = `${y}px`;
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest?.('.rail button, .vtools button, [data-tip]');
    if (el) show(el);
  });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest?.('.rail button, .vtools button, [data-tip]');
    if (el && !el.contains(e.relatedTarget)) { tip?.remove(); tip = null; }
  });
  document.addEventListener('pointerdown', () => { tip?.remove(); tip = null; });
}

export function download(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

export const debounce = (fn, ms = 150) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
