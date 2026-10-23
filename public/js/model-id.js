import { sha256Hex } from './util/compat.js';

// Content-based model identity (REQ-33): recognise a renamed / re-exported model.
// sketch   = the 256 smallest 32-bit hashes of element GlobalIds (bottom-k MinHash)
// spatial  = GlobalIds of project / site / building / storeys
// project  = IfcProject GlobalId

const K = 256;

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function identityOf(model) {
  const hashes = new Set();
  for (const el of model.elements) if (el.guid) hashes.add(fnv1a(el.guid));
  const sketch = [...hashes].sort((a, b) => a - b).slice(0, K);
  const spatial = model.elements.filter((e) => /IfcProject|IfcSite|IfcBuilding$|IfcBuildingStorey/.test(e.type)).map((e) => e.guid).sort();
  return {
    sketch: sketch.map((h) => h.toString(16).padStart(8, '0')).join(''),
    spatial,
    projectGuid: model.project?.guid || null,
    elementCount: model.elements.length,
  };
}

const unpack = (s) => (s || '').match(/.{8}/g)?.map((x) => parseInt(x, 16)) || [];

// Bottom-k estimate of Jaccard similarity between two element-GUID sets.
export function similarity(a, b) {
  const A = unpack(a.sketch), B = unpack(b.sketch);
  if (!A.length || !B.length) return 0;
  const setA = new Set(A), setB = new Set(B);
  const union = [...new Set([...A, ...B])].sort((x, y) => x - y).slice(0, K);
  let both = 0;
  for (const h of union) if (setA.has(h) && setB.has(h)) both++;
  return both / union.length;
}

// Compare a saved file record with a loaded model's identity.
export function matchIdentity(record, id) {
  const sim = similarity(record, id);
  const sameProject = !!record.projectGuid && record.projectGuid === id.projectGuid;
  const spatialShared = record.spatial?.length ? record.spatial.filter((g) => id.spatial.includes(g)).length / record.spatial.length : 0;
  const verdict = sim >= 0.98 ? 'identical' : sim >= 0.6 || (sameProject && spatialShared >= 0.5) ? 'revision' : sameProject ? 'same-project' : 'different';
  return { similarity: sim, sameProject, spatialShared, verdict };
}

export async function sketchDigest(sketch) {
  return 'sha256:' + await sha256Hex(sketch);
}
