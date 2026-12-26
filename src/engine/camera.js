// Orbit camera: drag, pinch, wheel, keys. Limits keep the viewer above the table and in front of the cut.
import * as THREE from '../../lib/three.module.js';

const v = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), fwd = new THREE.Vector3();
const LIM = { yaw: 1.15, pitchMin: 0.02, pitchMax: 1.35 };

export class OrbitCamera {
  constructor(fov = 24) {
    this.camera = new THREE.PerspectiveCamera(fov, 1.6, 0.3, 120); this.target = new THREE.Vector3(); this.yaw = 0; this.pitch = 0.4; this.dist = 14; this.minDist = 1.6; this.maxDist = 40;
    this.goal = null; this.version = 0;                              // version counts every change of the view
  }
  static angles(pos, target) { const x = pos[0] - target[0], y = pos[1] - target[1], z = pos[2] - target[2], d = Math.hypot(x, y, z); return { yaw: Math.atan2(x, z), pitch: Math.asin(y / d), dist: d }; }
  /** A view from the scene file. fit: true moves the camera along its direction until the whole block fills the picture. */
  resolve(view, block) {
    if (view.tall && this.camera.aspect < 1.5) return this.resolve(view.tall, block);                     // a view of its own for phones
    const a = OrbitCamera.angles(view.pos, view.target), g = { yaw: a.yaw, pitch: a.pitch, dist: a.dist, target: new THREE.Vector3(...view.target) };
    if (view.fit) { if (this.camera.aspect < 1.5 && !view.exact) g.pitch += 0.07; this.fit(g, block); }           // a taller picture looks down a little more
    else if (this.camera.aspect < 1.5) g.dist *= Math.min(1.5 / this.camera.aspect, 2);
    return g;
  }
  fit(g, b, margin = 0.95) {
    const tanY = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), tanX = tanY * this.camera.aspect;
    for (let n = 0; n < 14; n++) {
      this.basis(g.yaw, g.pitch); v.copy(fwd).multiplyScalar(-g.dist).add(g.target); const px = v.x, py = v.y, pz = v.z;
      let l = 9, r = -9, bo = 9, t = -9;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? b.xMax : b.xMin, i & 2 ? 0.32 : b.yBottom, i & 4 ? -b.D : b.zMax || 0).sub(up.clone().set(px, py, pz)); this.basis(g.yaw, g.pitch);
        const z = v.dot(fwd), x = v.dot(right) / (z * tanX), y = v.dot(up) / (z * tanY); l = Math.min(l, x); r = Math.max(r, x); bo = Math.min(bo, y); t = Math.max(t, y);
      }
      g.target.addScaledVector(right, ((l + r) / 2) * g.dist * tanX).addScaledVector(up, ((bo + t) / 2) * g.dist * tanY);
      g.dist *= Math.max((r - l) / 2, (t - bo) / 2) / margin;
    }
  }
  basis(yaw, pitch) { fwd.set(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); right.set(Math.cos(yaw), 0, -Math.sin(yaw)); up.crossVectors(right, fwd); }
  set(g) { this.touched = false; this.yaw = g.yaw; this.pitch = g.pitch; this.dist = g.dist; this.target.copy(g.target); this.home = { ...g, target: g.target.clone() }; this.goal = null; this.apply(); }
  /** gently: starts softly and takes about three seconds, for changes that the learner did not ask for. */
  flyTo(g, gently = false) { this.touched = false; this.gently = gently; this.age = 0; this.home = { ...g, target: g.target.clone() }; this.goal = { ...g, target: g.target.clone() }; }
  apply() {
    this.yaw = Math.min(Math.max(this.yaw, -LIM.yaw), LIM.yaw); this.pitch = Math.min(Math.max(this.pitch, LIM.pitchMin), LIM.pitchMax); this.dist = Math.min(Math.max(this.dist, this.minDist), this.maxDist);
    this.basis(this.yaw, this.pitch); this.camera.position.copy(this.target).addScaledVector(fwd, -this.dist);
    if (this.camera.position.y < -2.6) this.camera.position.y = -2.6;
    this.camera.lookAt(this.target); this.camera.updateMatrixWorld(); this.version++;
  }
  update(dt) {
    if (!this.goal) return false; const g = this.goal; this.age += dt; const k = 1 - Math.exp(-dt * (this.gently ? 2.1 * Math.min(this.age / 1.4, 1) : 5));
    this.yaw += (g.yaw - this.yaw) * k; this.pitch += (g.pitch - this.pitch) * k; this.dist += (g.dist - this.dist) * k; this.target.lerp(g.target, k); this.apply();
    if (Math.abs(g.yaw - this.yaw) + Math.abs(g.pitch - this.pitch) + Math.abs(g.dist - this.dist) * 0.1 < 1e-3) this.goal = null;
    return true;
  }
  rotate(dx, dy) { this.goal = null; this.touched = true; this.yaw -= dx * 0.005; this.pitch += dy * 0.005; this.apply(); }
  zoom(f) { this.goal = null; this.touched = true; this.dist *= f; this.apply(); }
  attach(el, onChange) {
    const pts = new Map(); let gap = 0;
    el.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); el.setPointerCapture(e.pointerId); gap = 0; });
    el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
      if (pts.size === 1) this.rotate(dx, dy);
      else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) this.zoom(gap / d); gap = d; }
      onChange();
    });
    const end = (e) => { pts.delete(e.pointerId); gap = 0; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    // inside another page the wheel belongs to that page until the learner has chosen the picture (click, or Ctrl + wheel)
    const framed = window.top !== window;
    el.addEventListener('wheel', (e) => { if (framed && !e.ctrlKey && document.activeElement !== el) return; e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); onChange(); }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const s = 14, m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
      if (m) this.rotate(...m); else if (e.key === '+' || e.key === '=') this.zoom(0.9); else if (e.key === '-') this.zoom(1.1); else return;
      e.preventDefault(); onChange();
    });
  }
}
