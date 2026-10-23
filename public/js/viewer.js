// 3D viewport — three.js over the worker's pre-transformed tessellation.
// One Group per IFC element (key:id), one Mesh per colour part.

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
    this.renderer.localClippingEnabled = true;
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
    this.controls.addEventListener('change', () => this.requestRender());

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

    this.raycaster = new THREE.Raycaster();
    this._bindPointer();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      const moved = this.controls.update();
      if (this.dirty || moved) { this.dirty = false; this.renderer.render(this.scene, this.camera); }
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
    for (const [k, g] of [...this.groups]) {
      if (g.userData.key !== key) continue;
      for (const m of g.userData.parts) { this.geomBytes -= m.geometry.attributes.position.array.byteLength * 2 + m.geometry.index.array.byteLength; m.geometry.dispose(); }
      this.root.remove(g);
      this.groups.delete(k);
    }
    this.clearOutlines();
    this.requestRender();
  }

  // ---------- styling ----------
  _style(g) {
    const k = g.userData.k;
    const isSpace = g.userData.type === 'IfcSpace';
    let visible = !this.hidden.has(k);
    let mat = null; // null = base
    if (visible && this.isolate && !this.isolate.has(k)) visible = false;
    const coloured = this.colour && this.colour.has(k);
    if (visible && this.colour) {
      // the site is tinted, not painted solid, so the building on it stays readable
      if (coloured) mat = colourMaterial(this.colour.get(k), g.userData.type === 'IfcSite');
      else if (this.context === 'ghost') mat = GHOST;
      else if (this.context === 'hidden') visible = false;
    } else if (visible && this.context !== 'normal' && this.isolate) {
      // isolate already handled
    }
    if (visible && isSpace && !coloured && !(this.isolate && this.isolate.has(k))) {
      if (!this.showSpaces) visible = false;
      else if (!mat) mat = SPACE;
    }
    if (visible && isSpace && coloured) mat = colourMaterial(this.colour.get(k));
    if (this.plan && !coloured && !(this.colour && this.context !== 'normal')) {
      const t = g.userData.type;
      if (isSpace) { visible = !this.hidden.has(k) && !(this.isolate && !this.isolate.has(k)); mat = PLAN_SPACE; }
      else if (visible) mat = FLOORISH.test(t) ? PLAN_FLOOR : OPENINGISH.test(t) ? PLAN_OPENING : PLAN_CUT;
    }
    if (this.selected === k) { visible = true; mat = SELECT; }
    g.visible = visible;
    for (const m of g.userData.parts) {
      const target = mat || m.userData.base;
      if (m.material !== target) m.material = target;
    }
  }

  restyle() {
    for (const g of this.groups.values()) this._style(g);
    this._applyClipping();
    this.requestRender();
  }

  setColouring(map) { this.colour = map && map.size ? map : null; this.restyle(); }
  setIsolate(set) { this.isolate = set && set.size ? set : null; this.restyle(); }
  setContext(mode) { this.context = mode; this.restyle(); }
  setSpaces(on) { this.showSpaces = on; this.restyle(); }
  setSelected(k) {
    const prev = this.selected;
    this.selected = k;
    if (prev && this.groups.get(prev)) this._style(this.groups.get(prev));
    if (k && this.groups.get(k)) this._style(this.groups.get(k));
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
    const it = keys ? [...keys].map((k) => this.groups.get(k)).filter(Boolean) : [...this.groups.values()].filter((g) => g.visible && g.userData.type !== 'IfcSpace' && g.userData.type !== 'IfcSite');
    const list = it.length ? it : [...this.groups.values()];
    const tmp = new THREE.Box3();
    for (const g of list) for (const m of g.userData.parts) { tmp.copy(m.geometry.boundingBox); box.union(tmp); }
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
    if (!ms) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); this.requestRender(); return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, target, e);
      this.controls.update();
      this.requestRender();
      if (t < 1) requestAnimationFrame(step);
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
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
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
    const all = new Set([GHOST, SPACE, SELECT, PLAN_FLOOR, PLAN_CUT, PLAN_OPENING, PLAN_SPACE, ...matCache.values(), ...colourCache.values()]);
    for (const m of all) { m.clippingPlanes = planes.length ? planes : null; m.needsUpdate = true; }
    if (this.outlines) this.outlines.traverse((o) => { if (o.material) { o.material.clippingPlanes = planes.length ? planes : null; } });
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
        if (!g) continue;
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
      const hit = this.pick(e.clientX, e.clientY);
      if (this.cutMode) { if (hit) this._placeCut(hit); return; }
      this.onPick?.(hit ? hit.object.userData.group.userData : null, e);
    });
    this.canvas.addEventListener('dblclick', (e) => {
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) this.fit([hit.object.userData.group.userData.k]);
    });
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
}
