// Sequential check runner with progress + abort (REQ-15).

import { implementationOf } from './registry.js';
import { worstOf, SEVERITY } from './severity.js';
import { computeMetrics } from '../metrics.js';

export async function runChecks(rules, { models, preset, gateway, onProgress, onResult, signal }) {
  const t0 = performance.now();
  let metrics = null;
  const results = new Map();
  for (let i = 0; i < rules.length; i++) {
    if (signal?.aborted) break;
    const rule = rules[i];
    onProgress?.({ done: i, total: rules.length, current: rule });
    const log = [];
    const ctx = {
      models, preset, gateway, rule,
      log: (msg, level = 'i') => log.push({ msg, level }),
      metrics: () => (metrics ||= computeMetrics(models, preset)),
    };
    const started = performance.now();
    let findings = [];
    let error = null;
    try {
      const impl = await implementationOf(rule);
      findings = (await impl(rule, ctx)) || [];
    } catch (err) {
      error = err.message || String(err);
      console.error(rule.id, err);
      findings = [{ severity: SEVERITY.WARN, code: 'CHECK_ERROR', label: `Check could not run: ${error}`, elements: [] }];
      log.push({ msg: `[ERROR] ${error}`, level: 'f' });
    }
    for (const f of findings) { f.checkId = rule.id; f.elements ||= []; }
    const res = { checkId: rule.id, severity: worstOf(findings) || SEVERITY.INFO, findings, ms: Math.round((performance.now() - started) * 10) / 10, log, error };
    results.set(rule.id, res);
    onResult?.(res);
    // yield so the UI can paint progress and honour abort
    await new Promise((r) => setTimeout(r, 0));
  }
  onProgress?.({ done: results.size, total: rules.length, current: null });
  return { results, ms: Math.round(performance.now() - t0), aborted: !!signal?.aborted };
}
