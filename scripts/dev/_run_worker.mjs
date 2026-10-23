import fs from 'node:fs';
const msgs = [];
globalThis.self = { postMessage: (m) => msgs.push(m) };
await import('./_worker_node.mjs');
const file = process.argv[2];
const buf = fs.readFileSync(file);
await self.onmessage({ data: { id: 1, cmd: 'open', args: { key: 'k', name: file, buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) } } });
const done = msgs.find(m => m.ok !== undefined);
if (!done.ok) { console.error(done.error, done.stack); process.exit(1); }
const r = done.result;
const geo = msgs.filter(m => m.geometry).flatMap(m => m.geometry);
const types = {}; for (const e of r.elements) types[e.type] = (types[e.type]||0)+1;
console.log(r.schema, r.units, r.application, r.project, r.stats, 'geomEls', geo.length, 'bbox', r.bbox);
console.log(types);
console.log('storeys', r.elements.filter(e=>e.type==='IfcBuildingStorey').map(e=>[e.name,e.elevation]));
const sp = r.elements.find(e=>e.type==='IfcSpace'); console.log('space', sp, JSON.stringify(r.props.find(p=>p[0]===sp?.id)?.[1]).slice(0,600));
const nostorey = r.elements.filter(e=>!e.storey && !['IfcProject','IfcSite','IfcBuilding'].includes(e.type)).length; console.log('noStorey', nostorey, 'geo', r.geo);
