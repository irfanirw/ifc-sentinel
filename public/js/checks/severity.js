// The one shared severity vocabulary (REQ-17). Every module, legend, list and
// report counts, colours and sorts with these — one colour means one thing.

export const SEVERITY = { PASS: 'pass', INFO: 'info', WARN: 'warn', FAIL: 'fail' };
export const SEVERITY_LABEL = { pass: 'Compliant', info: 'For information', warn: 'Review', fail: 'Non-compliant' };
export const SEVERITY_SHORT = { pass: 'PASS', info: 'INFO', warn: 'WARN', fail: 'FAIL' };
export const SEVERITY_COLOUR = { pass: 0x8ad987, info: 0x80cfff, warn: 0xffb779, fail: 0xff7a6b };
export const SEVERITY_CSS = { pass: 'var(--sev-pass)', info: 'var(--sev-info)', warn: 'var(--sev-warn)', fail: 'var(--sev-fail)' };
export const SEVERITY_ORDER = ['pass', 'info', 'warn', 'fail'];

export function worstOf(list) {
  let worst = -1;
  for (const s of list) {
    const sev = typeof s === 'string' ? s : s?.severity;
    const i = SEVERITY_ORDER.indexOf(sev);
    if (i > worst) worst = i;
  }
  return worst < 0 ? null : SEVERITY_ORDER[worst];
}

export const bySeverityDesc = (a, b) => SEVERITY_ORDER.indexOf(b.severity) - SEVERITY_ORDER.indexOf(a.severity);
