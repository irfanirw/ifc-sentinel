// IFC Sentinel — parse worker.
// Owns web-ifc. Parses IFC bytes off the main thread, streams geometry back in
// transferable batches, and builds the property/spatial index the checks run on.
// Importmaps don't apply inside workers, so web-ifc is imported by path.

import * as W from '../../vendor/web-ifc/web-ifc-api.js';

const api = new W.IfcAPI();
let ready = null;
const models = new Map(); // key -> { modelID, bytes, lengthScale }

function init() {
  if (!ready) {
    api.SetWasmPath(new URL('../../vendor/web-ifc/', import.meta.url).href, true);
    ready = api.Init(undefined, true);
  }
  return ready;
}

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

self.onmessage = async (e) => {
  const { id, cmd, args } = e.data;
  try {
    await init();
    const progress = (p) => post({ id, progress: p });
    let result, transfer;
    if (cmd === 'open') ({ result, transfer } = await open(args, progress, id));
    else if (cmd === 'line') result = line(args);
    else if (cmd === 'export') ({ result, transfer } = exportWithEdits(args));
    else if (cmd === 'close') result = close(args);
    else if (cmd === 'version') result = { version: api.GetVersion ? api.GetVersion() : 'unknown' };
    else throw new Error(`unknown command ${cmd}`);
    post({ id, ok: true, result }, transfer);
  } catch (err) {
    post({ id, ok: false, error: String(err && err.message || err), stack: err && err.stack });
  }
};

// ---------- value helpers ----------

function val(x) {
  if (x == null) return null;
  if (Array.isArray(x)) return x.map(val);
  if (typeof x !== 'object') return x;
  if ('_representationValue' in x) return x._representationValue;
  if ('value' in x) {
    const v = x.value;
    if (x.type === 3 && typeof v === 'string') {
      if (v === 'T' || v === 'TRUE') return true;
      if (v === 'F' || v === 'FALSE') return false;
      if (v === 'U' || v === 'UNKNOWN') return null;
    }
    return v;
  }
  return null;
}
const ref = (x) => (x && typeof x === 'object' && x.type === 5 ? x.value : null);
const refs = (x) => (Array.isArray(x) ? x.map(ref).filter((v) => v != null) : ref(x) != null ? [ref(x)] : []);

function safeLine(modelID, eid) {
  try { return api.GetLine(modelID, eid); } catch { return null; }
}

function ids(modelID, type) {
  const out = [];
  try {
    const v = api.GetLineIDsWithType(modelID, type);
    for (let i = 0; i < v.size(); i++) out.push(v.get(i));
  } catch { /* type absent in schema */ }
  return out;
}

// ---------- units ----------

const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };

function readUnits(modelID) {
  const units = { length: 1, area: 1, volume: 1, lengthName: 'm', angle: 'radian' };
  for (const ua of ids(modelID, W.IFCUNITASSIGNMENT)) {
    const u = safeLine(modelID, ua);
    for (const r of refs(u?.Units)) {
      const unit = safeLine(modelID, r);
      if (!unit) continue;
      const type = val(unit.UnitType);
      const pre = PREFIX[val(unit.Prefix)] ?? 1;
      if (unit.constructor?.name === 'IfcSIUnit' || unit.Prefix !== undefined) {
        if (type === 'LENGTHUNIT') { units.length = pre; units.lengthName = pre === 1e-3 ? 'mm' : pre === 1e-2 ? 'cm' : 'm'; }
        if (type === 'AREAUNIT') units.area = pre * pre;
        if (type === 'VOLUMEUNIT') units.volume = pre * pre * pre;
      } else if (unit.ConversionFactor) {
        // Imperial etc: IfcConversionBasedUnit → factor × SI unit
        const cf = safeLine(modelID, ref(unit.ConversionFactor));
        const factor = Number(val(cf?.ValueComponent)) || 1;
        const name = String(val(unit.Name) || '').toUpperCase();
        if (type === 'LENGTHUNIT') { units.length = factor; units.lengthName = name.toLowerCase(); }
        if (type === 'AREAUNIT') units.area = factor;
        if (type === 'VOLUMEUNIT') units.volume = factor;
        if (type === 'PLANEANGLEUNIT') units.angle = name.includes('DEG') ? 'degree' : 'radian';
      }
    }
  }
  return units;
}

