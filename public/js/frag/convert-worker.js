// IFC → .frag conversion (That Open Fragments), off the main thread.
// One job per worker: the page terminates it afterwards, which hands web-ifc's heap
// back to the system (web-ifc never shrinks its own).
//
//   in:  { file: File }
//   out: { type: 'progress', pct, stage } · { type: 'done', frag: Uint8Array, ms } · { type: 'error', message }
//
// Imports go to the worker-side vendor copy: importmaps do not reach workers.

import * as FRAGS from '../../vendor/fragments/worker-side/index.mjs';

self.onmessage = async ({ data: { file } }) => {
  try {
    const t0 = performance.now();
    const reader = new FileReaderSync();
    const importer = new FRAGS.IfcImporter();
    importer.wasm = { absolute: true, path: new URL('../../vendor/web-ifc/', import.meta.url).pathname };
    // both faces: section cuts and plan views look into elements, and some exporters
    // (certain Revit pipelines) write inconsistent winding
    importer.doubleSidedMaterials = true;
    let last = -1;
    const frag = await importer.process({
      readFromCallback: true,
      readCallback: (offset, size) => new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + (size || 1 << 20)))),
      progressCallback: (p, d) => {
        const pct = Math.round(p * 100);
        if (pct !== last) { last = pct; self.postMessage({ type: 'progress', pct, stage: d?.process || 'converting' }); }
      },
    });
    self.postMessage({ type: 'done', frag, ms: Math.round(performance.now() - t0) }, [frag.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
