// Clash detection core — pure functions, shared by the browser worker and Node tests.
//
//   broad phase  candidates(): sort-and-sweep over element bounding boxes; a pair is a
//                candidate only if its boxes overlap by more than the tolerance on every axis
//   narrow phase narrowPair(): triangle–triangle intersection (Möller 1997) restricted to the
//                triangles inside the overlap box; falls back to point-in-mesh for one element
//                wholly inside another
//
// Coordinates are scene metres (y up). Triangles are "soups": 9 floats per triangle.

// ---------------------------------------------------------------- rule sets

const MEP = /^Ifc(Pipe|Duct|Cable|Flow|Distribution|Fan|Pump|Valve|AirTerminal|Damper|Boiler|Chiller|Coil|Compressor|Tank|UnitaryEquipment|LightFixture|SanitaryTerminal|FireSuppressionTerminal|Sensor|Alarm|Outlet|Junction|ElectricAppliance|SwitchingDevice|Interceptor|WasteTerminal|StackTerminal|SpaceHeater|Filter|Humidifier|Evaporator|Condenser|CoolingTower|Transformer|Motor|Actuator|Controller|ProtectiveDevice|ElectricDistributionBoard|Lamp|CommunicationsAppliance|AudioVisualAppliance|Medical|Burner|Engine|HeatExchanger|Tube)/;
const STRUCTURE = /^Ifc(Beam|Column|Slab|Wall|Footing|Pile|Member|Plate|Roof|Stair|Ramp|Chimney|ReinforcingElement|Tendon)/;
const ARCH = /^Ifc(Door|Window|Stair|Ramp|Railing|Covering|CurtainWall|Furnishing|Furniture|BuildingElementProxy|SystemFurniture|TransportElement)/;
const FURN = /^Ifc(Furnishing|Furniture|SystemFurniture)/;
const WALLS = /^Ifc(Wall|CurtainWall|Column)/;
const ANY = /^Ifc/;

export const RULES = [
  { id: 'mep-structure', label: 'MEP vs Structure', a: MEP, b: STRUCTURE, note: 'Services through beams, columns, slabs and walls.' },
  { id: 'mep-mep', label: 'MEP vs MEP', a: MEP, b: MEP, note: 'Services crossing other services.' },
  { id: 'structure-arch', label: 'Structure vs Architecture', a: /^Ifc(Beam|Column|Member|Footing)/, b: ARCH, note: 'Structural members through doors, windows, stairs, finishes.' },
  { id: 'furniture-walls', label: 'Furniture vs Walls & Columns', a: FURN, b: WALLS, note: 'Furniture placed into walls or columns.' },
  { id: 'all', label: 'All elements vs all', a: ANY, b: ANY, note: 'Every physical element pair (slow on large models).' },
];

// Never clash: not physical, or not meaningfully solid.
export const NEVER = /^Ifc(Space|OpeningElement|Site|Building|BuildingStorey|Project|Annotation|Grid|VirtualElement|GeographicElement|Zone|SpatialZone|Facility|Bridge|Road|Railway|Alignment)/;

// Hosted-by relationships that are geometric overlaps by design.
const HOSTED = [
  [/^Ifc(Door|Window)/, /^Ifc(Wall|CurtainWall|Slab|Roof|Covering|Plate|Member)/],
  [/^IfcCovering/, /^Ifc(Slab|Wall|Roof|Column|Beam|Stair|Ramp)/],
];

export function excludedPair(a, b) {
  for (const [x, y] of HOSTED) if ((x.test(a.type) && y.test(b.type)) || (x.test(b.type) && y.test(a.type))) return true;
  if (a.model === b.model) {
    // parts of one assembly (stair flights in a stair, plates in a curtain wall)
    if (a.parent != null && (a.parent === b.id)) return true;
    if (b.parent != null && (b.parent === a.id)) return true;
    if (a.parent != null && a.parent === b.parent && !a.parentSpatial) return true;
  }
  return false;
}

export function ruleById(id) {
  return RULES.find((r) => r.id === id);
}

export function customRule(aList, bList) {
  const re = (list) => {
    const names = String(list).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/[^A-Za-z0-9]/g, ''));
    return names.length ? new RegExp(`^(${names.join('|')})(StandardCase|ElementedCase)?$`) : /^$/;
  };
  return { id: 'custom', label: 'Custom', a: re(aList), b: re(bList) };
}

// ---------------------------------------------------------------- broad phase

