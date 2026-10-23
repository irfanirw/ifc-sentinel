// Main-thread client for the parse worker (RPC over postMessage).

let worker = null;
let seq = 0;
const pending = new Map();

function ensure() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if (m.progress) return p.onProgress?.(m.progress);
    if (m.geometry) return p.onGeometry?.(m.geometry);
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result);
    else { const err = new Error(m.error); err.workerStack = m.stack; p.reject(err); }
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'IFC worker crashed (out of memory?)'));
    pending.clear();
    worker = null;
  };
  return worker;
}

export function call(cmd, args, { onProgress, onGeometry, transfer } = {}) {
  const w = ensure();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress, onGeometry });
    w.postMessage({ id, cmd, args }, transfer || []);
  });
}

export const engineVersion = () => call('version').then((r) => r.version).catch(() => 'unknown');
