// Generates public/samples/Marina_South_Tower_A.ifc — a synthetic IFC4 / IFC-SG
// demo model (millimetre units, SVY21 geo-referenced) with deliberate compliant and
// non-compliant elements so every IFC Sentinel feature has something to show.
//
//   node scripts/make-demo.js

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'samples', 'Marina_South_Tower_A.ifc');

// ---------- STEP writer ----------
const lines = [];
let nextId = 1;
const add = (s) => { const id = nextId++; lines.push(`#${id}=${s};`); return `#${id}`; };
const str = (s) => (s == null ? '$' : `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`);
const num = (n) => { const s = Number(n).toString(); return s.includes('.') || s.includes('e') ? s : `${s}.`; };
const mm = (m) => num(Math.round(m * 1000 * 100) / 100);
const list = (a) => `(${a.join(',')})`;

// deterministic GUIDs (mulberry32) so regenerated demos keep their identity
let seed = 20261024;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0); };
const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const issued = new Set();
const guid = () => {
  let s;
  do { s = B64[rnd() % 4]; for (let i = 0; i < 21; i++) s += B64[rnd() % 64]; } while (issued.has(s));
  issued.add(s);
  return str(s);
};

// ---------- context ----------
const origin3 = add('IFCCARTESIANPOINT((0.,0.,0.))');
const zDir = add('IFCDIRECTION((0.,0.,1.))');
const xDir = add('IFCDIRECTION((1.,0.,0.))');
const wcs = add(`IFCAXIS2PLACEMENT3D(${origin3},${zDir},${xDir})`);
const north = add('IFCDIRECTION((0.0871557427,0.9961946981))'); // ~5° east of project north
const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},${north})`);
const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
const units = add(`IFCUNITASSIGNMENT((${add("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)")},${add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)")},${add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)")},${add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)")}))`);
const project = add(`IFCPROJECT(${guid()},$,'Marina South Mixed Development',$,$,'Marina South Tower A','Construction Gateway',(${ctx}),${units})`);
const crs = add(`IFCPROJECTEDCRS('SVY21','EPSG:3414 Singapore SVY21','SVY21','SHD','Transverse Mercator',$,$)`);
add(`IFCMAPCONVERSION(${ctx},${crs},29415.82,30142.11,104.25,0.9961946981,0.0871557427,0.001)`);

// ---------- styles ----------
const styles = {};
function style(name, r, g, b, t = 0) {
  const col = add(`IFCCOLOURRGB($,${num(r)},${num(g)},${num(b)})`);
  const shading = add(`IFCSURFACESTYLESHADING(${col},${num(t)})`);
  styles[name] = add(`IFCSURFACESTYLE('${name}',.BOTH.,(${shading}))`);
}
style('concrete', 0.72, 0.72, 0.70); style('wall', 0.80, 0.77, 0.72); style('glass', 0.45, 0.68, 0.82, 0.55); style('door', 0.55, 0.38, 0.24);
style('column', 0.62, 0.62, 0.64); style('site', 0.22, 0.30, 0.22); style('tree', 0.30, 0.58, 0.30); style('verge', 0.38, 0.62, 0.32);
style('steel', 0.30, 0.32, 0.36); style('red', 0.80, 0.20, 0.18); style('space', 0.5, 0.8, 1.0, 0.7); style('ramp', 0.55, 0.55, 0.52); style('stair', 0.66, 0.64, 0.60);

