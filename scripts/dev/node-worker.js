// Builds a Node-runnable copy of the browser parse worker (scripts/dev/_worker_node.mjs)
// so tests and dev harnesses exercise exactly the same parsing code as the app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const NODE_WORKER = path.join(HERE, '_worker_node.mjs');

export function buildNodeWorker() {
  const src = fs.readFileSync(path.join(HERE, '../../public/js/ifc/worker.js'), 'utf8')
    .replace("'../../vendor/web-ifc/web-ifc-api.js'", "'web-ifc'")
    .replace("api.SetWasmPath(new URL('../../vendor/web-ifc/', import.meta.url).href, true);", '')
    .replace('ready = api.Init(undefined, true);', 'ready = api.Init();');
  fs.writeFileSync(NODE_WORKER, src);
  return NODE_WORKER;
}

// Parse an IFC file with the worker code and return { model, messages }.
// { triangles: true } also returns model.tris: Map(id -> Float32Array triangle soup), as the
// viewer would hand to clash detection.
export async function parseIfc(file, { triangles = false } = {}) {
  buildNodeWorker();
  const msgs = [];
  globalThis.self = { postMessage: (m) => msgs.push(m) };
  await import(NODE_WORKER);
  const { buildModel, ingestGeometry, findStrays } = await import('../../public/js/ifc/model.js');
  const buf = fs.readFileSync(file);
  await self.onmessage({ data: { id: 1, cmd: 'open', args: { key: 'k1', name: path.basename(file), buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) } } });
  const done = msgs.find((m) => m.ok !== undefined);
  if (!done.ok) throw new Error(done.error);
  const model = buildModel(done.result);
  model.key = 'k1';
  if (triangles) model.tris = new Map();
  for (const g of msgs.filter((x) => x.geometry)) for (const it of g.geometry) {
    ingestGeometry(model, it);
    if (triangles) {
      const n = it.parts.reduce((a, p) => a + p.idx.length * 3, 0);
      const T = new Float32Array(n);
      let o = 0;
      for (const p of it.parts) for (let i = 0; i < p.idx.length; i++) { const v = p.idx[i] * 3; T[o++] = p.pos[v]; T[o++] = p.pos[v + 1]; T[o++] = p.pos[v + 2]; }
      model.tris.set(it.id, T);
    }
  }
  findStrays(model);
  return model;
}