// ---------- properties ----------

const MEASURE_KIND = {
  IFCLENGTHMEASURE: 'L', IFCPOSITIVELENGTHMEASURE: 'L', IFCNONNEGATIVELENGTHMEASURE: 'L',
  IFCAREAMEASURE: 'A', IFCVOLUMEMEASURE: 'V',
};

function scaleMeasure(v, typeName, units) {
  if (typeof v !== 'number') return v;
  const k = MEASURE_KIND[typeName];
  if (k === 'L') return v * units.length;
  if (k === 'A') return v * units.area;
  if (k === 'V') return v * units.volume;
  return v;
}

function readProperty(modelID, pid, units) {
  const p = safeLine(modelID, pid);
  if (!p) return null;
  const name = val(p.Name);
  const cls = p.constructor?.name || '';
  if (cls === 'IfcPropertySingleValue' || 'NominalValue' in p) {
    const nv = p.NominalValue;
    const t = nv?.name || '';
    return { name, value: scaleMeasure(val(nv), t, units), vt: t.replace(/^IFC/, '') || null, id: pid };
  }
  if ('EnumerationValues' in p) return { name, value: (val(p.EnumerationValues) || []).join(', ') || null, vt: 'ENUM', id: pid };
  if ('ListValues' in p) return { name, value: (val(p.ListValues) || []).join(', ') || null, vt: 'LIST', id: pid };
  if ('UpperBoundValue' in p) {
    const lo = val(p.LowerBoundValue), hi = val(p.UpperBoundValue);
    return { name, value: lo != null && hi != null ? `${lo} – ${hi}` : (lo ?? hi), vt: 'BOUNDED', id: pid };
  }
  if ('LengthValue' in p) return { name, value: Number(val(p.LengthValue)) * units.length, vt: 'Q_LENGTH', unit: 'm', id: pid };
  if ('AreaValue' in p) return { name, value: Number(val(p.AreaValue)) * units.area, vt: 'Q_AREA', unit: 'm²', id: pid };
  if ('VolumeValue' in p) return { name, value: Number(val(p.VolumeValue)) * units.volume, vt: 'Q_VOLUME', unit: 'm³', id: pid };
  if ('CountValue' in p) return { name, value: Number(val(p.CountValue)), vt: 'Q_COUNT', id: pid };
  if ('WeightValue' in p) return { name, value: Number(val(p.WeightValue)), vt: 'Q_WEIGHT', unit: 'kg', id: pid };
  if ('TimeValue' in p) return { name, value: Number(val(p.TimeValue)), vt: 'Q_TIME', id: pid };
  if ('HasProperties' in p) { // IfcComplexProperty → flatten
    const sub = refs(p.HasProperties).map((x) => readProperty(modelID, x, units)).filter(Boolean);
    return { name, value: sub.map((s) => `${s.name}=${s.value}`).join('; '), vt: 'COMPLEX', id: pid };
  }
  return { name, value: null, vt: cls, id: pid };
}

function readPset(modelID, psid, units, cache) {
  if (cache.has(psid)) return cache.get(psid);
  const ps = safeLine(modelID, psid);
  let out = null;
  if (ps) {
    const list = ps.HasProperties ?? ps.Quantities;
    if (list !== undefined) {
      const props = {};
      const pids = {};
      for (const pid of refs(list)) {
        const pr = readProperty(modelID, pid, units);
        if (pr && pr.name != null) { props[pr.name] = pr.value; pids[pr.name] = [pr.id, pr.vt]; }
      }
      out = { name: val(ps.Name) || `#${psid}`, q: ps.Quantities !== undefined, props, pids, id: psid };
    }
  }
  cache.set(psid, out);
  return out;
}