// ---------- geometry ----------
const pt3 = (x, y, z) => add(`IFCCARTESIANPOINT((${mm(x)},${mm(y)},${mm(z)}))`);
const place = (rel, x, y, z, axis, ref) => add(`IFCLOCALPLACEMENT(${rel || '$'},${add(`IFCAXIS2PLACEMENT3D(${pt3(x, y, z)},${axis || '$'},${ref || '$'})`)})`);
function shape(items, kind = 'SweptSolid') {
  return add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','${kind}',(${items.join(',')}))`)}))`);
}
function boxSolid(dx, dy, dz, st) {
  const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${add(`IFCCARTESIANPOINT((${mm(dx / 2)},${mm(dy / 2)}))`)},$)`)},${mm(dx)},${mm(dy)})`);
  const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${wcs},${zDir},${mm(dz)})`);
  if (st) add(`IFCSTYLEDITEM(${solid},(${styles[st]}),$)`);
  return solid;
}
const box = (dx, dy, dz, st) => shape([boxSolid(dx, dy, dz, st)]);
function cylinder(r, h, st) {
  const prof = add(`IFCCIRCLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${add('IFCCARTESIANPOINT((0.,0.))')},$)`)},${mm(r)})`);
  const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${wcs},${zDir},${mm(h)})`);
  if (st) add(`IFCSTYLEDITEM(${solid},(${styles[st]}),$)`);
  return solid;
}
// a ramp as a sloped wedge running south (−Y) and down, extruded east (+X) by its width.
// Local axes: Z = +X (extrusion), X = −Y (run), so local Y = Z × X = −Z (profile y grows downward).
function rampShape(run, drop, thick, width, st) {
  const pts = [[0, 0], [run, drop], [run, drop + thick], [0, thick]].map(([x, y]) => add(`IFCCARTESIANPOINT((${mm(x)},${mm(y)}))`));
  const poly = add(`IFCPOLYLINE((${[...pts, pts[0]].join(',')}))`);
  const prof = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly})`);
  const pos = add(`IFCAXIS2PLACEMENT3D(${origin3},${xDir},${add('IFCDIRECTION((0.,-1.,0.))')})`);
  const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${pos},${zDir},${mm(width)})`);
  if (st) add(`IFCSTYLEDITEM(${solid},(${styles[st]}),$)`);
  return shape([solid]);
}

// ---------- properties ----------
const V = {
  label: (v) => `IFCLABEL(${str(v)})`, text: (v) => `IFCTEXT(${str(v)})`, id: (v) => `IFCIDENTIFIER(${str(v)})`,
  bool: (v) => `IFCBOOLEAN(${v ? '.T.' : '.F.'})`, real: (v) => `IFCREAL(${num(v)})`, int: (v) => `IFCINTEGER(${Math.round(v)})`,
  len: (m) => `IFCLENGTHMEASURE(${mm(m)})`, plen: (m) => `IFCPOSITIVELENGTHMEASURE(${mm(m)})`, area: (v) => `IFCAREAMEASURE(${num(v)})`,
  ratio: (v) => `IFCRATIOMEASURE(${num(v)})`, u: (v) => `IFCTHERMALTRANSMITTANCEMEASURE(${num(v)})`, count: (v) => `IFCCOUNTMEASURE(${Math.round(v)})`,
};
function pset(objs, name, props) {
  const ps = Object.entries(props).filter(([, v]) => v !== undefined).map(([k, v]) => add(`IFCPROPERTYSINGLEVALUE(${str(k)},$,${v},$)`));
  if (!ps.length) return;
  const set = add(`IFCPROPERTYSET(${guid()},$,${str(name)},$,(${ps.join(',')}))`);
  add(`IFCRELDEFINESBYPROPERTIES(${guid()},$,$,$,(${[].concat(objs).join(',')}),${set})`);
}
function qto(objs, name, q) {
  const qs = Object.entries(q).map(([k, [kind, v]]) => kind === 'A' ? add(`IFCQUANTITYAREA(${str(k)},$,$,${num(v)},$)`) : kind === 'L' ? add(`IFCQUANTITYLENGTH(${str(k)},$,$,${mm(v)},$)`) : add(`IFCQUANTITYVOLUME(${str(k)},$,$,${num(v)},$)`));
  const set = add(`IFCELEMENTQUANTITY(${guid()},$,${str(name)},$,$,(${qs.join(',')}))`);
  add(`IFCRELDEFINESBYPROPERTIES(${guid()},$,$,$,(${[].concat(objs).join(',')}),${set})`);
}
const materials = {};
const matUse = {};
function material(obj, name) {
  materials[name] ||= add(`IFCMATERIAL(${str(name)},$,$)`);
  (matUse[name] ||= []).push(obj);
}

// ---------- spatial structure ----------
const PLOT_W = 70, PLOT_D = 68.9;            // plot (m) → 4,823 m²
const BX0 = 8, BX1 = 48, BY1 = PLOT_D - 2.1;  // rear (north) setback 2.10 m — fails the 3.0 m minimum
const BY0 = BY1 - 42;                         // building 40 × 42 m
const sitePl = place(null, 0, 0, 0);          // children of the site are placed from here
const siteBodyPl = place(null, 0, 0, -0.2);   // the plot body itself sits just below ground
const site = add(`IFCSITE(${guid()},$,'Marina South Site',$,$,${siteBodyPl},${box(PLOT_W, PLOT_D, 0.2, 'site')},$,.ELEMENT.,(1,16,30,0),(103,51,45,0),${mm(104.25)},'MK24-01234X',$)`);
const bldPl = place(sitePl, 0, 0, 0);
const building = add(`IFCBUILDING(${guid()},$,'Tower A',$,$,${bldPl},$,'Marina South Tower A',.ELEMENT.,$,$,$)`);
add(`IFCRELAGGREGATES(${guid()},$,$,$,${project},(${site}))`);
add(`IFCRELAGGREGATES(${guid()},$,$,$,${site},(${building}))`);

const LEVELS = [
  { name: 'B1', long: 'Basement 01', z: -4.5, h: 4.5 },
  { name: 'L01', long: 'Level 01', z: 0, h: 5.4 },
  { name: 'L02', long: 'Level 02', z: 5.4, h: 4.2 },
  { name: 'L03', long: 'Level 03', z: 9.6, h: 4.2 },
  { name: 'L04', long: 'Level 04', z: 13.8, h: 4.2 },
  { name: 'L05', long: 'Level 05', z: 18.0, h: 4.2 },
  { name: 'L06', long: 'Level 06', z: 22.2, h: 4.2 },
  { name: 'L07', long: 'Level 07', z: 26.4, h: 4.2 },
  { name: 'L08', long: 'Level 08', z: 30.6, h: 4.2 },
  { name: 'RF', long: 'Roof', z: 34.8, h: 3.0 },
];
const contained = new Map();
const aggregated = new Map();
const inStorey = (st, el) => { if (!contained.has(st)) contained.set(st, []); contained.get(st).push(el); };
const spaceIn = (st, sp) => { if (!aggregated.has(st)) aggregated.set(st, []); aggregated.get(st).push(sp); };
const siteElems = [];

for (const L of LEVELS) {
  L.pl = place(bldPl, 0, 0, L.z);
  L.id = add(`IFCBUILDINGSTOREY(${guid()},$,${str(L.name)},$,$,${L.pl},$,${str(L.long)},.ELEMENT.,${mm(L.z)})`);
}
add(`IFCRELAGGREGATES(${guid()},$,$,$,${building},(${LEVELS.map((l) => l.id).join(',')}))`);

// ---------- element factories ----------
function element(type, L, name, x, y, z, shp, args = '$', extra = {}) {
  const pl = place(L ? L.pl : sitePl, x, y, z);
  const tag = extra.tag ? str(extra.tag) : '$';
  const id = add(`${type}(${guid()},$,${str(name)},$,${extra.objectType ? str(extra.objectType) : '$'},${pl},${shp},${tag}${args === null ? '' : `,${args}`})`);
  if (L) inStorey(L.id, id); else siteElems.push(id);
  return id;
}
function space(L, name, longName, x, y, w, d, h, { objectType, z = 0, st } = {}) {
  const pl = place(L.pl, x, y, z);
  const id = add(`IFCSPACE(${guid()},$,${str(name)},$,${objectType ? str(objectType) : '$'},${pl},${box(w, d, h, st || 'space')},${str(longName)},.ELEMENT.,${objectType ? '.USERDEFINED.' : '.SPACE.'},$)`);
  spaceIn(L.id, id);
  return id;
}

const walls = { ext: [], int: [] }, slabs = [], cols = [], doors = { exit: [], unit: [] }, wins = [];
const officeSpaces = [], gfaSpaces = [], corridors = [];

for (const [li, L] of LEVELS.entries()) {
  const isRoof = L.name === 'RF', isB1 = L.name === 'B1', isL1 = L.name === 'L01';
  const W = BX1 - BX0, D = BY1 - BY0;
  // floor slab
  const slab = element('IFCSLAB', L, `Floor Slab ${L.name}`, BX0, BY0, -0.25, box(W, D, 0.25, 'concrete'), '.FLOOR.', { objectType: 'RC Slab 250' });
  slabs.push(slab);
  pset(slab, 'Pset_SlabCommon', { LoadBearing: V.bool(true), IsExternal: V.bool(isRoof), FireRating: li % 4 === 3 ? undefined : V.label('REI 120'), AcousticRating: isB1 ? undefined : V.label('Ln,w 55') });
  pset(slab, 'SGPset_Slab', { ConcreteGrade: V.label('C40/50'), Drainage: isRoof ? V.bool(true) : undefined });
  qto(slab, 'Qto_SlabBaseQuantities', { Depth: ['L', 0.25], GrossArea: ['A', W * D] });
  material(slab, 'Concrete C40/50');
  if (isRoof) {
    // parapet railings (one segment too low → BCA fail)
    for (const [i, [x, y, w, d]] of [[BX0, BY0, W, 0.1], [BX0, BY1 - 0.1, W, 0.1], [BX0, BY0, 0.1, D], [BX1 - 0.1, BY0, 0.1, D]].entries()) {
      const rh = i === 2 ? 0.95 : 1.1;
      const r = element('IFCRAILING', L, `Roof Parapet Railing ${i + 1}`, x, y, 0, box(w, d, rh, 'steel'), '.GUARDRAIL.');
      pset(r, 'Pset_RailingCommon', { Height: V.plen(rh), IsExternal: V.bool(true) });
      pset(r, 'SGPset_Railing', { NonClimbable: V.bool(i !== 1) });
    }
    const roof = element('IFCROOF', L, 'Roof Slab Waterproofing', BX0, BY0, 0, box(W, D, 0.05, 'concrete'), '.FLAT_ROOF.');
    pset(roof, 'Pset_RoofCommon', { IsExternal: V.bool(true), FireRating: V.label('REI 60') });
    pset(roof, 'SGPset_Roof', { GutterFall: V.label('1:100') });
    const g = space(L, 'RF-01', 'Roof Garden (Sky Terrace)', BX0 + 2, BY0 + 2, 16, 18, 2.6);
    pset(g, 'SGPset_Space', { OccupancyType: V.label('SG_BCA_ROOF_GARDEN'), FireCompartment: V.label('FC-RF'), OccupantLoad: V.real(0.1), IrrigationProvision: V.bool(true) });
    qto(g, 'Qto_SpaceBaseQuantities', { NetFloorArea: ['A', 288], GrossFloorArea: ['A', 288], Height: ['L', 2.6] });
    for (const [ri, rx] of [BX0 + 3.5, BX1 - 4.5].entries()) {
      const rd = element('IFCDOOR', L, `Roof Access Door ${ri + 1}`, rx, BY0 + 17.85, 0, box(1.0, 0.3, 2.1, 'door'), `${mm(2.1)},${mm(1.0)},.DOOR.,.SINGLE_SWING_LEFT.,$`);
      pset(rd, 'Pset_DoorCommon', { FireRating: V.label('FD60'), FireExit: V.bool(true), SelfClosing: V.bool(true), SmokeStop: V.bool(true), IsExternal: V.bool(true) });
      pset(rd, 'SGPset_Door', { BarrierFreeAccessibility: V.bool(true), ClearWidth: V.plen(0.9) });
    }
    const pl = element('IFCGEOGRAPHICELEMENT', L, 'Roof Planter Box', BX0 + 20, BY0 + 4, 0, box(12, 3, 0.9, 'verge'), '.TERRAIN.');
    pset(pl, 'SGPset_GeographicElement', { Species: V.label('Ixora coccinea'), SoilDepth: V.plen(0.9) });
    continue;
  }
  // external walls
  const wh = L.h - 0.25;
  for (const [i, [x, y, w, d]] of [[BX0, BY0, W, 0.25], [BX0, BY1 - 0.25, W, 0.25], [BX0, BY0, 0.25, D], [BX1 - 0.25, BY0, 0.25, D]].entries()) {
    const wall = element('IFCWALL', L, `${isB1 ? 'Retaining' : 'External'} Wall ${L.name}-${i + 1}`, x, y, 0, box(w, d, wh, isB1 ? 'concrete' : 'wall'), '.STANDARD.', { objectType: isB1 ? 'RC Wall 250' : 'Precast Facade 250' });
    walls.ext.push(wall);
    pset(wall, 'Pset_WallCommon', { IsExternal: V.bool(true), LoadBearing: V.bool(isB1), FireRating: (li + i) % 5 === 0 ? undefined : V.label('REI 120'), ThermalTransmittance: isB1 || (i === 3 && li === 4) ? undefined : V.u(0.45), AcousticRating: V.label('Rw 45') });
    pset(wall, 'SGPset_Wall', { Compartmentation: V.bool(false), ConcreteGrade: isB1 ? V.label('C35/45') : undefined });
    qto(wall, 'Qto_WallBaseQuantities', { Width: ['L', 0.25], Height: ['L', wh], Length: ['L', Math.max(w, d)] });
    material(wall, isB1 ? 'Concrete C35/45' : 'Precast Concrete Panel');
  }
  // columns grid
  for (const cx of [BX0 + 4, BX0 + 14, BX0 + 26, BX0 + 36]) for (const cy of [BY0 + 4, BY0 + 21, BY0 + 38]) {
    const c = element('IFCCOLUMN', L, `Column ${L.name}-${cx - BX0}/${cy - BY0}`, cx - 0.4, cy - 0.4, 0, box(0.8, 0.8, wh, 'column'), '.COLUMN.', { objectType: 'RC Column 800x800' });
    cols.push(c);
    pset(c, 'Pset_ColumnCommon', { LoadBearing: V.bool(true), FireRating: V.label('REI 180') });
    pset(c, 'SGPset_Column', { ConcreteGrade: V.label('C50/60') });
    material(c, 'Concrete C50/60');
  }
  // cores: 2 exit stairs + lift
  for (const [si, sx] of [BX0 + 1, BX1 - 7].entries()) {
    const st = element('IFCSTAIR', L, `Exit Staircase ${si + 1} ${L.name}`, sx, BY0 + 18, 0, box(6, 3.2, L.h, 'stair'), '.HALF_TURN_STAIR.');
    pset(st, 'Pset_StairCommon', { RiserHeight: V.plen(si === 1 && L.name === 'L03' ? 0.18 : 0.15), TreadLength: V.plen(0.3), FireRating: V.label('REI 120'), NumberOfRiser: V.count(Math.round(L.h / 0.15)) });
    pset(st, 'SGPset_Stair', { ClearWidth: V.plen(1.2), Headroom: V.plen(2.2), Pressurised: V.bool(true) });
    const d = element('IFCDOOR', L, `Stair Door ${si + 1} ${L.name}`, sx + 2.5, BY0 + 17.85, 0, box(1.0, 0.3, 2.1, 'door'), `${mm(2.1)},${mm(1.0)},.DOOR.,.SINGLE_SWING_LEFT.,$`);
    doors.exit.push(d);
    pset(d, 'Pset_DoorCommon', { FireRating: V.label('FD60'), FireExit: V.bool(true), SelfClosing: V.bool(!(L.name === 'L04' && si === 0)), SmokeStop: V.bool(true), IsExternal: V.bool(false) });
    pset(d, 'SGPset_Door', { BarrierFreeAccessibility: V.bool(true), ClearWidth: V.plen(L.name === 'L06' && si === 1 ? 0.8 : 0.9) });
    const sp = space(L, `${L.name}-ST${si + 1}`, `Exit Staircase ${si + 1}`, sx, BY0 + 18, 6, 3.2, L.h - 0.3);
    pset(sp, 'SGPset_Space', { OccupancyType: V.label('SG_SCDF_PROTECTED_STAIRCASE'), FireCompartment: V.label(`FC-STAIR-${si + 1}`), OccupantLoad: V.real(0) });
  }
  const lift = element('IFCTRANSPORTELEMENT', L, `Lift 1 ${L.name}`, BX0 + 19, BY0 + 18, 0, box(2.5, 2.5, wh, 'steel'), '.ELEVATOR.');
  pset(lift, 'Pset_TransportElementCommon', { CapacityByWeight: V.real(1600) });
  pset(lift, 'SGPset_TransportElement', { FireFightingLift: V.bool(true), CapacityByWeight: V.real(1600) });

  // GFA area object for the storey
  const gfaUse = isB1 ? 'Car Park / M&E Exempt' : isL1 ? 'Commercial / Retail' : 'Commercial Office';
  const gfa = space(L, `${L.name}-GFA`, `${L.long} GFA Area`, BX0 + 0.25, BY0 + 0.25, W - 0.5, D - 0.5, 0.2, { objectType: 'AREA_GFA' });
  gfaSpaces.push(gfa);
  pset(gfa, 'SGPset_SpaceArea_GFA', { AGF_DevelopmentUse: V.label(gfaUse), AGF_UseQuantum: L.name === 'L07' ? undefined : V.label(isB1 ? 'Exempt' : 'Commercial'), AGF_Name: V.label(`${L.long} GFA`) });
  pset(gfa, 'SGPset_SpaceArea_Verification', { AVF_IncludeAsGFA: L.name === 'L08' ? undefined : V.bool(!isB1) });
  pset(gfa, 'SGPset_SpaceDimension', { Area: V.area((W - 0.5) * (D - 0.5)) });

  if (isB1) {
    const cp = space(L, 'B1-CP', 'Basement Car Park', BX0 + 0.5, BY0 + 0.5, W - 1, D - 1, 2.4);
    pset(cp, 'SGPset_Space', { OccupancyType: V.label('SG_LTA_CARPARK'), FireCompartment: V.label('FC-B1'), OccupantLoad: V.real(0.02) });
    const dw = space(L, 'B1-DW', 'Driveway Aisle B1', BX0 + 1, BY0 + 8, 34, 6.0, 2.4, { z: 0.01 });
    pset(dw, 'SGPset_Space', { ClearWidth: V.plen(6.0), TurningRadius: V.plen(8.8), OccupancyType: V.label('SG_LTA_DRIVEWAY'), FireCompartment: V.label('FC-B1') });
    for (let i = 0; i < 20; i++) {
      const acc = i === 0;
      const lx = BX0 + 1 + (i % 10) * (acc ? 3.6 : 2.5) + (acc ? 0 : 1.1), ly = i < 10 ? BY0 + 2.6 : BY0 + 14.4;
      const lot = space(L, `B1-LOT-${String(i + 1).padStart(2, '0')}`, acc ? 'Accessible Lot B1-01' : `Car Lot B1-${String(i + 1).padStart(2, '0')}`, lx, ly, acc ? 3.6 : 2.5, i === 7 ? 4.6 : 5.0, 2.4, { z: 0.02 });
      pset(lot, 'SGPset_Space', { LotNumber: V.label(`B1-${String(i + 1).padStart(2, '0')}`), LotType: V.label(acc ? 'Accessible' : 'Car'), OccupancyType: V.label('SG_LTA_CAR_PARKING_LOT'), FireCompartment: V.label('FC-B1') });
    }
    const pump = space(L, 'B1-PR', 'Pump Room', BX0 + 30, BY0 + 30, 8, 8, 4.0, { z: 0.01 });
    pset(pump, 'SGPset_Space', { OccupancyType: V.label('SG_MEP_PUMP_ROOM'), FireCompartment: V.label('FC-B1-MEP') });
    for (let i = 0; i < 4; i++) {
      const sp = element('IFCFIRESUPPRESSIONTERMINAL', L, `Sprinkler B1-${i + 1}`, BX0 + 6 + i * 9, BY0 + 25, wh - 0.2, shape([cylinder(0.05, 0.1, 'red')]), '.SPRINKLER.');
      pset(sp, 'Pset_FireSuppressionTerminalTypeCommon', { Reference: V.label('K80 pendant') });
    }
    const trap = element('IFCWASTETERMINAL', L, 'Floor Trap B1-1', BX0 + 32, BY0 + 6, 0, shape([cylinder(0.15, 0.1, 'steel')]), '.FLOORTRAP.');
    pset(trap, 'SGPset_DrainageSystem', { HydraulicCoefficient: V.real(0.9) });
    const trap2 = element('IFCWASTETERMINAL', L, 'Gully Trap B1-2', BX0 + 12, BY0 + 6, 0, shape([cylinder(0.15, 0.1, 'steel')]), '.GULLYTRAP.');
    pset(trap2, 'SGPset_DrainageSystem', { Material: V.label('uPVC') });
    continue;
  }

  // corridor along the core band
  const cw = L.name === 'L03' ? 1.15 : 1.8;
  const cor = space(L, `${L.name}-COR`, `Corridor ${L.name}`, BX0 + 7.5, BY0 + 21.5, 25.5, cw, L.h - 0.6, { z: 0.01 });
  corridors.push(cor);
  pset(cor, 'SGPset_Space', { OccupancyType: V.label('SG_SCDF_CORRIDOR'), FireCompartment: V.label(`FC-${L.name}-ZONE-A`), OccupantLoad: V.real(0), ClearWidth: V.plen(cw) });

  if (isL1) {
    const lobby = space(L, 'L01-LB', 'Main Lobby', BX0 + 14, BY0 + 1, 12, 16, 4.8, { z: 0.01 });
    pset(lobby, 'SGPset_Space', { OccupancyType: V.label('SG_BCA_LOBBY'), FireCompartment: V.label('FC-L01-ZONE-A'), OccupantLoad: V.real(0.3) });
    const shops = [['Retail Unit 01-01', BX0 + 1, BY0 + 1, 12, 16], ['F&B Unit 01-02 (Kitchen)', BX0 + 27, BY0 + 1, 12, 16]];
    for (const [nm, x, y, w, d] of shops) {
      const s = space(L, nm.slice(-5, -1), nm, x, y, w, d, 4.8, { z: 0.01 });
      officeSpaces.push(s);
      pset(s, 'SGPset_Space', { OccupancyType: V.label(nm.includes('F&B') ? 'SG_BCA_FNB' : 'SG_BCA_RETAIL'), FireCompartment: V.label('FC-L01-ZONE-B'), OccupantLoad: V.real(0.33), UnitNumber: V.label(`#${nm.match(/\d\d-\d\d/)[0]}`), ExhaustProvision: nm.includes('F&B') ? V.bool(true) : undefined });
    }
    const refuse = space(L, 'L01-RC', 'Refuse Chamber', BX0 + 30, BY0 + 30, 6, 5, 4.0, { z: 0.01 });
    pset(refuse, 'SGPset_Space', { OccupancyType: V.label('SG_NEA_REFUSE_CHAMBER'), FireCompartment: V.label('FC-L01-SVC'), BinCapacity: V.real(1320), VehicleAccessible: V.bool(true), WashingPoint: V.bool(true) });
    const lb = space(L, 'L01-LD', 'Loading / Unloading Bay', BX0 + 30, BY0 + 36, 9, 5.5, 4.5, { z: 0.01 });
    pset(lb, 'SGPset_Space', { OccupancyType: V.label('SG_LTA_LOADING_BAY'), FireCompartment: V.label('FC-L01-SVC') });
    const at = space(L, 'L01-AT', 'Accessible Toilet', BX0 + 8, BY0 + 30, 2.4, 2.4, 3.0, { z: 0.01 });
    pset(at, 'SGPset_Space', { OccupancyType: V.label('SG_BCA_ACCESSIBLE_TOILET'), FireCompartment: V.label('FC-L01-ZONE-A'), BarrierFreeAccessibility: V.bool(true), MechanicalVentilation: V.bool(true) });
    const ent = element('IFCDOOR', L, 'Main Entrance Door', BX0 + 18.5, BY0 - 0.05, 0, box(3.0, 0.35, 2.7, 'glass'), `${mm(2.7)},${mm(3.0)},.DOOR.,.DOUBLE_DOOR_SINGLE_SWING.,$`);
    pset(ent, 'Pset_DoorCommon', { FireRating: V.label('-'), FireExit: V.bool(true), IsExternal: V.bool(true) });
    pset(ent, 'SGPset_Door', { BarrierFreeAccessibility: V.bool(true), ClearWidth: V.plen(2.8) });
    // sprinklers, alarms on L1
    const al = element('IFCALARM', L, 'Manual Call Point L01', BX0 + 7, BY0 + 21.4, 1.4, box(0.1, 0.05, 0.1, 'red'), '.MANUALPULLBOX.');
    const hr = element('IFCFIRESUPPRESSIONTERMINAL', L, 'Hose Reel L01', BX0 + 8, BY0 + 23.4, 0.8, box(0.6, 0.25, 0.8, 'red'), '.HOSEREEL.');
  } else {
    // office floors: 4 units + toilets
    const units = [[BX0 + 1, BY0 + 1, 18.5, 16.5], [BX0 + 20.5, BY0 + 1, 18.5, 16.5], [BX0 + 1, BY0 + 23.5, 12, 17.3], [BX0 + 26, BY0 + 23.5, 13, 17.3]];
    units.forEach(([x, y, w, d], ui) => {
      const no = `${L.name.slice(1)}-${String(ui + 1).padStart(2, '0')}`;
      const s = space(L, `#${no}`, `Office Unit ${no}`, x, y, w, d, L.h - 0.6, { z: 0.01 });
      officeSpaces.push(s);
      pset(s, 'SGPset_Space', { OccupancyType: V.label('SG_BCA_COMMERCIAL_OFFICE_B2'), FireCompartment: L.name === 'L05' && ui === 2 ? undefined : V.label(`FC-${L.name}-ZONE-${'AB'[ui % 2]}`), OccupantLoad: V.real(0.1), UnitNumber: V.label(`#${no}`) });
      const declared = L.name === 'L02' && ui === 1 ? w * d * 1.12 : w * d;
      qto(s, 'Qto_SpaceBaseQuantities', { NetFloorArea: ['A', declared], GrossFloorArea: ['A', declared], Height: ['L', L.h - 0.6], GrossPerimeter: ['L', 2 * (w + d)] });
      const dx = ui < 2 ? x + w / 2 - 0.5 : x + w / 2 - 0.5;
      const dy = ui < 2 ? BY0 + 17.4 : BY0 + 23.3;
      const narrow = L.name === 'L02' && ui === 3;
      const d2 = element('IFCDOOR', L, `Unit Door ${no}`, dx, dy, 0, box(narrow ? 0.8 : 1.0, 0.3, 2.1, 'door'), `${mm(2.1)},${mm(narrow ? 0.8 : 1.0)},.DOOR.,.SINGLE_SWING_RIGHT.,$`);
      doors.unit.push(d2);
      pset(d2, 'Pset_DoorCommon', { FireRating: V.label('FD30'), SelfClosing: V.bool(true), FireExit: V.bool(false), IsExternal: V.bool(false), SmokeStop: ui % 2 ? undefined : V.bool(false) });
      pset(d2, 'SGPset_Door', { BarrierFreeAccessibility: V.bool(true) });
    });
    for (const [ti, nm] of ['Toilet (M)', 'Toilet (F)'].entries()) {
      const t = space(L, `${L.name}-T${ti + 1}`, `${nm} ${L.name}`, BX0 + 14 + ti * 6, BY0 + 23.5, 5.5, 5, 3.0, { z: 0.01 });
      pset(t, 'SGPset_Space', { OccupancyType: V.label('SG_BCA_TOILET'), FireCompartment: V.label(`FC-${L.name}-ZONE-A`), MechanicalVentilation: L.name === 'L07' && ti === 1 ? undefined : V.bool(true) });
    }
    for (let i = 0; i < 3; i++) {
      const sp = element('IFCFIRESUPPRESSIONTERMINAL', L, `Sprinkler ${L.name}-${i + 1}`, BX0 + 8 + i * 12, BY0 + 10, wh - 0.2, shape([cylinder(0.05, 0.1, 'red')]), '.SPRINKLER.');
      pset(sp, 'SGPset_FireSuppressionTerminal', { KFactor: V.real(80), ActivationTemperature: V.real(68) });
    }
    const sd = element('IFCSENSOR', L, `Smoke Detector ${L.name}`, BX0 + 20, BY0 + 22, wh - 0.1, shape([cylinder(0.08, 0.05, 'steel')]), '.SMOKESENSOR.');
    pset(sd, 'SGPset_Sensor', { DetectionType: V.label('Photoelectric') });
    const ex = element('IFCLIGHTFIXTURE', L, `Exit Sign ${L.name}`, BX0 + 3.5, BY0 + 21.6, 2.3, box(0.4, 0.05, 0.15, 'red'), '.SECURITYLIGHTING.');
    pset(ex, 'SGPset_LightFixture', { EmergencyLighting: V.bool(true) });
  }
  // windows on south & north facades
  for (const facade of [BY0, BY1 - 0.25]) for (let i = 0; i < 6; i++) {
    const wx = BX0 + 2 + i * 6.3;
    const w = element('IFCWINDOW', L, `Window ${L.name}-${facade < BY1 - 1 ? 'S' : 'N'}${i + 1}`, wx, facade, 1.0, box(3.0, 0.25, 2.2, 'glass'), `${mm(2.2)},${mm(3.0)},.WINDOW.,.SINGLE_PANEL.,$`);
    wins.push(w);
    pset(w, 'Pset_WindowCommon', { IsExternal: V.bool(true), ThermalTransmittance: V.u(1.9), FireRating: V.label('-') });
    if (!(L.name === 'L05' && i > 3)) pset(w, 'SGPset_Window', { GlazingType: V.label('Low-E DGU'), ShadingCoefficient: V.real(0.35) });
  }
}

