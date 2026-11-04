// Main-thread side of the IFC → .frag converter: one dedicated worker per job,
// terminated afterwards so web-ifc's heap is returned to the system.

export function convertToFragments(file, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./convert-worker.js', import.meta.url), { type: 'module' });
    const done = (fn, v) => { w.terminate(); fn(v); };
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.pct, data.stage);
      else if (data.type === 'done') done(resolve, { frag: data.frag, ms: data.ms });
      else if (data.type === 'error') done(reject, new Error(data.message));
    };
    w.onerror = (e) => done(reject, new Error(e.message || 'Fragments converter crashed (out of memory?)'));
    w.postMessage({ file });
  });
}