// ---------- open ----------

const SPATIAL = [W.IFCPROJECT, W.IFCSITE, W.IFCBUILDING, W.IFCBUILDINGSTOREY, W.IFCSPACE];
const SKIP_TYPES = new Set(['IfcOpeningElement', 'IfcVirtualElement']);

// geometry: false  → index only (properties, spatial tree, units, georef). Used by the
//   Fragments path, where geometry comes from the .frag instead. The model is closed
//   afterwards and its bytes are not retained; export re-reads the source File.
// file: File       → read through a callback (FileReaderSync) instead of a whole buffer.
async function open({ key, name, buffer, file, geometry = true }, progress, reqId) {
  const t0 = performance.now();
  progress({ stage: 'parse', pct: 2, msg: 'Reading STEP file…' });
  let bytes = null, size, modelID;
  const settings = { COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: 16 };
  if (file) {
    const reader = new FileReaderSync();
    size = file.size;
    modelID = api.OpenModelFromCallback((offset, len) => new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + len))), settings);
  } else {
    bytes = new Uint8Array(buffer);
    size = bytes.byteLength;
    modelID = api.OpenModel(bytes, settings);
  }
  if (modelID < 0) throw new Error('web-ifc could not open this file (is it a valid IFC STEP file?)');
  const schema = api.GetModelSchema(modelID);
  const units = readUnits(modelID);
  models.set(key, { modelID, bytes: geometry ? bytes : null, units, open: true });
  const tParse = performance.now();

  // ---- header / project ----
  let application = null, fileDate = null;
  try {
    const h = api.GetHeaderLine(modelID, W.FILE_NAME);
    fileDate = h?.arguments?.[1]?.value || null;
    application = h?.arguments?.[5]?.value || h?.arguments?.[4]?.value || null;
  } catch {}
  const projId = ids(modelID, W.IFCPROJECT)[0];
  const proj = projId ? safeLine(modelID, projId) : null;
  const appIds = ids(modelID, W.IFCAPPLICATION);
  if (appIds.length) {
    const a = safeLine(modelID, appIds[0]);
    application = [val(a?.ApplicationFullName), val(a?.Version)].filter(Boolean).join(' ') || application;
  }

  // ---- elements ----
  progress({ stage: 'index', pct: 6, msg: 'Indexing entities…' });
  const elements = []; // { id, guid, type, name, objectType, predefined, longName, tag }
  const byId = new Map();
  const types = api.GetAllTypesOfModel(modelID);
  const spatialSet = new Set(SPATIAL);
  for (const { typeID, typeName } of types) {
    const isEl = spatialSet.has(typeID) || (api.IsIfcElement(typeID) && !SKIP_TYPES.has(typeName));
    if (!isEl) continue;
    for (const eid of ids(modelID, typeID)) {
      const l = safeLine(modelID, eid);
      if (!l || !l.GlobalId) continue;
      const el = {
        id: eid, guid: val(l.GlobalId), type: typeName, name: val(l.Name) ?? null,
        objectType: val(l.ObjectType) ?? null, predefined: val(l.PredefinedType) ?? null,
        longName: val(l.LongName) ?? null, tag: val(l.Tag) ?? null, desc: val(l.Description) ?? null,
        parent: null, storey: null,
      };
      if (l.OverallWidth != null) el.overallWidth = Number(val(l.OverallWidth)) * units.length;
      if (l.OverallHeight != null) el.overallHeight = Number(val(l.OverallHeight)) * units.length;
      if (l.OperationType != null) el.operationType = val(l.OperationType);
      if (typeID === W.IFCBUILDINGSTOREY) el.elevation = (Number(val(l.Elevation)) || 0) * units.length;
      if (typeID === W.IFCSITE) {
        el.refLat = val(l.RefLatitude); el.refLon = val(l.RefLongitude);
        el.refElevation = l.RefElevation != null ? Number(val(l.RefElevation)) * units.length : null;
        el.landTitle = val(l.LandTitleNumber) ?? null;
      }
      elements.push(el);
      byId.set(eid, el);
    }
  }

  // ---- spatial tree ----
  const parentOf = new Map();
  for (const rid of ids(modelID, W.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
    const r = safeLine(modelID, rid);
    const s = ref(r?.RelatingStructure);
    for (const c of refs(r?.RelatedElements)) parentOf.set(c, s);
  }
  for (const rid of ids(modelID, W.IFCRELAGGREGATES)) {
    const r = safeLine(modelID, rid);
    const s = ref(r?.RelatingObject);
    for (const c of refs(r?.RelatedObjects)) if (!parentOf.has(c)) parentOf.set(c, s);
  }
  try { // IfcRelNests (IFC4)
    for (const rid of ids(modelID, W.IFCRELNESTS)) {
      const r = safeLine(modelID, rid);
      const s = ref(r?.RelatingObject);
      for (const c of refs(r?.RelatedObjects)) if (!parentOf.has(c)) parentOf.set(c, s);
    }
  } catch {}
  const storeyOf = (eid) => {
    let cur = eid, guard = 0;
    while (cur != null && guard++ < 64) {
      const el = byId.get(cur);
      if (el && el.type === 'IfcBuildingStorey') return cur;
      cur = parentOf.get(cur);
    }
    return null;
  };
  for (const el of elements) { el.parent = parentOf.get(el.id) ?? null; el.storey = storeyOf(el.id); }

  // ---- property sets ----
  progress({ stage: 'props', pct: 12, msg: 'Reading property sets…' });
  const psetCache = new Map();
  const props = new Map(); // eid -> { psetName: { props, pids, q, id, fromType } }
  const addPset = (eid, ps, fromType) => {
    if (!ps || !byId.has(eid)) return;
    let m = props.get(eid);
    if (!m) props.set(eid, (m = {}));
    const existing = m[ps.name];
    if (existing && !existing.fromType && fromType) {
      // instance values win; fill only gaps from the type
      for (const [k, v] of Object.entries(ps.props)) if (!(k in existing.props)) existing.props[k] = v;
      return;
    }
    m[ps.name] = { props: { ...ps.props }, pids: ps.pids, q: ps.q, id: ps.id, fromType: !!fromType };
  };
  // type-level first so instance psets override
  for (const rid of ids(modelID, W.IFCRELDEFINESBYTYPE)) {
    const r = safeLine(modelID, rid);
    const typeObj = safeLine(modelID, ref(r?.RelatingType));
    if (!typeObj) continue;
    const typeName = val(typeObj.Name);
    const typePsets = refs(typeObj.HasPropertySets).map((p) => readPset(modelID, p, units, psetCache)).filter(Boolean);
    for (const eid of refs(r?.RelatedObjects)) {
      const el = byId.get(eid);
      if (el) { el.typeName = typeName; el.typeId = ref(r.RelatingType); }
      for (const ps of typePsets) addPset(eid, ps, true);
    }
  }
  const rels = ids(modelID, W.IFCRELDEFINESBYPROPERTIES);
  for (let i = 0; i < rels.length; i++) {
    const r = safeLine(modelID, rels[i]);
    if (!r) continue;
    for (const psid of refs(r.RelatingPropertyDefinition)) {
      const ps = readPset(modelID, psid, units, psetCache);
      for (const eid of refs(r.RelatedObjects)) addPset(eid, ps, false);
    }
    if (i % 2000 === 0) progress({ stage: 'props', pct: 12 + Math.round(18 * i / rels.length), msg: `Property sets ${i}/${rels.length}` });
  }
  // materials (names only)
  const materialOf = new Map();
  try {
    for (const rid of ids(modelID, W.IFCRELASSOCIATESMATERIAL)) {
      const r = safeLine(modelID, rid);
      const m = safeLine(modelID, ref(r?.RelatingMaterial));
      let names = [];
      if (m) {
        if (m.Name !== undefined && val(m.Name)) names.push(val(m.Name));
        if (m.ForLayerSet) { const ls = safeLine(modelID, ref(m.ForLayerSet)); for (const lid of refs(ls?.MaterialLayers)) { const lay = safeLine(modelID, lid); const mm = safeLine(modelID, ref(lay?.Material)); if (mm) names.push(val(mm.Name)); } }
        if (m.MaterialLayers) for (const lid of refs(m.MaterialLayers)) { const lay = safeLine(modelID, lid); const mm = safeLine(modelID, ref(lay?.Material)); if (mm) names.push(val(mm.Name)); }
        if (m.Materials) for (const mid of refs(m.Materials)) { const mm = safeLine(modelID, mid); if (mm) names.push(val(mm.Name)); }
      }
      names = [...new Set(names.filter(Boolean))];
      for (const eid of refs(r?.RelatedObjects)) if (names.length) materialOf.set(eid, names);
    }
  } catch {}
  for (const el of elements) if (materialOf.has(el.id)) el.materials = materialOf.get(el.id);

  // ---- georeferencing ----
  const geo = { mapConversion: null, crs: null, trueNorth: null, site: null };
  try {
    for (const mid of ids(modelID, W.IFCMAPCONVERSION)) {
      const m = safeLine(modelID, mid);
      const crs = safeLine(modelID, ref(m?.TargetCRS));
      geo.mapConversion = {
        eastings: Number(val(m.Eastings)), northings: Number(val(m.Northings)), orthogonalHeight: Number(val(m.OrthogonalHeight)),
        xAxisAbscissa: val(m.XAxisAbscissa), xAxisOrdinate: val(m.XAxisOrdinate), scale: val(m.Scale),
      };
      if (crs) geo.crs = { name: val(crs.Name), description: val(crs.Description), geodeticDatum: val(crs.GeodeticDatum), verticalDatum: val(crs.VerticalDatum), mapProjection: val(crs.MapProjection), mapZone: val(crs.MapZone) };
      break;
    }
  } catch {}
  try {
    for (const cid of ids(modelID, W.IFCGEOMETRICREPRESENTATIONCONTEXT)) {
      const c = safeLine(modelID, cid);
      if (c?.TrueNorth) { const d = safeLine(modelID, ref(c.TrueNorth)); if (d) geo.trueNorth = val(d.DirectionRatios); break; }
    }
  } catch {}
  const siteEl = elements.find((e) => e.type === 'IfcSite');
  if (siteEl) geo.site = { refLat: siteEl.refLat, refLon: siteEl.refLon, refElevation: siteEl.refElevation, landTitle: siteEl.landTitle };

  // ---- geometry ----
  progress({ stage: 'geometry', pct: 32, msg: 'Tessellating geometry…' });
  let batch = [], batchTransfer = [], batchBytes = 0, meshCount = 0, triCount = 0;
  const bbox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const flush = () => {
    if (!batch.length) return;
    post({ id: reqId, geometry: batch }, batchTransfer);
    batch = []; batchTransfer = []; batchBytes = 0;
  };
  const v3 = new Float64Array(3);
  const onMesh = (mesh, index, total) => {
    const eid = mesh.expressID;
    const parts = new Map(); // colorKey -> { color, pos:[], nrm:[], idx:[] }
    const geoms = mesh.geometries;
    const emin = [Infinity, Infinity, Infinity], emax = [-Infinity, -Infinity, -Infinity];
    for (let g = 0; g < geoms.size(); g++) {
      const pg = geoms.get(g);
      const geom = api.GetGeometry(modelID, pg.geometryExpressID);
      const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
      const index = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
      geom.delete();
      if (!verts.length || !index.length) continue;
      const m = pg.flatTransformation;
      const c = pg.color;
      const ck = `${c.x.toFixed(3)},${c.y.toFixed(3)},${c.z.toFixed(3)},${c.w.toFixed(3)}`;
      let part = parts.get(ck);
      if (!part) parts.set(ck, (part = { color: [c.x, c.y, c.z, c.w], pos: [], nrm: [], idx: [], n: 0 }));
      const base = part.n;
      const nv = verts.length / 6;
      for (let i = 0; i < nv; i++) {
        const x = verts[i * 6], y = verts[i * 6 + 1], z = verts[i * 6 + 2];
        v3[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
        v3[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        v3[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        part.pos.push(v3[0], v3[1], v3[2]);
        for (let k = 0; k < 3; k++) { if (v3[k] < emin[k]) emin[k] = v3[k]; if (v3[k] > emax[k]) emax[k] = v3[k]; }
        const nx = verts[i * 6 + 3], ny = verts[i * 6 + 4], nz = verts[i * 6 + 5];
        part.nrm.push(m[0] * nx + m[4] * ny + m[8] * nz, m[1] * nx + m[5] * ny + m[9] * nz, m[2] * nx + m[6] * ny + m[10] * nz);
      }
      for (let i = 0; i < index.length; i++) part.idx.push(index[i] + base);
      part.n += nv;
      triCount += index.length / 3;
    }
    if (!parts.size) return;
    const out = { id: eid, min: emin, max: emax, parts: [] };
    for (const p of parts.values()) {
      const pos = new Float32Array(p.pos), nrm = new Float32Array(p.nrm);
      const idx = p.n < 65536 ? new Uint16Array(p.idx) : new Uint32Array(p.idx);
      out.parts.push({ color: p.color, pos, nrm, idx });
      batchTransfer.push(pos.buffer, nrm.buffer, idx.buffer);
      batchBytes += pos.byteLength + nrm.byteLength + idx.byteLength;
    }
    for (let k = 0; k < 3; k++) { bbox.min[k] = Math.min(bbox.min[k], emin[k]); bbox.max[k] = Math.max(bbox.max[k], emax[k]); }
    batch.push(out);
    meshCount++;
    if (batchBytes > 4e6 || batch.length >= 400) {
      flush();
      progress({ stage: 'geometry', pct: 32 + Math.round(63 * (index + 1) / Math.max(total, 1)), msg: `Geometry ${index + 1}/${total} elements · ${(triCount / 1000).toFixed(0)}k triangles` });
    }
  };
  if (geometry) {
    api.StreamAllMeshes(modelID, onMesh);
    // StreamAllMeshes skips IfcSpace by design; spaces are needed for areas, plan and checks.
    try { api.StreamAllMeshesWithTypes(modelID, [W.IFCSPACE], onMesh); } catch (err) { console.warn('space geometry', err); }
    flush();
  }

  const coordinationMatrix = geometry ? api.GetCoordinationMatrix(modelID) : null;
  const propsArr = [];
  for (const [eid, m] of props) propsArr.push([eid, m]);

  const lineCount = (() => { try { return api.GetAllLines(modelID).size(); } catch { return null; } })();
  if (!geometry) {
    // index-only: free web-ifc's model now; the File is re-read if an export needs it
    try { api.CloseModel(modelID); } catch {}
    models.set(key, { modelID: null, bytes: null, units, open: false });
  }
  const result = {
    key, name, size, schema, units, application, fileDate,
    project: proj ? { id: projId, guid: val(proj.GlobalId), name: val(proj.Name), longName: val(proj.LongName), phase: val(proj.Phase), desc: val(proj.Description) } : null,
    elements, props: propsArr, geo, coordinationMatrix,
    stats: {
      parseMs: Math.round(tParse - t0), totalMs: Math.round(performance.now() - t0),
      meshCount, triCount: Math.round(triCount), lineCount,
      psetCount: psetCache.size,
    },
    bbox,
  };
  progress({ stage: 'done', pct: 100, msg: 'Done' });
  return { result };
}

function line({ key, id }) {
  const m = models.get(key);
  if (!m || !m.open) return { _unavailable: 'Raw IFC attributes are not kept for Fragments models (the IFC parser is released after indexing).' };
  const l = safeLine(m.modelID, id);
  if (!l) return null;
  const out = { _class: l.constructor?.name };
  for (const [k, v] of Object.entries(l)) {
    if (k === 'expressID' || k === 'type') continue;
    if (v && typeof v === 'object' && v.type === 5) out[k] = `#${v.value}`;
    else if (Array.isArray(v)) out[k] = v.map((x) => (x && x.type === 5 ? `#${x.value}` : val(x)));
    else out[k] = val(v);
  }
  return out;
}

// ---------- edits → export (REQ-27/28) ----------
// edits: [{ elementId, pset, prop, value }]. Re-opens the pristine bytes so the
// live model is never mutated; discard is simply "don't export".

function typedValue(modelID, value, vt) {
  const t = String(vt || '').toUpperCase();
  if (typeof value === 'boolean' || t === 'BOOLEAN') return api.CreateIfcType(modelID, W.IFCBOOLEAN, value === true || value === 'true' || value === 'T');
  if (t === 'LOGICAL') return api.CreateIfcType(modelID, W.IFCLOGICAL, value === true || value === 'true' ? 'T' : 'F');
  const num = Number(value);
  const numeric = value !== '' && value != null && Number.isFinite(num);
  const map = { REAL: W.IFCREAL, INTEGER: W.IFCINTEGER, LENGTHMEASURE: W.IFCLENGTHMEASURE, POSITIVELENGTHMEASURE: W.IFCPOSITIVELENGTHMEASURE, AREAMEASURE: W.IFCAREAMEASURE, VOLUMEMEASURE: W.IFCVOLUMEMEASURE, COUNTMEASURE: W.IFCCOUNTMEASURE, POSITIVERATIOMEASURE: W.IFCPOSITIVERATIOMEASURE, RATIOMEASURE: W.IFCRATIOMEASURE, PLANEANGLEMEASURE: W.IFCPLANEANGLEMEASURE, THERMALTRANSMITTANCEMEASURE: W.IFCTHERMALTRANSMITTANCEMEASURE };
  if (numeric && map[t]) return api.CreateIfcType(modelID, map[t], t === 'INTEGER' || t === 'COUNTMEASURE' ? Math.round(num) : num);
  if (t === 'IDENTIFIER') return api.CreateIfcType(modelID, W.IFCIDENTIFIER, String(value));
  if (t === 'TEXT') return api.CreateIfcType(modelID, W.IFCTEXT, String(value));
  if (!t && numeric) return api.CreateIfcType(modelID, W.IFCREAL, num);
  return api.CreateIfcType(modelID, W.IFCLABEL, String(value));
}

function unscale(value, vt, units) {
  const k = MEASURE_KIND['IFC' + String(vt || '').toUpperCase()];
  const n = Number(value);
  if (!Number.isFinite(n) || !k) return value;
  return k === 'L' ? n / units.length : k === 'A' ? n / units.area : n / units.volume;
}

function exportWithEdits({ key, edits, filename, file, units: fallbackUnits }) {
  // models opened from a Fragments bundle were never parsed here; their units travel with the call
  const m = models.get(key) || (fallbackUnits ? { bytes: null, units: fallbackUnits } : null);
  if (!m) throw new Error('model not open');
  let src = m.bytes;
  if (!src) {
    if (!file) throw new Error('the source IFC is not available — open the .ifc (not only a Fragments bundle) to export');
    src = new Uint8Array(new FileReaderSync().readAsArrayBuffer(file));
  }
  const mid = api.OpenModel(src, { COORDINATE_TO_ORIGIN: false });
  const units = m.units;
  const ownerHist = ids(mid, W.IFCOWNERHISTORY)[0];
  const report = { applied: 0, created: 0, psetsCreated: 0, errors: [] };
  const psetsOf = new Map();
  for (const rid of ids(mid, W.IFCRELDEFINESBYPROPERTIES)) {
    const r = safeLine(mid, rid);
    for (const psid of refs(r?.RelatingPropertyDefinition)) for (const eid of refs(r.RelatedObjects)) {
      if (!psetsOf.has(eid)) psetsOf.set(eid, []);
      psetsOf.get(eid).push(psid);
    }
  }
  const ensureList = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  for (const e of edits) {
    try {
      let psid = (psetsOf.get(e.elementId) || []).find((p) => val(safeLine(mid, p)?.Name) === e.pset);
      if (psid) {
        const ps = safeLine(mid, psid);
        let done = false;
        for (const pid of refs(ps.HasProperties)) {
          const p = safeLine(mid, pid);
          if (val(p?.Name) === e.prop && 'NominalValue' in p) {
            const vt = p.NominalValue?.name?.replace(/^IFC/, '') || e.vt;
            p.NominalValue = typedValue(mid, unscale(e.value, vt, units), vt);
            api.WriteLine(mid, p);
            done = true; report.applied++;
            break;
          }
        }
        if (!done) {
          const nv = typedValue(mid, unscale(e.value, e.vt, units), e.vt);
          const prop = api.CreateIfcEntity(mid, W.IFCPROPERTYSINGLEVALUE, api.CreateIfcType(mid, W.IFCIDENTIFIER, e.prop), null, nv, null);
          api.WriteLine(mid, prop);
          ps.HasProperties = [...ensureList(ps.HasProperties), new W.Handle(prop.expressID)];
          api.WriteLine(mid, ps);
          report.created++;
        }
      } else {
        const nv = typedValue(mid, unscale(e.value, e.vt, units), e.vt);
        const prop = api.CreateIfcEntity(mid, W.IFCPROPERTYSINGLEVALUE, api.CreateIfcType(mid, W.IFCIDENTIFIER, e.prop), null, nv, null);
        api.WriteLine(mid, prop);
        const ps = api.CreateIfcEntity(mid, W.IFCPROPERTYSET, api.CreateIfcType(mid, W.IFCGLOBALLYUNIQUEID, newGuid()), ownerHist ? new W.Handle(ownerHist) : null, api.CreateIfcType(mid, W.IFCLABEL, e.pset), null, [new W.Handle(prop.expressID)]);
        api.WriteLine(mid, ps);
        const rel = api.CreateIfcEntity(mid, W.IFCRELDEFINESBYPROPERTIES, api.CreateIfcType(mid, W.IFCGLOBALLYUNIQUEID, newGuid()), ownerHist ? new W.Handle(ownerHist) : null, null, null, [new W.Handle(e.elementId)], new W.Handle(ps.expressID));
        api.WriteLine(mid, rel);
        if (!psetsOf.has(e.elementId)) psetsOf.set(e.elementId, []);
        psetsOf.get(e.elementId).push(ps.expressID);
        report.created++; report.psetsCreated++;
      }
    } catch (err) {
      report.errors.push(`${e.pset}.${e.prop} on #${e.elementId}: ${err.message}`);
    }
  }
  const out = api.SaveModel(mid);
  api.CloseModel(mid);
  const buf = out.slice().buffer;
  return { result: { bytes: buf, report, filename }, transfer: [buf] };
}

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function newGuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  // 22 base-64 digits cover 132 bits; the leading digit carries the top 2 bits (0–3).
  for (let i = 0; i < 22; i++) { s = B64[Number(n & 63n)] + s; n >>= 6n; }
  return s;
}

function close({ key }) {
  const m = models.get(key);
  if (m) { try { api.CloseModel(m.modelID); } catch {} models.delete(key); }
  return true;
}