// items: [{ k, type, model, id, parent, parentSpatial, min:[x,y,z], max:[x,y,z] }]
// isA / isB: item predicates (class rule + model scope). Returns [{ a, b, box }] with a ∈ A, b ∈ B.
export function candidates(items, isA, isB, tol = 0.01, { max = 50000 } = {}) {
  const pool = items.filter((it) => !NEVER.test(it.type) && (isA(it) || isB(it)));
  pool.sort((p, q) => p.min[0] - q.min[0]);
  const out = [];
  const active = [];
  const seen = new Set();
  for (const it of pool) {
    for (let i = active.length - 1; i >= 0; i--) if (active[i].max[0] < it.min[0] + tol) active.splice(i, 1);
    for (const o of active) {
      const oThenIt = isA(o) && isB(it);
      const itThenO = isA(it) && isB(o);
      if (!oThenIt && !itThenO) continue;
      const box = overlap(o, it);
      if (!box) continue;
      if (box.max[0] - box.min[0] <= tol || box.max[1] - box.min[1] <= tol || box.max[2] - box.min[2] <= tol) continue;
      const [a, b] = oThenIt ? [o, it] : [it, o];
      const key = a.k < b.k ? `${a.k}|${b.k}` : `${b.k}|${a.k}`;
      if (seen.has(key) || excludedPair(a, b)) continue;
      seen.add(key);
      out.push({ a, b, box });
      if (out.length >= max) return out;
    }
    active.push(it);
  }
  return out;
}

export function overlap(p, q) {
  const min = [0, 1, 2].map((i) => Math.max(p.min[i], q.min[i]));
  const max = [0, 1, 2].map((i) => Math.min(p.max[i], q.max[i]));
  return min.every((v, i) => v < max[i]) ? { min, max } : null;
}

// ---------------------------------------------------------------- narrow phase

function triInBox(T, o, min, max) {
  for (let ax = 0; ax < 3; ax++) {
    const a = T[o + ax], b = T[o + 3 + ax], c = T[o + 6 + ax];
    if (Math.max(a, b, c) < min[ax] || Math.min(a, b, c) > max[ax]) return false;
  }
  return true;
}

function trisInBox(T, min, max) {
  const out = [];
  for (let o = 0; o < T.length; o += 9) if (triInBox(T, o, min, max)) out.push(o);
  return out;
}

// Möller, "A Fast Triangle-Triangle Intersection Test" (1997), non-coplanar case.
// Coplanar (touching) triangles are reported as not intersecting: faces that merely touch
// are not clashes.
const EPS = 1e-9;
const sub = (o, A, i, j) => { o[0] = A[i] - A[j]; o[1] = A[i + 1] - A[j + 1]; o[2] = A[i + 2] - A[j + 2]; };
const cross = (o, a, b) => { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; };
const e1 = [0, 0, 0], e2 = [0, 0, 0], n1 = [0, 0, 0], n2 = [0, 0, 0], D = [0, 0, 0];

function interval(vp0, vp1, vp2, d0, d1, d2) {
  // returns [a, b] (sorted) projection interval on the intersection line, or null if degenerate
  const isect = (va, vb, da, db) => va + (vb - va) * da / (da - db);
  if (d0 * d1 > 0) return [isect(vp2, vp0, d2, d0), isect(vp2, vp1, d2, d1)];
  if (d0 * d2 > 0) return [isect(vp1, vp0, d1, d0), isect(vp1, vp2, d1, d2)];
  if (d1 * d2 > 0 || d0 !== 0) return [isect(vp0, vp1, d0, d1), isect(vp0, vp2, d0, d2)];
  if (d1 !== 0) return [isect(vp1, vp0, d1, d0), isect(vp1, vp2, d1, d2)];
  if (d2 !== 0) return [isect(vp2, vp0, d2, d0), isect(vp2, vp1, d2, d1)];
  return null; // coplanar
}

const crosses = (d0, d1, d2) => (d0 > 0 || d1 > 0 || d2 > 0) && (d0 < 0 || d1 < 0 || d2 < 0);

