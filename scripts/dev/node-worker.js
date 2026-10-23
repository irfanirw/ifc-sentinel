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
    .replace("api.SetWasmPath('/vendor/web-ifc/', true);", '')
    .replace('ready = api.Init(undefined, true);', 'ready = api.Init();');
  fs.writeFileSync(NODE_WORKER, src);
  return NODE_WORKER;
}

// Parse an IFC file with the worker code and return { model, messages }.
export async function parseIfc(file) {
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
  for (const g of msgs.filter((x) => x.geometry)) for (const it of g.geometry) ingestGeometry(model, it);
  findStrays(model);
  return model;
}
