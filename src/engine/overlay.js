// Labels (HTML) with thin leader lines, and movement arrows. Both follow the rock they are attached to.
import * as THREE from '../../lib/three.module.js';
const NS = 'http://www.w3.org/2000/svg', v = new THREE.Vector3();

// Places for a label box around its point, as directions; `side` in the scene chooses which one is tried first.
const DIR = { top: [0, -1], topRight: [0.8, -0.75], right: [1, -0.4], bottomRight: [0.85, 0.75], bottom: [0, 1], bottomLeft: [-0.85, 0.75], left: [-1, -0.5], topLeft: [-0.8, -0.75] };
const RING = Object.keys(DIR);
export const NARROW = 560;                                                    // pictures narrower than this show fewer labels and the numbers of marked rocks as text

/** Does the line a-b touch the box? */
function crosses(ax, ay, bx, by, x, y, w, h) {
  let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
  for (const [p, q] of [[-dx, ax - x], [dx, x + w - ax], [-dy, ay - y], [dy, y + h - ay]]) { if (p === 0) { if (q < 0) return false; } else { const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } } }
  return true;
}
const overlap = (a, b, gap) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

/** Shortest distance from the point c to the line a-b. */
const away = (cx, cy, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, k = Math.min(Math.max(((cx - ax) * dx + (cy - ay) * dy) / (dx * dx + dy * dy || 1), 0), 1); return Math.hypot(cx - ax - k * dx, cy - ay - k * dy); };