export function triTri(A, a, B, b) {
  // plane of triangle B
  sub(e1, B, b + 3, b); sub(e2, B, b + 6, b); cross(n2, e1, e2);
  const d2 = -(n2[0] * B[b] + n2[1] * B[b + 1] + n2[2] * B[b + 2]);
  let du0 = n2[0] * A[a] + n2[1] * A[a + 1] + n2[2] * A[a + 2] + d2;
  let du1 = n2[0] * A[a + 3] + n2[1] * A[a + 4] + n2[2] * A[a + 5] + d2;
  let du2 = n2[0] * A[a + 6] + n2[1] * A[a + 7] + n2[2] * A[a + 8] + d2;
  const s2 = Math.hypot(n2[0], n2[1], n2[2]) * 1e-7;
  if (Math.abs(du0) < s2) du0 = 0; if (Math.abs(du1) < s2) du1 = 0; if (Math.abs(du2) < s2) du2 = 0;
  // A must have vertices strictly on both sides of B's plane; merely touching it (an edge or a
  // vertex on the plane) is contact, not penetration
  if (!crosses(du0, du1, du2)) return false;
  // plane of triangle A
  sub(e1, A, a + 3, a); sub(e2, A, a + 6, a); cross(n1, e1, e2);
  const d1 = -(n1[0] * A[a] + n1[1] * A[a + 1] + n1[2] * A[a + 2]);
  let dv0 = n1[0] * B[b] + n1[1] * B[b + 1] + n1[2] * B[b + 2] + d1;
  let dv1 = n1[0] * B[b + 3] + n1[1] * B[b + 4] + n1[2] * B[b + 5] + d1;
  let dv2 = n1[0] * B[b + 6] + n1[1] * B[b + 7] + n1[2] * B[b + 8] + d1;
  const s1 = Math.hypot(n1[0], n1[1], n1[2]) * 1e-7;
  if (Math.abs(dv0) < s1) dv0 = 0; if (Math.abs(dv1) < s1) dv1 = 0; if (Math.abs(dv2) < s1) dv2 = 0;
  if (!crosses(dv0, dv1, dv2)) return false; // also rejects coplanar (all zero)
  // direction of the intersection line; project onto its largest axis
  cross(D, n1, n2);
  const ax = Math.abs(D[0]) >= Math.abs(D[1]) && Math.abs(D[0]) >= Math.abs(D[2]) ? 0 : Math.abs(D[1]) >= Math.abs(D[2]) ? 1 : 2;
  const I1 = interval(A[a + ax], A[a + 3 + ax], A[a + 6 + ax], du0, du1, du2);
  const I2 = interval(B[b + ax], B[b + 3 + ax], B[b + 6 + ax], dv0, dv1, dv2);
  if (!I1 || !I2) return false;
  const [p0, p1] = I1[0] <= I1[1] ? I1 : [I1[1], I1[0]];
  const [q0, q1] = I2[0] <= I2[1] ? I2 : [I2[1], I2[0]];
  // strict overlap: intervals that only touch at an end point are a shared edge/vertex
  return p1 - q0 > EPS && q1 - p0 > EPS;
}

// Ray parity along +x (slightly skewed to avoid edges) — is point P inside closed mesh T?
function inside(T, px, py, pz) {
  const dx = 1, dy = 0.000731, dz = 0.000419;
  let hits = 0;
  for (let o = 0; o < T.length; o += 9) {
    const ax = T[o], ay = T[o + 1], az = T[o + 2];
    const e1x = T[o + 3] - ax, e1y = T[o + 4] - ay, e1z = T[o + 5] - az;
    const e2x = T[o + 6] - ax, e2y = T[o + 7] - ay, e2z = T[o + 8] - az;
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det;
    const sx = px - ax, sy = py - ay, sz = pz - az;
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = f * (dx * qx + dy * qy + dz * qz);
    if (v < 0 || u + v > 1) continue;
    if (f * (e2x * qx + e2y * qy + e2z * qz) > 1e-9) hits++;
  }
  return hits % 2 === 1;
}

const contains = (outer, inner) => [0, 1, 2].every((i) => inner.min[i] >= outer.min[i] && inner.max[i] <= outer.max[i]);

// One candidate pair → clash or null. A/B are triangle soups (Float32Array), boxes as above.
export function narrowPair(A, B, cand, { maxTests = 4e6 } = {}) {
  const { box } = cand;
  const pad = 1e-4;
  const min = box.min.map((v) => v - pad), max = box.max.map((v) => v + pad);
  const ta = trisInBox(A, min, max), tb = trisInBox(B, min, max);
  const depth = Math.min(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  const point = [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2);
  let tests = 0;
  for (const i of ta) {
    for (const j of tb) {
      if (++tests > maxTests) return { kind: 'bounds', depth, point }; // too dense to settle — report by bounds
      if (triTri(A, i, B, j)) return { kind: 'intersect', depth, point };
    }
  }
  // no surfaces cross: one element may sit wholly inside the other
  if (contains(cand.b, cand.a) && A.length >= 9 && inside(B, ...centroid(A))) return { kind: 'contained', depth, point };
  if (contains(cand.a, cand.b) && B.length >= 9 && inside(A, ...centroid(B))) return { kind: 'contained', depth, point };
  return null;
}

function centroid(T) {
  // a point just inside the first triangle (avoids hitting shared edges exactly)
  return [0, 1, 2].map((i) => (T[i] * 0.4 + T[3 + i] * 0.3 + T[6 + i] * 0.3));
}

export const clashKey = (ga, gb) => (ga < gb ? `${ga}|${gb}` : `${gb}|${ga}`);
