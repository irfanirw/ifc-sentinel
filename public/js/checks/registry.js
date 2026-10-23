// Static MANIFEST + lazy load() (REQ-16). Modules are imported on first use only.

import { MANIFEST, ruleById } from './manifest.js';

export { MANIFEST, ruleById };

const cache = new Map();
export function load(module) {
  if (!cache.has(module)) cache.set(module, import(`./${module}/index.js`));
  return cache.get(module);
}

export async function implementationOf(rule) {
  const mod = await load(rule.module);
  const fn = mod[rule.fn];
  if (typeof fn !== 'function') throw new Error(`${rule.module}/${rule.fn} is not implemented`);
  return fn;
}
