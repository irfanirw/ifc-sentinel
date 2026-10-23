// Main-thread model: the index built by the worker, plus lookups the checks,
// dashboard and inspector share.

export function buildModel(raw) {
  const m = {
    ...raw,
    byId: new Map(),
    byGuid: new Map(),
    byType: new Map(),
    props: new Map(raw.props),
    bounds: new Map(),   // id -> { min:[x,y,z], max:[x,y,z] }  (y up, metres)
    geomArea: new Map(), // id -> { floor, height } from tessellation (spaces)
    meshes: new Map(),   // id -> THREE.Object3D (viewer)
    strays: [],
  };
  for (const el of raw.elements) {
    m.byId.set(el.id, el);
    if (el.guid) m.byGuid.set(el.guid, el);
    if (!m.byType.has(el.type)) m.byType.set(el.type, []);
    m.byType.get(el.type).push(el);
  }
  m.storeys = (m.byType.get('IfcBuildingStorey') || []).slice().sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0));
  m.site = (m.byType.get('IfcSite') || [])[0] || null;
  return m;
}

// Called per geometry batch item: records bounds and, for spaces, the floor
// area measured from down-facing triangles (projected onto the ground plane).
export function ingestGeometry(m, item) {
  m.bounds.set(item.id, { min: item.min, max: item.max });
  const el = m.byId.get(item.id);
  if (el && el.type === 'IfcSpace') {
    let floor = 0;
    for (const p of item.parts) {
      const P = p.pos, I = p.idx;
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len > 0 && ny / len < -0.9) floor += Math.abs(ny) / 2;
      }
    }
    m.geomArea.set(item.id, { floor, height: item.max[1] - item.min[1] });
  }
}

// km-scale outliers: elements whose centre is far from the model's median centre (REQ-3)
export function findStrays(m, thresholdM = 1000) {
  const centres = [];
  for (const [id, b] of m.bounds) centres.push([id, (b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]);
  if (centres.length < 3) return [];
  const med = [1, 2, 3].map((k) => { const s = centres.map((c) => c[k]).sort((a, b) => a - b); return s[s.length >> 1]; });
  m.strays = centres.filter((c) => Math.hypot(c[1] - med[0], c[2] - med[1], c[3] - med[2]) > thresholdM).map((c) => c[0]);
  m.median = med;
  return m.strays;
}

// ---------- property access ----------

export const psetsOf = (m, id) => m.props.get(id) || {};

export function getProp(m, id, pset, prop) {
  const ps = psetsOf(m, id)[pset];
  if (!ps || !(prop in ps.props)) return undefined;
  return ps.props[prop];
}

// Look a property up across several candidate psets (first defined wins).
// Returns { value, pset } or null when absent everywhere.
export function findProp(m, id, psets, prop) {
  const all = psetsOf(m, id);
  const names = psets === '*' ? Object.keys(all) : psets;
  for (const ps of names) {
    const p = all[ps];
    if (p && prop in p.props) return { value: p.props[prop], pset: ps };
  }
  return null;
}

export function quantity(m, id, names) {
  const all = psetsOf(m, id);
  for (const [psName, ps] of Object.entries(all)) {
    if (!ps.q && !/quantit|qto_/i.test(psName)) continue;
    for (const n of names) if (n in ps.props && typeof ps.props[n] === 'number') return { value: ps.props[n], source: `${psName}.${n}` };
  }
  return null;
}

export const label = (el) => el?.longName || el?.name || el?.objectType || `#${el?.id}`;

export function storeyName(m, el) {
  const s = el?.storey != null ? m.byId.get(el.storey) : null;
  return s ? (s.name || s.longName || `#${s.id}`) : null;
}

export const isTrue = (v) => v === true || v === 'TRUE' || v === 'True' || v === 'true' || v === 'T' || v === '.T.' || v === 1;
export const isFalse = (v) => v === false || v === 'FALSE' || v === 'False' || v === 'false' || v === 'F' || v === '.F.' || v === 0;
export const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// Classic IFC types whose instances carry *StandardCase subclasses
export function typeFamily(type) {
  return type.replace(/StandardCase$|ElementedCase$/, '');
}

export function elementsOfType(m, type) {
  const fam = typeFamily(type);
  const out = [];
  for (const [t, list] of m.byType) if (typeFamily(t) === fam) out.push(...list);
  return out;
}

// Space classification helpers (IFC-SG uses IfcSpace with ObjectType / names)
export function spaceUse(m, el) {
  const p = findProp(m, el.id, ['SGPset_SpaceArea_GFA', 'SGPset_Space', 'SGPset_SpaceGFA'], 'AGF_DevelopmentUse')
    || findProp(m, el.id, ['Pset_SpaceOccupancyRequirements', 'SGPset_Space'], 'OccupancyType')
    || findProp(m, el.id, ['Pset_SpaceCommon'], 'Category');
  return p?.value ?? null;
}

export function textOf(el) {
  return [el.name, el.longName, el.objectType, el.desc, el.predefined].filter(Boolean).join(' ').toLowerCase();
}
