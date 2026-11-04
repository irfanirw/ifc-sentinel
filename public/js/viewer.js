// 3D viewport — three.js over the worker's pre-transformed tessellation.
// One Group per IFC element (key:id), one Mesh per colour part.
//
// Large models can instead be drawn by That Open Fragments (see addFragments): their
// geometry lives in Fragments' worker, and every element is styled through the same
// _desired() decision as the per-element groups, so colouring, ghosting, plan view,
// isolation and selection behave identically on both engines.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const GHOST = new THREE.MeshLambertMaterial({ color: 0x8b93a1, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide });
const SPACE = new THREE.MeshLambertMaterial({ color: 0x80cfff, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
const SELECT = new THREE.MeshLambertMaterial({ color: 0xffb779, emissive: 0x6a3a10, side: THREE.DoubleSide });
// plan-view drafting styles: dark floor plates, light cut elements, see-through rooms
const PLAN_FLOOR = new THREE.MeshBasicMaterial({ color: 0x232830, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
const PLAN_CUT = new THREE.MeshBasicMaterial({ color: 0xdfe2ec, side: THREE.DoubleSide });
const PLAN_OPENING = new THREE.MeshBasicMaterial({ color: 0x80cfff, side: THREE.DoubleSide });
const PLAN_SPACE = new THREE.MeshBasicMaterial({ color: 0x80cfff, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide });
const FRAG_WORKER_URL = new URL('../vendor/fragments/worker.mjs', import.meta.url).href;
const FLOORISH = /IfcSlab|IfcCovering|IfcRoof|IfcSite|IfcGeographicElement|IfcFooting|IfcPlate/;
const OPENINGISH = /IfcDoor|IfcWindow/;
const matCache = new Map();

function baseMaterial([r, g, b, a]) {
  const k = `${r.toFixed(3)}|${g.toFixed(3)}|${b.toFixed(3)}|${a.toFixed(2)}`;
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshLambertMaterial({
      color: new THREE.Color(r, g, b), side: THREE.DoubleSide,
      transparent: a < 0.99, opacity: Math.max(a, 0.25), depthWrite: a >= 0.99,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    matCache.set(k, m);
  }
  return m;
}
const colourCache = new Map();
function colourMaterial(hex, translucent = false) {
  const key = `${hex}|${translucent}`;
  let m = colourCache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color: hex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, transparent: translucent, opacity: translucent ? 0.28 : 1, depthWrite: !translucent });
    colourCache.set(key, m);
  }
  return m;
}

export class Viewer {
  constructor(canvas, { onPick, onCutPlaced, onChange } = {}) {
    this.canvas = canvas;
    this.onPick = onPick;
    this.onCutPlaced = onCutPlaced;
    this.onChange = onChange;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    // clipping is global (renderer.clippingPlanes) so Fragments' own materials are cut too
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.persp = new THREE.PerspectiveCamera(45, 1, 0.05, 20000);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -10000, 10000);
    this.camera = this.persp;
    this.persp.position.set(30, 25, 30);
    this.controls = new OrbitControls(this.persp, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => { this.requestRender(); this._fragUpdate(); });

    this.scene.add(new THREE.HemisphereLight(0xdfe7ff, 0x2a2018, 0.95));
    const sun = new THREE.DirectionalLight(0xffffff, 0.75);
    sun.position.set(0.6, 1, 0.35);
    this.scene.add(sun);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.overlay = new THREE.Group();
    this.scene.add(this.overlay);
    this.grid = new THREE.GridHelper(200, 40, 0x31353c, 0x1c2027);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.6;
    this.scene.add(this.grid);

    this.groups = new Map();    // "key:id" -> Group
    this.colour = null;         // Map "key:id" -> hex  (query/severity colouring)
    this.isolate = null;        // Set "key:id"
    this.hidden = new Set();
    this.selected = null;
    this.context = 'normal';    // normal | ghost | hidden
    this.showSpaces = false;
    this.clipPlanes = [];
    this.cutMode = false;
    this.cut = null;
    this.plan = null;
    this.outlines = null;
    this.geomBytes = 0;
    this.dirty = true;
    this.fm = null;              // That Open FragmentsModels, created with the first Fragments model
    this.fragModels = new Map(); // model key -> { model, items: Map(localId -> item), bytes }
    this.fragItems = new Map();  // "key:id" -> { key, id, type, k, visible }
    this.boundsLookup = null;    // (k) => { min, max } for Fragments items (set by the app)
    this._fragBusy = null;
    this._fragDirty = false;
    this._fragLiveUntil = 0;
    // Shared datum: every model is placed relative to the first one loaded, so discipline
    // models of one building line up (each engine centres its own model otherwise).
    this.datum = null;          // [x, y, z] translation of the first model's own frame
    this.marker = null;

    this.raycaster = new THREE.Raycaster();
    this._bindPointer();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      const moved = this.controls.update();
      // Fragments streams tiles in asynchronously; keep drawing for a moment after each update
      const live = this.fm && performance.now() < this._fragLiveUntil;
      if (this.dirty || moved || live) { this.dirty = false; this.renderer.render(this.scene, this.camera); }
    };
    loop();
  }

  requestRender() { this.dirty = true; }

  resize() {
    const el = this.canvas.parentElement;
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this._updateOrtho();
    this.requestRender();
  }

  // ---------- geometry ----------
  addGeometry(model, items) {
    for (const it of items) {
      const el = model.byId.get(it.id);
      const k = `${model.key}:${it.id}`;
      let g = this.groups.get(k);
      if (!g) {
        g = new THREE.Group();
        g.userData = { key: model.key, id: it.id, type: el?.type || 'Unknown', k, parts: [] };
        this.groups.set(k, g);
        this.root.add(g);
      }
      for (const p of it.parts) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(p.nrm, 3));
        geo.setIndex(new THREE.BufferAttribute(p.idx, 1));
        geo.computeBoundingSphere();
        geo.computeBoundingBox();
        const base = baseMaterial(p.color);
        const mesh = new THREE.Mesh(geo, base);
        mesh.userData.base = base;
        mesh.userData.group = g;
        mesh.matrixAutoUpdate = false;
        g.add(mesh);
        g.userData.parts.push(mesh);
        this.geomBytes += p.pos.byteLength + p.nrm.byteLength + p.idx.byteLength;
      }
      this._style(g);
    }
    this.requestRender();
  }

  removeModel(key) {
    const fe = this.fragModels.get(key);
    if (fe) {
      this.root.remove(fe.model.object);
      this.fm.disposeModel(fe.model.modelId).catch(() => {});
      for (const id of fe.items.keys()) this.fragItems.delete(`${key}:${id}`);
      this.fragModels.delete(key);
      this.geomBytes -= fe.bytes;
    }
    for (const [k, g] of [...this.groups]) {
      if (g.userData.key !== key) continue;
      for (const m of g.userData.parts) { this.geomBytes -= m.geometry.attributes.position.array.byteLength * 2 + m.geometry.index.array.byteLength; m.geometry.dispose(); }
      this.root.remove(g);
      this.groups.delete(k);
    }
    this.clearOutlines();
    this.resetDatumIfEmpty();
    this.requestRender();
  }

  // ---------- styling ----------
  // The one styling decision for an element, for both engines: { visible, mat } where
  // mat is null for the element's own material.
  _desired(k, type) {
    const isSpace = type === 'IfcSpace';
    let visible = !this.hidden.has(k);
    let mat = null; // null = base
    if (visible && this.isolate && !this.isolate.has(k)) visible = false;
    const coloured = this.colour && this.colour.has(k);
    if (visible && this.colour) {
      // the site is tinted, not painted solid, so the building on it stays readable
      if (coloured) mat = colourMaterial(this.colour.get(k), type === 'IfcSite');
      else if (this.context === 'ghost') mat = GHOST;
      else if (this.context === 'hidden') visible = false;
    } else if (visible && this.selected && this.selected !== k) {
      // nothing highlighted: a picked element is the focus, so ghost/hide the rest around it
      if (this.context === 'ghost') mat = GHOST;
      else if (this.context === 'hidden') visible = false;
    }
    if (visible && isSpace && !coloured && !(this.isolate && this.isolate.has(k))) {
      if (!this.showSpaces) visible = false;
      else if (!mat) mat = SPACE;
    }
    if (visible && isSpace && coloured) mat = colourMaterial(this.colour.get(k));
    if (this.plan && !coloured && !(this.colour && this.context !== 'normal')) {
      const t = type;
      if (isSpace) { visible = !this.hidden.has(k) && !(this.isolate && !this.isolate.has(k)); mat = PLAN_SPACE; }
      else if (visible) mat = FLOORISH.test(t) ? PLAN_FLOOR : OPENINGISH.test(t) ? PLAN_OPENING : PLAN_CUT;
    }
    if (this.selected === k) { visible = true; mat = SELECT; }
    return { visible, mat };
  }

  _style(g) {
    const { visible, mat } = this._desired(g.userData.k, g.userData.type);
    g.visible = visible;
    for (const m of g.userData.parts) {
      const target = mat || m.userData.base;
      if (m.material !== target) m.material = target;
    }
  }

  restyle() {
    for (const g of this.groups.values()) this._style(g);
    this._applyClipping();
    this._queueFragStyle();
    this.requestRender();
  }

  setColouring(map) { this.colour = map && map.size ? map : null; this.restyle(); }
  setIsolate(set) { this.isolate = set && set.size ? set : null; this.restyle(); }
  setContext(mode) { this.context = mode; this.restyle(); }
  setSpaces(on) { this.showSpaces = on; this.restyle(); }
  setSelected(k) {
    const prev = this.selected;
    this.selected = k;
    // with no highlight the selection drives ghost/hidden context, so every element changes
    if (!this.colour && this.context !== 'normal') return this.restyle();
    if (prev && this.groups.get(prev)) this._style(this.groups.get(prev));
    if (k && this.groups.get(k)) this._style(this.groups.get(k));
    if ((prev && this.fragItems.has(prev)) || (k && this.fragItems.has(k))) this._queueFragStyle();
    this.requestRender();
  }
  showAll() {
    this.colour = null; this.isolate = null; this.hidden.clear(); this.context = 'normal';
    this.clearCut(); this.exitPlan();
    this.restyle();
  }
  hide(keys) { for (const k of keys) this.hidden.add(k); this.restyle(); }

  // ---------- camera ----------
  boundsOf(keys) {
    const box = new THREE.Box3();
    const ctx = (type) => type !== 'IfcSpace' && type !== 'IfcSite';
    const it = keys ? [...keys].map((k) => this.groups.get(k)).filter(Boolean) : [...this.groups.values()].filter((g) => g.visible && ctx(g.userData.type));
    const list = it.length || this.fragItems.size ? it : [...this.groups.values()];
    const tmp = new THREE.Box3();
    for (const g of list) for (const m of g.userData.parts) { tmp.copy(m.geometry.boundingBox); box.union(tmp); }
    // Fragments items: bounds come from the model summary, not from resident geometry
    if (this.fragItems.size && this.boundsLookup) {
      const fk = keys ? [...keys].filter((k) => this.fragItems.has(k)) : [...this.fragItems.values()].filter((i) => i.visible !== false && ctx(i.type)).map((i) => i.k);
      for (const k of fk) {
        const b = this.boundsLookup(k);
        if (b) box.union(tmp.set(new THREE.Vector3().fromArray(b.min), new THREE.Vector3().fromArray(b.max)));
      }
      if (box.isEmpty() && !keys) for (const i of this.fragItems.values()) { const b = this.boundsLookup(i.k); if (b) box.union(tmp.set(new THREE.Vector3().fromArray(b.min), new THREE.Vector3().fromArray(b.max))); }
    }
    return box;
  }

  fit(keys, { animate = true } = {}) {
    const box = this.boundsOf(keys);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 0.5);
    if (this.plan) { this._planFrame(box); return; }
    const dir = this.persp.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0.8, 1);
    dir.normalize();
    const dist = radius / Math.sin((this.persp.fov * Math.PI) / 360) * 1.05;
    const to = center.clone().add(dir.multiplyScalar(dist));
    this.persp.near = Math.max(0.01, dist / 1000);
    this.persp.far = dist * 50 + radius * 10;
    this.persp.updateProjectionMatrix();
    this._tween(to, center, animate ? 350 : 0);
    if (!keys) {
      this.grid.position.set(center.x, box.min.y - 0.01, center.z);
      const s = Math.max(size.x, size.z) * 2.2;
      this.grid.scale.setScalar(Math.max(s / 200, 0.05));
    }
  }

  _tween(pos, target, ms) {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone();
    if (!ms) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); this.requestRender(); this._fragUpdate(true); return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, target, e);
      this.controls.update();
      this.requestRender();
      if (t < 1) requestAnimationFrame(step);
      else this._fragUpdate(true);
    };
    requestAnimationFrame(step);
  }

  getViewpoint() {
    const c = this.camera, t = this.controls.target;
    const dir = t.clone().sub(c.position).normalize();
    return {
      type: this.camera === this.ortho ? 'ortho' : 'persp',
      position: c.position.toArray(), target: t.toArray(), direction: dir.toArray(), up: c.up.toArray(),
      fov: this.persp.fov, zoom: this.camera.zoom,
      cut: this.cut ? { normal: this.cut.normal.toArray(), constant: this.cut.constant } : null,
    };
  }

  setViewpoint(vp) {
    if (!vp) return;
    if (this.plan && vp.type !== 'ortho') this.exitPlan();
    this.clearCut();
    if (vp.cut) { this.cut = new THREE.Plane(new THREE.Vector3().fromArray(vp.cut.normal), vp.cut.constant); this._applyClipping(); }
    this._tween(new THREE.Vector3().fromArray(vp.position), new THREE.Vector3().fromArray(vp.target), 400);
  }

  snapshot(maxW = 1280) {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const scale = Math.min(1, maxW / src.width);
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * scale); c.height = Math.round(src.height * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#12161c';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  // ---------- section cut ----------
  armCut(on) { this.cutMode = on; this.canvas.style.cursor = on ? 'crosshair' : ''; }
  clearCut() { this.cut = null; this.cutMode = false; this.canvas.style.cursor = ''; this._applyClipping(); }
  _placeCut(hit) {
    const n = hit.normal.clone().normalize();
    // keep what lies behind the clicked face; remove the camera side
    const normal = n.clone().negate();
    this.cut = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point.clone().add(n.clone().multiplyScalar(-0.01)));
    this.cutMode = false;
    this.canvas.style.cursor = '';
    this._applyClipping();
    this.onCutPlaced?.(this.cut);
  }
  flipCut() { if (this.cut) { this.cut.negate(); this._applyClipping(); } }

  // ---------- plan view ----------
  enterPlan({ y, label, cutHeight = 1.2, depth = 0.4 }) {
    this.plan = { y, label, cutHeight, depth };
    this.camera = this.ortho;
    this.controls.object = this.ortho;
    this.controls.enableRotate = false;
    this._fragCamera();
    const box = this.boundsOf();
    this._planFrame(box);
    this.restyle();
    this.onChange?.();
  }
  _planFrame(box) {
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    this.planSpan = Math.max(size.x, size.z) * 0.6 + 1;
    this._updateOrtho();
    this.ortho.position.set(c.x, (this.plan?.y ?? box.max.y) + 200, c.z + 0.0001);
    this.ortho.up.set(0, 0, -1);
    this.controls.target.set(c.x, this.plan?.y ?? 0, c.z);
    this.ortho.lookAt(this.controls.target);
    this.ortho.zoom = 1;
    this.ortho.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }
  _updateOrtho() {
    const el = this.canvas.parentElement;
    const aspect = el.clientWidth / Math.max(el.clientHeight, 1);
    const s = this.planSpan || 20;
    this.ortho.left = -s * aspect; this.ortho.right = s * aspect; this.ortho.top = s; this.ortho.bottom = -s;
    this.ortho.updateProjectionMatrix();
  }
  exitPlan() {
    if (!this.plan) return;
    this.plan = null;
    this.camera = this.persp;
    this.controls.object = this.persp;
    this.controls.enableRotate = true;
    this._fragCamera();
    this.ortho.up.set(0, 1, 0);
    this.restyle();
    this.fit(null, { animate: false });
    this.onChange?.();
  }

  _applyClipping() {
    const planes = [];
    if (this.cut) planes.push(this.cut);
    if (this.plan) {
      planes.push(new THREE.Plane(new THREE.Vector3(0, -1, 0), this.plan.y + this.plan.cutHeight));
      planes.push(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.plan.y - this.plan.depth)));
    }
    this.clipPlanes = planes;
    this.renderer.clippingPlanes = planes;
    this._refreshFragSections();
    this.requestRender();
  }

  // ---------- survey outlines ----------
  drawOutlines(items) {
    this.clearOutlines();
    const grp = new THREE.Group();
    for (const { keys, color } of items) {
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false });
      for (const k of keys) {
        const g = this.groups.get(k);
        if (!g) {
          // Fragments items: outline the element's bounding box (its triangles stay in the worker)
          const b = this.fragItems.has(k) && this.boundsLookup?.(k);
          if (b) {
            const size = new THREE.Vector3().fromArray(b.max).sub(new THREE.Vector3().fromArray(b.min));
            const eg = new THREE.EdgesGeometry(new THREE.BoxGeometry(Math.max(size.x, 1e-3), Math.max(size.y, 1e-3), Math.max(size.z, 1e-3)));
            const ls = new THREE.LineSegments(eg, mat);
            ls.position.fromArray(b.min).add(size.multiplyScalar(0.5));
            ls.renderOrder = 10;
            grp.add(ls);
          }
          continue;
        }
        for (const m of g.userData.parts) {
          const eg = new THREE.EdgesGeometry(m.geometry, 30);
          const ls = new THREE.LineSegments(eg, mat);
          ls.renderOrder = 10;
          grp.add(ls);
        }
      }
    }
    this.outlines = grp;
    this.overlay.add(grp);
    this._applyClipping();
  }
  clearOutlines() {
    if (!this.outlines) return;
    this.outlines.traverse((o) => { o.geometry?.dispose?.(); });
    this.overlay.remove(this.outlines);
    this.outlines = null;
    this.requestRender();
  }

  // ---------- picking ----------
  _bindPointer() {
    let down = null;
    this.canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 5 || e.button !== 0) return;
      this.pickAsync(e.clientX, e.clientY).then((hit) => {
        if (this.cutMode) { if (hit) this._placeCut(hit); return; }
        this.onPick?.(hit ? { key: hit.key, id: hit.id, type: hit.type, k: hit.k } : null, e);
      });
    });
    this.canvas.addEventListener('dblclick', (e) => {
      this.pickAsync(e.clientX, e.clientY).then((hit) => { if (hit) this.fit([hit.k]); });
    });
  }

  // Nearest hit over both engines: { k, key, id, type, point, normal, distance }
  async pickAsync(cx, cy) {
    let best = null;
    const h = this.pick(cx, cy);
    if (h) {
      const u = h.object.userData.group.userData;
      best = { k: u.k, key: u.key, id: u.id, type: u.type, point: h.point, normal: h.face.normal.clone().transformDirection(h.object.matrixWorld), distance: h.distance };
    }
    for (const [key, fe] of this.fragModels) {
      let r = null;
      try { r = await fe.model.raycast({ camera: this.camera, mouse: new THREE.Vector2(cx, cy), dom: this.canvas }); } catch { r = null; }
      if (!r) continue;
      const item = fe.items.get(r.localId);
      if (!item || item.visible === false) continue;
      const distance = r.distance ?? r.point.distanceTo(this.camera.position);
      if (best && best.distance <= distance) continue;
      const normal = r.normal ? r.normal.clone() : this.camera.position.clone().sub(r.point).normalize();
      best = { k: item.k, key, id: r.localId, type: item.type, point: r.point.clone(), normal, distance };
    }
    return best;
  }

  pick(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets = [];
    for (const g of this.groups.values()) {
      if (!g.visible) continue;
      for (const m of g.userData.parts) if (m.material !== GHOST) targets.push(m);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const h of hits) {
      if (this.clipPlanes.every((p) => p.distanceToPoint(h.point) >= -1e-4)) {
        // spaces are see-through: prefer a solid element right behind them
        if (h.object.material === SPACE) {
          const solid = hits.find((x) => x.object.material !== SPACE && x.distance - h.distance < 0.05 && this.clipPlanes.every((p) => p.distanceToPoint(x.point) >= -1e-4));
          if (solid) return solid;
        }
        return h;
      }
    }
    return null;
  }

  // ---------- datum ----------
  // `own` is the translation a model's engine applied ([x,y,z]); returns the offset that
  // moves it into the session frame (zero for the first model).
  datumShift(own) {
    if (!own) return [0, 0, 0];
    if (!this.datum) { this.datum = own.slice(); return [0, 0, 0]; }
    return [this.datum[0] - own[0], this.datum[1] - own[1], this.datum[2] - own[2]];
  }
  resetDatumIfEmpty() { if (!this.groups.size && !this.fragModels.size) this.datum = null; }

  // ---------- triangles (clash detection) ----------
  // Map k -> Float32Array triangle soup (9 floats / triangle) in scene coordinates.
  async trianglesOf(keys, onProgress = () => {}) {
    const out = new Map();
    const byFrag = new Map();
    let done = 0;
    for (const k of keys) {
      const g = this.groups.get(k);
      if (g) {
        let n = 0;
        for (const m of g.userData.parts) n += m.geometry.index.count;
        const T = new Float32Array(n * 3);
        let o = 0;
        for (const m of g.userData.parts) {
          const P = m.geometry.attributes.position.array, I = m.geometry.index.array;
          for (let i = 0; i < I.length; i++) { const v = I[i] * 3; T[o++] = P[v]; T[o++] = P[v + 1]; T[o++] = P[v + 2]; }
        }
        out.set(k, T);
        done++;
      } else if (this.fragItems.has(k)) {
        const it = this.fragItems.get(k);
        if (!byFrag.has(it.key)) byFrag.set(it.key, []);
        byFrag.get(it.key).push(it.id);
      }
    }
    const v = new THREE.Vector3(), m4 = new THREE.Matrix4();
    for (const [key, ids] of byFrag) {
      const fe = this.fragModels.get(key);
      const world = fe.model.object.matrixWorld;
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const geoms = await fe.model.getItemsGeometry(chunk);
        chunk.forEach((id, j) => {
          const parts = [];
          for (const mesh of geoms[j] || []) {
            if (!mesh.positions || !mesh.indices?.length) continue;
            m4.copy(mesh.transform || new THREE.Matrix4()).premultiply(world);
            const P = mesh.positions, I = mesh.indices, T = new Float32Array(I.length * 3);
            for (let t = 0; t < I.length; t++) { v.fromArray(P, I[t] * 3).applyMatrix4(m4); T[t * 3] = v.x; T[t * 3 + 1] = v.y; T[t * 3 + 2] = v.z; }
            parts.push(T);
          }
          const n = parts.reduce((a, p) => a + p.length, 0);
          const T = new Float32Array(n);
          let o = 0;
          for (const p of parts) { T.set(p, o); o += p.length; }
          out.set(`${key}:${id}`, T);
        });
        done += chunk.length;
        onProgress(done / keys.length);
      }
    }
    onProgress(1);
    return out;
  }

  // ---------- marker ----------
  setMarker(point) {
    if (this.marker) { this.overlay.remove(this.marker); this.marker.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); this.marker = null; }
    if (point) {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.SphereGeometry(0.18, 20, 14), new THREE.MeshBasicMaterial({ color: 0xff5449, depthTest: false, transparent: true, opacity: 0.95 }));
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 14), new THREE.MeshBasicMaterial({ color: 0xff5449, depthTest: false, transparent: true, opacity: 0.22 }));
      ring.renderOrder = halo.renderOrder = 20;
      g.add(halo, ring);
      g.position.fromArray(point);
      this.marker = g;
      this.overlay.add(g);
    }
    this.requestRender();
  }

  // ---------- Fragments engine ----------
  async _fragments() {
    if (this.fm) return this.fm;
    // The relative-import copy (also used by the converter worker), not the importmap name: a
    // browser holding a cached older index.html (Safari does) has no '@thatopen/fragments'
    // entry, and the bare name would fail to resolve. Same three.js module URL either way.
    const FRAGS = await import('../vendor/fragments/worker-side/index.mjs');
    this.FRAGS = FRAGS;
    const fm = new FRAGS.FragmentsModels(FRAG_WORKER_URL);
    fm.settings.autoCoordinate = false;
    // coplanar faces from different elements flicker; a small per-material offset settles them
    fm.models.materials.list.onItemSet.add(({ value: material }) => {
      if (material.isLodMaterial) return;
      material.polygonOffset = true;
      material.polygonOffsetUnits = 1;
      material.polygonOffsetFactor = Math.random();
    });
    this.fm = fm;
    return fm;
  }

  // Load .frag bytes for model `rec` (our index: rec.key, rec.byId). Takes ownership of `frag`.
  async addFragments(rec, frag) {
    const fm = await this._fragments();
    const bytes = frag.byteLength;
    const model = await fm.load(frag, { modelId: `ifcs-${rec.key}`, camera: this.camera });
    model.getClippingPlanesEvent = () => this.clipPlanes;
    let own = null;
    try { const cm = await model.getCoordinationMatrix(); own = [cm.elements[12], cm.elements[13], cm.elements[14]]; } catch {}
    const shift = this.datumShift(own);
    model.object.position.fromArray(shift);
    model.object.updateMatrixWorld(true);
    this.root.add(model.object);
    const ids = await model.getItemsIdsWithGeometry();
    const items = new Map();
    for (const id of ids) {
      const it = { key: rec.key, id, type: rec.byId.get(id)?.type || 'Unknown', k: `${rec.key}:${id}`, visible: true };
      items.set(id, it);
      this.fragItems.set(it.k, it);
    }
    this.fragModels.set(rec.key, { model, items, bytes, shift });
    this.geomBytes += bytes;
    await this._applyFragStyle();
    return { model, ids, shift };
  }

  _fragCamera() {
    for (const fe of this.fragModels.values()) fe.model.useCamera(this.camera);
    this._fragUpdate(true);
  }

  _fragUpdate(force = false) {
    if (!this.fm) return;
    this._fragLiveUntil = performance.now() + 1500;
    this.fm.update(force).then(() => this.requestRender()).catch(() => {});
  }

  // Styles are applied in Fragments' worker, so they are async; calls made while one runs
  // fold into a single re-run afterwards.
  _queueFragStyle() {
    if (!this.fragModels.size) return;
    if (this._fragBusy) { this._fragDirty = true; return; }
    this._fragBusy = this._applyFragStyle().finally(() => {
      this._fragBusy = null;
      if (this._fragDirty) { this._fragDirty = false; this._queueFragStyle(); }
    });
  }

  async _applyFragStyle() {
    const FRAGS = this.FRAGS;
    for (const fe of this.fragModels.values()) {
      const show = [], hide = [];
      const byMat = new Map();
      for (const [id, it] of fe.items) {
        const { visible, mat } = this._desired(it.k, it.type);
        it.visible = visible;
        (visible ? show : hide).push(id);
        if (visible && mat) { if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat).push(id); }
      }
      const m = fe.model;
      await m.resetHighlight();
      if (show.length) await m.setVisible(show, true);
      if (hide.length) await m.setVisible(hide, false);
      for (const [mat, ids] of byMat) {
        await m.highlight(ids, { color: mat.color.clone(), opacity: mat.opacity, transparent: !!mat.transparent, renderedFaces: FRAGS.RenderedFaces.TWO, preserveOriginalMaterial: false });
      }
    }
    this._fragUpdate(true);
  }

  // Per-element bounds and space floor areas from the Fragments model, in scene coordinates.
  // Boxes come straight from Fragments; floor areas need the space triangles, fetched in chunks.
  async summariseFragments(key, spaceIds, onProgress = () => {}) {
    const fe = this.fragModels.get(key);
    const ids = [...fe.items.keys()];
    const bounds = new Map();
    // model-local frame: the summary is cached/bundled, the datum shift is applied by the caller.
    // getBoxes answers in scene space (it includes model.object's transform), so undo that;
    // getItemsGeometry transforms are local already.
    const world = new THREE.Matrix4();
    const toLocal = fe.model.object.matrixWorld.clone().invert();
    for (let i = 0; i < ids.length; i += 2000) {
      const chunk = ids.slice(i, i + 2000);
      const boxes = await fe.model.getBoxes(chunk);
      chunk.forEach((id, j) => {
        const b = boxes[j];
        if (b && !b.isEmpty()) { b.applyMatrix4(toLocal); bounds.set(id, { min: b.min.toArray(), max: b.max.toArray() }); }
      });
      onProgress((0.5 * (i + chunk.length)) / ids.length);
    }
    const geomArea = new Map();
    const sp = spaceIds.filter((id) => fe.items.has(id));
    const m4 = new THREE.Matrix4();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i < sp.length; i += 200) {
      const chunk = sp.slice(i, i + 200);
      const geoms = await fe.model.getItemsGeometry(chunk);
      chunk.forEach((id, j) => {
        let floor = 0;
        for (const mesh of geoms[j] || []) {
          if (!mesh.positions || !mesh.indices) continue;
          m4.copy(mesh.transform || new THREE.Matrix4()).premultiply(world);
          const P = mesh.positions, I = mesh.indices;
          for (let t = 0; t < I.length; t += 3) {
            a.fromArray(P, I[t] * 3).applyMatrix4(m4); b.fromArray(P, I[t + 1] * 3).applyMatrix4(m4); c.fromArray(P, I[t + 2] * 3).applyMatrix4(m4);
            u.subVectors(b, a); v.subVectors(c, a); u.cross(v);
            const len = u.length();
            if (len > 0 && u.y / len < -0.9) floor += Math.abs(u.y) / 2;
          }
        }
        const bb = bounds.get(id);
        geomArea.set(id, { floor, height: bb ? bb.max[1] - bb.min[1] : 0 });
      });
      onProgress(0.5 + (0.5 * (i + chunk.length)) / Math.max(sp.length, 1));
    }
    return { bounds, geomArea };
  }

  // Cut outlines for Fragments models. Clipping hides what is cut away but Fragments draws
  // front faces only, so cut walls and columns would be invisible in plan; its section
  // API returns the cut edges, drawn here (light in plan view, amber for a section cut).
  _refreshFragSections() {
    const want = [];
    if (this.fragModels.size && this.plan) want.push({ plane: new THREE.Plane(new THREE.Vector3(0, -1, 0), this.plan.y + this.plan.cutHeight), color: 0xdfe2ec });
    if (this.fragModels.size && this.cut) want.push({ plane: this.cut.clone(), color: 0xffb779 });
    const sig = want.map((w) => `${w.plane.normal.toArray().map((v) => v.toFixed(4))}|${w.plane.constant.toFixed(4)}`).join(';') + `#${[...this.fragModels.keys()]}`;
    if (sig === this._sectionSig) return;
    this._sectionSig = sig;
    const run = ++this._sectionRun || (this._sectionRun = 1);
    (async () => {
      const grp = new THREE.Group();
      for (const fe of this.fragModels.values()) {
        const ids = [...fe.items.values()].filter((i) => i.visible !== false && i.type !== 'IfcSpace').map((i) => i.id);
        for (const { plane, color } of want) {
          const sec = await fe.model.getSection(plane, ids);
          if (run !== this._sectionRun) return;
          const pts = sec.buffer.slice(0, sec.index * 3);
          // nudge onto the kept side so the clipping plane itself does not cut the lines away
          for (let i = 0; i < pts.length; i += 3) { pts[i] += plane.normal.x * 0.005; pts[i + 1] += plane.normal.y * 0.005; pts[i + 2] += plane.normal.z * 0.005; }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
          const ls = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color }));
          ls.applyMatrix4(fe.model.object.matrixWorld);
          ls.renderOrder = 5;
          grp.add(ls);
        }
      }
      if (this.fragSections) { this.overlay.remove(this.fragSections); this.fragSections.traverse((o) => o.geometry?.dispose?.()); }
      this.fragSections = want.length ? grp : null;
      if (this.fragSections) this.overlay.add(grp);
      this.requestRender();
    })().catch((err) => console.warn('section outline', err));
  }

  // A copy of the model's .frag bytes (for bundles), straight from Fragments.
  async fragBuffer(key) {
    const fe = this.fragModels.get(key);
    return fe ? new Uint8Array(await fe.model.getBuffer(false)) : null;
  }
}