// site works: trees, verge, landscape deck, vehicle ramp
const verge = element('IFCGEOGRAPHICELEMENT', null, 'Roadside Green Verge', 0, 0.2, 0, box(PLOT_W, 2.4, 0.3, 'verge'), '.TERRAIN.', { objectType: 'Green Verge' });
pset(verge, 'SGPset_GeographicElement', { Species: V.label('Axonopus compressus (turf)'), SoilDepth: V.plen(0.6), LandscapeArea: V.area(PLOT_W * 2.4) });
const deck = element('IFCGEOGRAPHICELEMENT', null, 'Landscape Deck', 2, 4, 0, box(50, 18, 0.4, 'verge'), '.TERRAIN.', { objectType: 'Landscape Deck' });
pset(deck, 'SGPset_GeographicElement', { Species: V.label('Mixed shrubs'), SoilDepth: V.plen(1.2), LandscapeArea: V.area(900) });
for (let i = 0; i < 9; i++) {
  const tx = 5 + i * 7.5, ty = 3.2;
  const trunk = cylinder(0.25, 3.0, 'steel');
  const crownProf = add(`IFCCIRCLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${add('IFCCARTESIANPOINT((0.,0.))')},$)`)},${mm(2.2)})`);
  const crown = add(`IFCEXTRUDEDAREASOLID(${crownProf},${add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, 3.0)},$,$)`)},${zDir},${mm(3.5)})`);
  add(`IFCSTYLEDITEM(${crown},(${styles.tree}),$)`);
  const tree = element('IFCGEOGRAPHICELEMENT', null, `Tree T${String(i + 1).padStart(2, '0')}`, tx, ty, 0, shape([trunk, crown]), '.USERDEFINED.', { objectType: 'Tree' });
  pset(tree, 'SGPset_GeographicElement', { Species: V.label(i % 2 ? 'Samanea saman (Rain Tree)' : 'Pterocarpus indicus (Angsana)'), Girth: i === 4 ? undefined : V.plen(1.1 + (i % 3) * 0.2), Conserved: V.bool(i < 2), SoilDepth: V.plen(1.5) });
}
const B1 = LEVELS[0];
const ramp = element('IFCRAMP', LEVELS[1], 'Vehicle Ramp to B1', BX1 + 2, BY0 + 34, 0, rampShape(30, 4.5, 0.25, 6.5, 'ramp'), '.STRAIGHT_RUN_RAMP.'); // L01 → B1
pset(ramp, 'Pset_RampCommon', { FireRating: V.label('REI 120') });
pset(ramp, 'SGPset_Ramp', { SurfaceFinish: V.label('Grooved concrete'), Gradient: V.ratio(0.15), CrestLevel: V.len(104.25) });