export class Overlay {
  constructor(root) {
    this.root = root; root.classList.add('overlay'); root.setAttribute('aria-hidden', 'true');
    this.svg = document.createElementNS(NS, 'svg'); root.append(this.svg); this.labels = new Map(); this.badges = []; this.arrows = []; this.showLabels = this.showArrows = false;
    this.focus = null;                                                        // label keys that matter now; a narrow picture shows only these
    this.last = '';
  }
  clear() { for (const l of this.labels.values()) { l.box.remove(); l.line.remove(); l.dot.remove(); l.brace.remove(); } this.labels.clear(); for (const b of this.badges) b.remove(); this.badges = []; this.last = ''; }
  project(p, camera, w, h) { v.set(p.x, p.y, p.z).project(camera); return [(v.x * 0.5 + 0.5) * w, (0.5 - v.y * 0.5) * h, v.z]; }
  label(key, text) {
    let l = this.labels.get(key);
    if (!l) {
      l = { box: document.createElement('span'), line: document.createElementNS(NS, 'line'), dot: document.createElementNS(NS, 'circle'), brace: document.createElementNS(NS, 'path'), w: 0, h: 0, place: -1 };
      l.box.className = 'tag'; l.box.textContent = text; this.root.append(l.box); l.brace.classList.add('brace'); this.svg.append(l.brace, l.line, l.dot); l.dot.setAttribute('r', 3.2); this.labels.set(key, l);
    }
    if (!l.w) { l.w = l.box.offsetWidth; l.h = l.box.offsetHeight; }
    return l;
  }
  /** version = changes whenever the camera moved. Nothing is computed while time, camera and size stay the same. */
  update(scene, texts, t, camera, w, h, heightAt, version = 0) {
    if (!w || !h) return;
    const key = `${t}|${version}|${w}|${h}|${this.showLabels}|${this.showArrows}|${this.focus}`; if (key === this.last) return; this.last = key;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const arrows = this.drawArrows(scene, t, camera, w, h).concat(this.drawHeights(scene, t, camera, w, h));
    for (const l of this.labels.values()) l.used = false;
    const narrow = w < NARROW, must = narrow && scene.mustLabel;                // one label that a phone shows even when the labels are off
    const rocks = (scene.rocks ? scene.rocks(t) : []).map((r) => { const [x, y] = this.project(r, camera, w, h); return { x, y, r: this.radius(r, camera, h), num: r.num, heat: r.heat }; });
    this.drawBadges(narrow ? rocks : []);
    if (this.showLabels || must) {
      const points = [];
      for (const a of scene.labels(t)) {
        if (a.key !== must && (!this.showLabels || (narrow && this.focus && !this.focus.includes(a.key)))) continue;
        if (a.y == null) a.y = heightAt(a.x, a.z) + (a.lift ?? 0.01);
        const [x, y, z] = this.project(a, camera, w, h); if (z > 1 || x < 4 || x > w - 4 || y < 4 || y > h - 4) continue;
        const l = this.label(a.id || a.key, (texts[a.text || a.key] || a.key) + (a.suffix ?? '')); l.used = true;
        const ends = a.bracket && a.bracket.map((q) => this.project({ x: q.x, y: q.y ?? heightAt(q.x, q.z), z: q.z }, camera, w, h));
        points.push({ l, x, y, side: a.side, r: a.r ? this.radius(a, camera, h) : 0, ends });
      }
      const done = [], reach = narrow ? 24 : 38;
      for (const p of points) { const b = this.choose(p, points, done, arrows, w, h, reach + p.r, rocks); done.push(b); this.place(p, b); }
    }
    for (const l of this.labels.values()) { const d = l.used ? '' : 'none'; if (l.shown !== d) { l.box.style.visibility = l.used ? 'visible' : 'hidden'; l.line.style.display = l.dot.style.display = l.brace.style.display = d; l.shown = d; } if (!l.used) l.place = -1; }
  }
  /** Tries places around the point and takes the one that hides least: other boxes, their lines and points, the arrows, marked rocks. */
  choose({ l, x, y, side }, points, done, arrows, w, h, reach, rocks = []) {
    const start = Math.max(RING.indexOf(side), 0), m = 8; let best = null;
    const rings = rocks.length ? 3 : 2;                                       // with marked rocks in the picture it gets crowded: look further away too
    for (let n = 0; n < RING.length * rings; n++) {
      const turn = n % RING.length, step = turn % 2 ? (turn + 1) >> 1 : -(turn >> 1), dir = DIR[RING[(start + step + RING.length * 2) % RING.length]], far = [1, 2.1, 3.6][Math.floor(n / RING.length)];
      const cx = x + dir[0] * (reach * far + (dir[0] ? l.w / 2 : 0)), cy = y + dir[1] * (reach * far * 0.8 + l.h / 2);
      const bx = Math.min(Math.max(cx - l.w / 2, m), w - l.w - m), by = Math.min(Math.max(cy - l.h / 2, m), h - l.h - m), b = { x: bx, y: by, w: l.w, h: l.h, n };
      b.ex = Math.min(Math.max(x, bx + 6), bx + l.w - 6); b.ey = y < by ? by : y > by + l.h ? by + l.h : by + l.h / 2; b.px = x; b.py = y;
      let cost = turn * 0.45 + (far > 3 ? 3.4 : far > 1 ? 1.6 : 0) + (Math.abs(bx - cx + l.w / 2) + Math.abs(by - cy + l.h / 2)) * 0.05 + (n === l.place ? -1.5 : 0);
      if (crosses(x, y, x, y, bx - 3, by - 3, l.w + 6, l.h + 6)) cost += 8;                                                            // the box would cover its own point
      for (const q of done) { if (overlap(b, q, 4)) cost += 20; if (crosses(q.px, q.py, q.ex, q.ey, bx, by, l.w, l.h)) cost += 7; if (crosses(x, y, b.ex, b.ey, q.x, q.y, q.w, q.h)) cost += 7; }
      for (const q of points) if (q.l !== l && crosses(q.x, q.y, q.x, q.y, bx - 5, by - 5, l.w + 10, l.h + 10)) cost += 6;
      for (const q of points) if (q.ends && q.l !== l && crosses(q.ends[0][0], q.ends[0][1], q.ends[1][0], q.ends[1][1], bx - 2, by - 2, l.w + 4, l.h + 4)) cost += 6;
      for (const a of arrows) { if (crosses(a[0], a[1], a[2], a[3], bx - 6, by - 6, l.w + 12, l.h + 12)) cost += 9; }
      for (const q of rocks) { if (Math.hypot(q.x - Math.min(Math.max(q.x, bx), bx + l.w), q.y - Math.min(Math.max(q.y, by), by + l.h)) < q.r + 4) cost += 26; if ((q.x !== x || q.y !== y) && away(q.x, q.y, x, y, b.ex, b.ey) < q.r + 2) cost += 6; }
      if (!best || cost < best.cost) { b.cost = cost; best = b; }
    }
    l.place = best.n; return best;
  }
  place({ l, x, y, r, ends }, b) {
    if (r) { const dx = b.ex - x, dy = b.ey - y, L = Math.hypot(dx, dy) || 1; x += (dx / L) * r; y += (dy / L) * r; }                       // the line ends at the edge of a marked rock and leaves its number free
    l.dot.setAttribute('r', r ? 0 : 3.2);
    if (ends) {                                                               // a bracket for things that are more than a point: short feet point away from the label
      const [[ax, ay], [cx, cy]] = ends, L = Math.hypot(cx - ax, cy - ay) || 1; let nx = -(cy - ay) / L, ny = (cx - ax) / L; if (nx * (b.x + b.w / 2 - x) + ny * (b.y + b.h / 2 - y) > 0) { nx = -nx; ny = -ny; }
      l.brace.setAttribute('d', `M${ax + nx * 7} ${ay + ny * 7}L${ax} ${ay}L${cx} ${cy}L${cx + nx * 7} ${cy + ny * 7}`);
    }
    l.box.style.transform = `translate(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px)`;
    l.line.setAttribute('x1', x); l.line.setAttribute('y1', y); l.line.setAttribute('x2', b.ex); l.line.setAttribute('y2', b.ey); l.dot.setAttribute('cx', x); l.dot.setAttribute('cy', y);
  }
  /** Radius on the screen of a ball in the scene. */
  radius(p, camera, h) { v.set(p.x, p.y, p.z).applyMatrix4(camera.matrixWorldInverse); return (p.r * camera.projectionMatrix.elements[5] * h) / (2 * Math.max(-v.z, 0.1)); }
  /** Numbers of the marked rocks as text of readable size, for narrow pictures. */
  drawBadges(rocks) {
    while (this.badges.length < rocks.length) { const b = document.createElement('span'); b.className = 'badge'; this.root.prepend(b); this.badges.push(b); }
    this.badges.forEach((b, i) => { const r = rocks[i]; b.style.visibility = r && r.heat < 0.2 ? 'visible' : 'hidden'; if (!r) return; if (b.textContent !== String(r.num)) b.textContent = r.num; b.style.transform = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px) translate(-50%, -50%)`; });
  }
  /**
   * How high something is, from low to high (scene.heights(t) = [{ x, z, low, high }]): a small mark at the place itself and the same mark enlarged above it.
   * All marks of one moment are enlarged by the same factor, so they can be compared. No words, no numbers.
   */
  drawHeights(scene, t, camera, w, h) {
    const list = scene.heights ? scene.heights(t) : [], lines = []; this.heights ??= [];
    while (this.heights.length < list.length) { const g = document.createElementNS(NS, 'g'); g.classList.add('height'); for (const c of ['glass', 'edge', 'bar']) { const p = document.createElementNS(NS, 'path'); p.classList.add(c); g.append(p); } this.svg.prepend(g); this.heights.push(g); }
    const ends = list.map((a) => [this.project({ x: a.x, y: a.low, z: a.z }, camera, w, h), this.project({ x: a.x, y: a.high, z: a.z }, camera, w, h)]), tall = Math.max(1, ...ends.map(([a, b]) => a[1] - b[1]));
    const zoom = Math.max(Math.min(h * 0.105, w * 0.11) / tall, 1), base = Math.min(...ends.map(([, b]) => b[1])) - h * 0.045;
    this.heights.forEach((g, i) => {
      const e = ends[i], ok = e && e[0][2] < 1 && e[0][0] > 0 && e[0][0] < w && e[0][1] - e[1][1] > 0.5; g.style.display = ok ? '' : 'none'; if (!ok) return;
      const x = e[0][0], y0 = e[0][1], y1 = e[1][1], s = Math.max(w * 0.0030, 2.5), S = Math.max(w * 0.0085, 6.5), Y1 = base - (y0 - y1) * zoom, P = (a, b) => `${a.toFixed(1)} ${b.toFixed(1)}`, mark = (a, b, r) => `M${P(x - r, a)}H${(x + r).toFixed(1)}M${P(x, a)}V${b.toFixed(1)}M${P(x - r, b)}H${(x + r).toFixed(1)}`;
      g.children[0].setAttribute('d', `M${P(x - s, y1)}L${P(x - S, base)}L${P(x + S, base)}L${P(x + s, y1)}Z`); const d = mark(y0, y1, s) + mark(base, Y1, S); g.children[1].setAttribute('d', d); g.children[2].setAttribute('d', d); lines.push([x, y0, x, Y1]);
    });
    return lines;
  }
  /** Returns the arrows as lines [x1, y1, x2, y2] on the screen. */
  drawArrows(scene, t, camera, w, h) {
    const list = this.showArrows ? scene.arrows(t, camera) : [], lines = [];
    while (this.arrows.length < list.length) { const p = document.createElementNS(NS, 'path'); p.classList.add('move'); this.svg.prepend(p); this.arrows.push(p); }
    this.arrows.forEach((p, i) => {
      const a = list[i]; p.style.display = a ? '' : 'none'; if (!a) return;
      const s = this.project({ x: a.x - a.dx / 2, y: a.y - a.dy / 2, z: a.z - a.dz / 2 }, camera, w, h), e = this.project({ x: a.x + a.dx / 2, y: a.y + a.dy / 2, z: a.z + a.dz / 2 }, camera, w, h);
      const dx = e[0] - s[0], dy = e[1] - s[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, q = Math.min(Math.max(w * 0.0062, 3.5), 9), hd = Math.min(q * 3.4, L * 0.6), P = (u, n) => `${(s[0] + ux * u - uy * n).toFixed(1)} ${(s[1] + uy * u + ux * n).toFixed(1)}`;
      p.setAttribute('d', `M${P(0, -q)}L${P(L - hd, -q)}L${P(L - hd, -q * 2.3)}L${P(L, 0)}L${P(L - hd, q * 2.3)}L${P(L - hd, q)}L${P(0, q)}Z`); lines.push([s[0], s[1], e[0], e[1]]);
    });
    return lines;
  }
}
