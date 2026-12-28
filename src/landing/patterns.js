/* USEF — generative line systems.
   Every pattern draws on its own <canvas>, reacts to the pointer,
   and only animates while it is on screen. No libraries. */

const TAU = Math.PI * 2;

/* ---------- Perlin noise (improved, 3D) ---------- */
const Perlin = (() => {
  const p = new Uint8Array(512);
  let seed = 20270109;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  const grad = (h, x, y, z) => {
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  };
  function noise(x, y, z) {
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx; y -= fy; z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    return lerp(
      lerp(lerp(grad(p[AA] & 15, x, y, z), grad(p[BA] & 15, x - 1, y, z), u),
           lerp(grad(p[AB] & 15, x, y - 1, z), grad(p[BB] & 15, x - 1, y - 1, z), u), v),
      lerp(lerp(grad(p[AA + 1] & 15, x, y, z - 1), grad(p[BA + 1] & 15, x - 1, y, z - 1), u),
           lerp(grad(p[AB + 1] & 15, x, y - 1, z - 1), grad(p[BB + 1] & 15, x - 1, y - 1, z - 1), u), v),
      w);
  }
  const fbm = (x, y, z) =>
    noise(x, y, z) * 0.62 + noise(x * 2.03, y * 2.03, z * 1.3) * 0.26 + noise(x * 4.1, y * 4.1, z * 1.7) * 0.12;
  return { noise, fbm };
})();

/* ---------- Base ---------- */
class Pattern {
  constructor(canvas, opts = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.o = Object.assign({ color: '#ffffff' }, opts);
    this.t = 0;
    this.ptr = { x: 0, y: 0, tx: 0, ty: 0, on: 0, target: 0 };
    this.resize();
  }
  resize() {
    const r = this.c.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.c.width = Math.round(this.w * dpr);
    this.c.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.init) this.init();
  }
  pointer(x, y, inside) {
    this.ptr.tx = x; this.ptr.ty = y; this.ptr.target = inside ? 1 : 0;
    if (inside && this.ptr.on < 0.01) { this.ptr.x = x; this.ptr.y = y; }
  }
  tickPointer(dt) {
    const k = 1 - Math.pow(0.0015, dt);
    const p = this.ptr;
    p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k; p.on += (p.target - p.on) * k * 0.6;
  }
  step(dt) { this.tickPointer(dt); this.frame(dt); }
}

/* ---------- 1. Topographic contours (hero, maths, prizes) ---------- */
class Contours extends Pattern {
  init() {
    this.cell = this.o.cell || (this.w < 700 ? 12 : 15);
    this.cols = Math.ceil(this.w / this.cell) + 2;
    this.rows = Math.ceil(this.h / this.cell) + 2;
    this.f = new Float32Array(this.cols * this.rows);
  }
  sample(x, y) {
    const sc = this.o.scale || 0.0021;
    let v = Perlin.fbm(x * sc, y * sc, this.t);
    const p = this.ptr, rad = this.o.radius || 170;
    if (p.on > 0.01) {
      const dx = x - p.x, dy = y - p.y;
      v += (this.o.lift ?? 0.5) * p.on * Math.exp(-(dx * dx + dy * dy) / (2 * rad * rad));
    }
    return v;
  }
  frame(dt) {
    this.t += dt * (this.o.speed ?? 0.045);
    const { ctx, cols, rows, cell, f } = this;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) f[j * cols + i] = this.sample(i * cell, j * cell);