// site / building psets
pset(site, 'SGPset_Site', { LandUseZoning: V.label('Commercial'), GrossPlotRatio: V.real(4.2), LotNumber: V.label('MK24-01234X'), FireEngineAccessway: V.bool(true), VehicularAccessPoint: V.label('Marina Way (left-in / left-out)'), GreenVergeWidth: V.plen(2.4), SiteArea: V.area(PLOT_W * PLOT_D), SightlineClear: V.bool(true), NoiseMitigation: undefined });
pset(building, 'SGPset_Building', { BuildingUse: V.label('Commercial Office'), PurposeGroup: V.label('V — Office'), PostalCode: V.label('018989') });

// MEP services — appended last so every earlier GUID is unchanged. Some clash on purpose
// (for Clash Diagnostics), some run clear of everything.
const DX = add('IFCDIRECTION((1.,0.,0.))'), DY = add('IFCDIRECTION((0.,1.,0.))');
function service(type, L, name, x, y, z, dir, length, profile, args, st) {
  const pl = place(L.pl, x, y, z, dir === 'x' ? DX : DY, dir === 'x' ? DY : DX);
  const prof = profile.r
    ? add(`IFCCIRCLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${add('IFCCARTESIANPOINT((0.,0.))')},$)`)},${mm(profile.r)})`)
    : add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${add('IFCCARTESIANPOINT((0.,0.))')},$)`)},${mm(profile.w)},${mm(profile.h)})`);
  const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${wcs},${zDir},${mm(length)})`);
  add(`IFCSTYLEDITEM(${solid},(${styles[st]}),$)`);
  const id = add(`${type}(${guid()},$,${str(name)},$,$,${pl},${shape([solid])},$,${args})`);
  inStorey(L.id, id);
  return id;
}
style('pipe', 0.20, 0.55, 0.85); style('duct', 0.75, 0.75, 0.80); style('tray', 0.85, 0.65, 0.20);
const lv = (n) => LEVELS.find((l) => l.name === n);
const pipeProps = (id, dn, sys) => pset(id, 'SGPset_PipeSegment', { NominalDiameter: V.plen(dn), SystemType: V.label(sys) });
// clashes
pipeProps(service('IFCPIPESEGMENT', lv('L03'), 'CHW Pipe L03-01 (through columns)', BX0 + 8, BY0 + 21, 3.2, 'x', 22, { r: 0.075 }, '.RIGIDSEGMENT.', 'pipe'), 0.15, 'Chilled water');
pset(service('IFCDUCTSEGMENT', lv('L04'), 'Supply Air Duct L04-01 (into column)', BX0 + 14.5, BY0 + 2, 3.3, 'y', 10, { w: 0.6, h: 0.4 }, '.RIGIDSEGMENT.', 'duct'), 'SGPset_DuctSegment', { Width: V.plen(0.6), Height: V.plen(0.4), SystemType: V.label('Supply air') });
pipeProps(service('IFCPIPESEGMENT', lv('L02'), 'Condensate Pipe L02-01 (through facade)', BX0 + 31.5, BY1 - 1.5, 2.8, 'y', 2.1, { r: 0.05 }, '.RIGIDSEGMENT.', 'pipe'), 0.1, 'Condensate');
pipeProps(service('IFCPIPESEGMENT', lv('L05'), 'Sprinkler Main L05-01', BX0 + 16, BY0 + 10, 3.0, 'x', 8, { r: 0.05 }, '.RIGIDSEGMENT.', 'pipe'), 0.1, 'Fire protection');
pipeProps(service('IFCPIPESEGMENT', lv('L05'), 'Domestic Water L05-02 (crosses sprinkler main)', BX0 + 20, BY0 + 6, 3.0, 'y', 8, { r: 0.05 }, '.RIGIDSEGMENT.', 'pipe'), 0.1, 'Domestic water');
// clear of everything
pipeProps(service('IFCPIPESEGMENT', lv('L05'), 'Domestic Water L05-03 (300 mm above main)', BX0 + 22, BY0 + 6, 3.4, 'y', 8, { r: 0.05 }, '.RIGIDSEGMENT.', 'pipe'), 0.1, 'Domestic water');
pset(service('IFCCABLECARRIERSEGMENT', lv('L06'), 'Cable Tray L06-01', BX0 + 8, BY0 + 30, 3.6, 'x', 4, { w: 0.3, h: 0.1 }, '.CABLETRAYSEGMENT.', 'tray'), 'SGPset_CableCarrierSegment', { Width: V.plen(0.3) });

// containment + aggregation
add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},$,$,$,(${siteElems.join(',')}),${site})`);
for (const [st, els] of contained) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},$,$,$,(${els.join(',')}),${st})`);
for (const [st, sps] of aggregated) add(`IFCRELAGGREGATES(${guid()},$,$,$,${st},(${sps.join(',')}))`);
for (const [name, objs] of Object.entries(matUse)) add(`IFCRELASSOCIATESMATERIAL(${guid()},$,$,$,(${objs.join(',')}),${materials[name]})`);

const header = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]','IFC-SG demo — synthetic, generated by IFC Sentinel'),'2;1');
FILE_NAME('Marina_South_Tower_A.ifc','2026-10-24T00:00:00',('IFC Sentinel'),('Demo'),'IFC Sentinel make-demo.js','IFC Sentinel 1.0.0','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, header + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n');
console.log(`wrote ${OUT} — ${lines.length} entities, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