    const step = this.o.step || 0.065;
    const paths = new Map();
    const T = [[], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]],
               [[3, 0]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], []];
    const pt = [0, 0];
    const edge = (e, l, x0, y0, a, b, c, d) => {
      switch (e) {
        case 0: pt[0] = x0 + cell * (l - a) / (b - a); pt[1] = y0; break;
        case 1: pt[0] = x0 + cell; pt[1] = y0 + cell * (l - b) / (c - b); break;
        case 2: pt[0] = x0 + cell * (l - d) / (c - d); pt[1] = y0 + cell; break;
        default: pt[0] = x0; pt[1] = y0 + cell * (l - a) / (d - a);
      }
    };
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = f[j * cols + i], b = f[j * cols + i + 1];
        const c = f[(j + 1) * cols + i + 1], d = f[(j + 1) * cols + i];
        const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
        const x0 = i * cell, y0 = j * cell;
        for (let k = Math.ceil(lo / step); k * step <= hi; k++) {
          const l = k * step;
          const idx = (a > l ? 8 : 0) | (b > l ? 4 : 0) | (c > l ? 2 : 0) | (d > l ? 1 : 0);
          const segs = T[idx];
          if (!segs.length) continue;
          let path = paths.get(k);
          if (!path) { path = new Path2D(); paths.set(k, path); }
          for (const [e1, e2] of segs) {
            edge(e1, l, x0, y0, a, b, c, d); path.moveTo(pt[0], pt[1]);
            edge(e2, l, x0, y0, a, b, c, d); path.lineTo(pt[0], pt[1]);
          }
        }
      }
    }
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.strokeStyle = this.o.color;
    for (const [k, path] of paths) {
      const major = ((k % 5) + 5) % 5 === 0;
      ctx.globalAlpha = major ? (this.o.majorAlpha ?? 0.6) : (this.o.minorAlpha ?? 0.22);
      ctx.lineWidth = major ? 1.15 : 0.7;
      ctx.stroke(path);
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- 2. Waves & orbits (physics / chemistry) ---------- */
class Waves extends Pattern {
  frame(dt) {
    this.t += dt;
    const { ctx, w, h, t } = this, p = this.ptr;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = ctx.fillStyle = this.o.color;
    const s1 = { x: w * 0.2, y: h * 0.62 };
    const s2 = { x: w * 0.38 + (p.x - w * 0.38) * p.on, y: h * 0.32 + (p.y - h * 0.32) * p.on };
    const gap = 24, maxR = Math.hypot(w, h) * 0.75;
    ctx.lineWidth = 0.8;
    for (const s of [s1, s2]) {
      for (let r = (t * 34) % gap; r < maxR; r += gap) {
        ctx.globalAlpha = 0.42 * (1 - r / maxR);
        ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, TAU); ctx.stroke();
      }
    }
    // atom
    const cx = w * 0.76, cy = h * 0.5, R = Math.min(w, h) * 0.3;
    for (let k = 0; k < 3; k++) {
      const ang = k * Math.PI / 3 + t * 0.06;
      ctx.globalAlpha = 0.75; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(cx, cy, R, R * 0.3, ang, 0, TAU); ctx.stroke();
      const th = t * (0.8 + k * 0.35) + k * 2;
      const ex = R * Math.cos(th), ey = R * 0.3 * Math.sin(th);
      const x = cx + ex * Math.cos(ang) - ey * Math.sin(ang);
      const y = cy + ex * Math.sin(ang) + ey * Math.cos(ang);
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(x, y, 4, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.25;
      ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 0.9;
    for (let k = 0; k < 7; k++) {
      const a = k * 2.4 + t * 0.4;
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 7, cy + Math.sin(a) * 7, 5, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- 3. Growing roots (biology / medicine) ---------- */
class Roots extends Pattern {
  init() { this.ctx.clearRect(0, 0, this.w, this.h); this.reset(); }
  reset() {
    this.tips = []; this.age = 0; this.fading = 0;
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++)
      this.tips.push({ x: this.w * (0.08 + 0.84 * (i + Math.random() * 0.6) / n), y: -4,
                       a: Math.PI / 2 + (Math.random() - 0.5) * 0.5, wd: 3.4 });
  }
  frame(dt) {
    const { ctx, w, h } = this, p = this.ptr;
    if (this.fading > 0) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 0.07; ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      this.fading -= dt;
      if (this.fading <= 0) { ctx.clearRect(0, 0, w, h); this.reset(); }
      return;
    }
    ctx.strokeStyle = ctx.fillStyle = this.o.color; ctx.lineCap = 'round';
    for (let s = 0; s < 3; s++) {
      const born = [];
      for (const tip of this.tips) {
        tip.a += (Math.random() - 0.5) * 0.32 + (Math.PI / 2 - tip.a) * 0.015;
        if (p.on > 0.1) {
          const want = Math.atan2(p.y - tip.y, p.x - tip.x);
          const d = Math.hypot(p.x - tip.x, p.y - tip.y);
          if (d < 260) tip.a += Math.sin(want - tip.a) * 0.06 * p.on;
        }
        const nx = tip.x + Math.cos(tip.a) * 2.2, ny = tip.y + Math.sin(tip.a) * 2.2;
        ctx.globalAlpha = 0.8; ctx.lineWidth = tip.wd;
        ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(nx, ny); ctx.stroke();
        tip.x = nx; tip.y = ny; tip.wd *= 0.9965;
        if (Math.random() < 0.004) { ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.arc(nx, ny, tip.wd + 1.5, 0, TAU); ctx.stroke(); }
        if (Math.random() < 0.013 && tip.wd > 0.45 && this.tips.length + born.length < 260)
          born.push({ x: nx, y: ny, a: tip.a + (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.5), wd: tip.wd * 0.72 });
        if (tip.wd < 0.3 || ny > h + 10 || nx < -10 || nx > w + 10) tip.dead = true;
      }
      this.tips = this.tips.filter(t => !t.dead).concat(born);
    }
    ctx.globalAlpha = 1;
    this.age += dt;
    if (!this.tips.length || this.age > 26) this.fading = 2.2;
  }
}

/* ---------- 4. Circuit traces (engineering / energy) ---------- */
class Circuits extends Pattern {
  init() {
    const g = this.g = this.w < 700 ? 18 : 22;
    const cols = Math.floor(this.w / g), rows = Math.floor(this.h / g);
    const used = new Set();
    const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    this.traces = [];
    const tries = Math.floor(cols * rows / 9);
    for (let n = 0; n < tries; n++) {
      let x = Math.floor(Math.random() * cols), y = Math.floor(Math.random() * rows);
      if (used.has(x + ',' + y)) continue;
      let d = Math.floor(Math.random() * 4) * 2;
      const path = [[x, y]]; used.add(x + ',' + y);
      const len = 5 + Math.floor(Math.random() * 22);
      for (let k = 0; k < len; k++) {
        if (Math.random() < 0.18) d = (d + (Math.random() < 0.5 ? 1 : 7)) % 8;
        const nx = x + dirs[d][0], ny = y + dirs[d][1];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || used.has(nx + ',' + ny)) break;
        x = nx; y = ny; used.add(x + ',' + y); path.push([x, y]);
      }
      if (path.length > 3) this.traces.push(path.map(([a, b]) => [a * g + g / 2, b * g + g / 2]));
    }
    this.pulses = Array.from({ length: Math.min(40, this.traces.length) }, () => this.newPulse());
  }
  newPulse() {
    const tr = this.traces[Math.floor(Math.random() * this.traces.length)];
    return { tr, pos: 0, v: 6 + Math.random() * 10 };
  }
  frame(dt) {
    const { ctx, w, h } = this, p = this.ptr;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = ctx.fillStyle = this.o.color; ctx.lineJoin = 'round';
    for (const tr of this.traces) {
      let near = 0;
      if (p.on > 0.05) {
        const d = Math.hypot(tr[0][0] - p.x, tr[0][1] - p.y);
        near = Math.max(0, 1 - d / 220) * p.on;
      }
      ctx.globalAlpha = 0.28 + near * 0.6; ctx.lineWidth = 1 + near;
      ctx.beginPath(); ctx.moveTo(tr[0][0], tr[0][1]);
      for (let i = 1; i < tr.length; i++) ctx.lineTo(tr[i][0], tr[i][1]);
      ctx.stroke();
      ctx.globalAlpha = 0.6;
      const e = tr[tr.length - 1];
      ctx.beginPath(); ctx.arc(e[0], e[1], 2.8, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.arc(tr[0][0], tr[0][1], 1.6, 0, TAU); ctx.fill();
    }
    for (let i = 0; i < this.pulses.length; i++) {
      const q = this.pulses[i];
      q.pos += q.v * dt;
      if (q.pos >= q.tr.length - 1) { this.pulses[i] = this.newPulse(); continue; }
      const k = Math.floor(q.pos), f = q.pos - k;
      const a = q.tr[k], b = q.tr[k + 1];
      const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
      ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.22; ctx.beginPath(); ctx.arc(x, y, 9, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- 5. Neural network (computer science / AI) ---------- */
class Neural extends Pattern {
  init() {
    const layers = this.w < 700 ? [3, 5, 6, 5, 2] : [4, 7, 9, 9, 6, 3];
    this.nodes = []; this.edges = []; this.pulses = [];
    const L = layers.length;
    layers.forEach((n, li) => {
      const x = this.w * (0.08 + 0.84 * li / (L - 1));
      for (let i = 0; i < n; i++) {
        const y = this.h * (0.14 + 0.72 * (i + 0.5) / n);
        this.nodes.push({ li, x, y, bx: x, by: y, ph: Math.random() * TAU, act: 0 });
      }
    });
    for (const a of this.nodes) for (const b of this.nodes)
      if (b.li === a.li + 1) {
        const wgt = Math.random() * 2 - 1;
        if (Math.abs(wgt) > 0.3) this.edges.push({ a, b, wgt });
      }
    this.out = new Map();
    for (const e of this.edges) { if (!this.out.has(e.a)) this.out.set(e.a, []); this.out.get(e.a).push(e); }
    this.timer = 0;
  }
  fire(node) {
    node.act = 1;
    for (const e of this.out.get(node) || [])
      if (Math.random() < 0.38 + Math.abs(e.wgt) * 0.2 && this.pulses.length < 160) this.pulses.push({ e, f: 0 });
  }
  frame(dt) {
    this.t += dt;
    const { ctx, w, h, t } = this, p = this.ptr;
    for (const n of this.nodes) {
      n.x = n.bx + Math.sin(t * 0.6 + n.ph) * 6; n.y = n.by + Math.cos(t * 0.5 + n.ph) * 6;
      n.act *= Math.pow(0.15, dt);
      if (p.on > 0.3 && Math.hypot(n.x - p.x, n.y - p.y) < 50 && n.act < 0.2) this.fire(n);
    }
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.7 + Math.random() * 0.6;
      const inputs = this.nodes.filter(n => n.li === 0);
      this.fire(inputs[Math.floor(Math.random() * inputs.length)]);
    }
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = ctx.fillStyle = this.o.color;
    ctx.lineWidth = 0.7;
    for (const e of this.edges) {
      ctx.globalAlpha = 0.07 + Math.abs(e.wgt) * 0.2 + Math.max(e.a.act, e.b.act) * 0.25;
      ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
    }
    this.pulses = this.pulses.filter(q => {
      q.f += dt * 1.6;
      if (q.f >= 1) { this.fire(q.e.b); return false; }
      const x = q.e.a.x + (q.e.b.x - q.e.a.x) * q.f, y = q.e.a.y + (q.e.b.y - q.e.a.y) * q.f;
      ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, 2.2, 0, TAU); ctx.fill();
      return true;
    });
    for (const n of this.nodes) {
      ctx.globalAlpha = 0.9; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(n.x, n.y, 5 + n.act * 4, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.15 + n.act * 0.85;
      ctx.beginPath(); ctx.arc(n.x, n.y, 3 + n.act * 2, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- 6. Flow field (social sciences / economics, final CTA) ---------- */
class Flow extends Pattern {
  init() {
    const n = Math.min(900, Math.floor(this.w * this.h / 2200));
    this.ps = Array.from({ length: n }, () => ({ x: Math.random() * this.w, y: Math.random() * this.h }));
    this.ctx.clearRect(0, 0, this.w, this.h);
  }
  frame(dt) {
    this.t += dt * 0.06;
    const { ctx, w, h } = this, p = this.ptr;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 0.045; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = this.o.color; ctx.lineWidth = 0.9; ctx.globalAlpha = 0.6;
    ctx.beginPath();
    const sp = Math.min(dt, 0.05) * 70;
    for (const q of this.ps) {
      let a = Perlin.noise(q.x * 0.0022, q.y * 0.0022, this.t) * TAU * 1.6;
      if (p.on > 0.05) {
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
        if (d < 200) a += (Math.atan2(dy, dx) + Math.PI / 2 - a) * (1 - d / 200) * p.on * 0.8;
      }
      const nx = q.x + Math.cos(a) * sp, ny = q.y + Math.sin(a) * sp;
      ctx.moveTo(q.x, q.y); ctx.lineTo(nx, ny);
      q.x = nx; q.y = ny;
      if (q.x < 0 || q.y < 0 || q.x > w || q.y > h || Math.random() < 0.003) {
        q.x = Math.random() * w; q.y = Math.random() * h;
      }
    }
    ctx.stroke(); ctx.globalAlpha = 1;
  }
}

/* ---------- 7. Halftone terrain (intro graphic) ---------- */
class Halftone extends Pattern {
  frame(dt) {
    this.t += dt * 0.12;
    const { ctx, w, h } = this, p = this.ptr;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = this.o.color;
    const s = w < 500 ? 8 : 10, cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.48;
    for (let y = s / 2; y < h; y += s) {
      for (let x = s / 2; x < w; x += s) {
        const d = Math.hypot(x - cx, y - cy) / R;
        if (d > 1.05) continue;
        let v = Perlin.fbm(x * 0.008, y * 0.008, this.t) + 0.15;
        v *= 1 - d * d;
        if (p.on > 0.05) {
          const pd = Math.hypot(x - p.x, y - p.y);
          v += Math.max(0, 1 - pd / 120) * 0.5 * p.on;
        }
        const r = Math.max(0, Math.min(1, v * 1.6)) * s * 0.55;
        if (r < 0.4) continue;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
    }
  }
}

/* ---------- Runner ---------- */
const Patterns = { Contours, Waves, Roots, Circuits, Neural, Flow, Halftone };

const Runner = (() => {
  const items = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last = 0;
  const io = new IntersectionObserver(es => es.forEach(e => {
    const it = items.find(i => i.canvas === e.target);
    if (!it) return;
    it.visible = e.isIntersecting;
    if (reduced && it.visible && !it.done) { it.done = true; settle(it.pat); }
  }), { rootMargin: '120px' });

  // Grow the pattern, then freeze it; stop before a growing pattern (roots) fades out and restarts.
  // Only roots and flow build their picture up from many frames. The others start from an empty canvas every time,
  // so only the last frame is drawn: drawing all 260 at once froze the page for seconds while it was opening.
  const nowhere = new Proxy(() => {}, { get: () => nowhere, apply: () => nowhere, set: () => true });
  const settle = pat => {
    if (pat instanceof Contours || pat instanceof Waves || pat instanceof Halftone) { pat.step(260 / 30); return; }
    const { ctx } = pat, builds = pat instanceof Roots || pat instanceof Flow;
    for (let i = 0; i < 260; i++) { pat.ctx = builds || i === 259 ? ctx : nowhere; pat.step(1 / 30); if (pat.fading > 0) break; }
  };
  function add(canvas, type, opts, host) {
    const pat = new Patterns[type](canvas, opts);
    const it = { canvas, pat, visible: false };
    items.push(it);
    if (opts && opts.static) {               // draw once, never animate, ignore the pointer
      pat.static = pat.paused = true; settle(pat);
      return pat;
    }
    io.observe(canvas);
    const h = host || canvas.parentElement;
    h.addEventListener('pointermove', e => {
      const r = canvas.getBoundingClientRect();
      pat.pointer(e.clientX - r.left, e.clientY - r.top, true);
    });
    h.addEventListener('pointerleave', () => pat.pointer(pat.ptr.tx, pat.ptr.ty, false));
    return pat;
  }
  function loop(ts) {
    const dt = Math.min((ts - last) / 1000 || 0.016, 0.05);
    last = ts;
    if (!reduced) for (const it of items) if (it.visible && !it.pat.paused) it.pat.step(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  let rt;
  addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => items.forEach(it => {
      it.pat.resize();
      if (it.pat.static || (reduced && it.done)) settle(it.pat);
    }), 150);
  });
  return { add };
})();

window.USEF = Object.assign(window.USEF || {}, { Runner, Perlin });
