import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';

/**
 * Ground-floor navigation grid built from Rapier queries.
 *  - floor height: downward ray per cell (solid) from just above ground-floor height
 *  - occupancy: cuboid (agent radius inflated) intersection at body height vs G.WORLD
 *  - clearance: chamfer distance transform (metres to nearest blocked cell) -> traversal cost
 *    (open street costs more, hugging cover costs less)
 *  - A*: octile, binary heap on typed arrays, generation stamps (no per-query clears / allocations)
 *  - smoothing: string pulling with grid line-of-sight (walkability + step-height continuity)
 *  - time-sliced request queue: requestPath(...) is served in update() within a ms budget
 */
const SQRT2 = Math.SQRT2;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

export class NavGrid {
  constructor(game, bounds, { cell = 0.5, radius = 0.3, maxStep = 0.27 } = {}) {
    this.game = game;
    this.cell = cell;
    this.radius = radius;
    this.maxStep = maxStep;
    this.min = new THREE.Vector2(bounds.min.x, bounds.min.z);
    this.nx = Math.max(2, Math.ceil((bounds.max.x - bounds.min.x) / cell));
    this.nz = Math.max(2, Math.ceil((bounds.max.z - bounds.min.z) / cell));
    // ground-floor reference: contract street level is y=0; elevated nav regions use their own min.y
    this.groundY = Math.max(0, bounds.min.y);
    const n = this.nx * this.nz;
    this.n = n;
    this.floor = new Float32Array(n);
    this.walk = new Uint8Array(n);
    this.clear = new Float32Array(n); // metres to nearest blocked cell
    this.cost = new Float32Array(n);
    // A* scratch
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.gen = 1;
    this.heapIdx = new Int32Array(n + 8);
    this.heapF = new Float32Array(n + 8);
    this.heapSize = 0;
    this.rawPath = new Int32Array(n);
    this.queue = [];
    this.budgetMs = 1.0;
    this.hWeight = 1.25; // weighted A*: slightly sub-optimal, far fewer expansions
    this.stats = { buildMs: 0, requests: 0, lastMs: 0, maxMs: 0, expanded: 0 };
    this.version = 0;
  }

  idx(ix, iz) { return iz * this.nx + ix; }
  cx(ix) { return this.min.x + (ix + 0.5) * this.cell; }
  cz(iz) { return this.min.y + (iz + 0.5) * this.cell; }
  ixOf(x) { return Math.floor((x - this.min.x) / this.cell); }
  izOf(z) { return Math.floor((z - this.min.y) / this.cell); }
  inside(ix, iz) { return ix >= 0 && iz >= 0 && ix < this.nx && iz < this.nz; }
  cellAt(x, z) { const ix = this.ixOf(x), iz = this.izOf(z); return this.inside(ix, iz) ? this.idx(ix, iz) : -1; }
  isWalkable(x, z) { const i = this.cellAt(x, z); return i >= 0 && this.walk[i] === 1; }
  floorAt(x, z, fallback = 0) { const i = this.cellAt(x, z); return i >= 0 && this.walk[i] ? this.floor[i] : fallback; }
  clearanceAt(x, z) { const i = this.cellAt(x, z); return i >= 0 ? this.clear[i] : 0; }

  /** (Re)build from physics. Requires the broad phase to be up to date (i.e. after a physics step). */
  build() {
    const t0 = performance.now();
    const { R, world } = this.game.physics;
    const { nx, nz, cell, floor, walk } = this;
    const grp = groups(G.ALL, G.WORLD);
    const flags = R.QueryFilterFlags.EXCLUDE_SENSORS;
    const bodyHalf = 0.72, bodyLift = 0.32; // test volume: floor+0.32 .. floor+1.76
    const shape = new R.Cuboid(this.radius, bodyHalf, this.radius);
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    const pos = { x: 0, y: 0, z: 0 };
    const top = this.groundY + 1.25, maxFloor = this.groundY + 0.6; // tables/crates (>0.6 m) are not floor
    const ray = new R.Ray({ x: 0, y: top, z: 0 }, { x: 0, y: -1, z: 0 });
    const span = 3.5;
    // pass 1: floor heights. Rays on a 1 m lattice (even cells) first; cells whose 4 lattice corners agree
    // are interpolated, the rest (kerbs, steps, props) get their own ray.
    const castFloor = (ix, iz) => {
      ray.origin.x = this.cx(ix); ray.origin.y = top; ray.origin.z = this.cz(iz);
      const hit = world.castRay(ray, span, true, flags, grp);
      return hit ? top - (hit.timeOfImpact ?? hit.toi) : -1e3;
    };
    let rays = 0;
    for (let iz = 0; iz < nz; iz += 2) for (let ix = 0; ix < nx; ix += 2) { floor[iz * nx + ix] = castFloor(ix, iz); rays++; }
    for (let iz = 0; iz < nz; iz++) {
      const z0 = iz & ~1, z1 = Math.min(z0 + 2, (nz - 1) & ~1);
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        if ((ix & 1) || (iz & 1)) {
          const x0 = ix & ~1, x1 = Math.min(x0 + 2, (nx - 1) & ~1);
          const a = floor[z0 * nx + x0], b = floor[z0 * nx + x1], c = floor[z1 * nx + x0], d = floor[z1 * nx + x1];
          const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
          if (hi - lo < 0.01 && lo > -100) floor[i] = a; else { floor[i] = castFloor(ix, iz); rays++; }
        }
      }
    }
    for (let i = 0; i < this.n; i++) {
      const fy = floor[i];
      walk[i] = fy < -100 || fy > maxFloor ? 0 : 2; // 2 = candidate, needs clearance test
      if (fy < -100) floor[i] = this.groundY;
    }
    this.stats.rays = rays;
    const tRays = performance.now() - t0;
    // pass 2: hierarchical clearance (4x4 block -> 2x2 -> cell): one free conservative box clears the whole block
    let queries = 0;
    const he = shape.halfExtents;
    const test = (ix0, iz0, size) => {
      let minF = 1e9, maxF = -1e9, any = false;
      for (let dz = 0; dz < size; dz++) for (let dx = 0; dx < size; dx++) {
        const jx = ix0 + dx, jz = iz0 + dz;
        if (jx >= nx || jz >= nz) continue;
        const j = jz * nx + jx;
        if (walk[j] !== 2) continue;
        any = true; const f = floor[j]; if (f < minF) minF = f; if (f > maxF) maxF = f;
      }
      if (!any) return;
      const n = Math.min(size, nx - ix0), m = Math.min(size, nz - iz0);
      he.x = (n - 1) * cell * 0.5 + this.radius; he.z = (m - 1) * cell * 0.5 + this.radius;
      he.y = (maxF - minF + bodyHalf * 2) * 0.5;
      pos.x = this.cx(ix0) + (n - 1) * cell * 0.5; pos.z = this.cz(iz0) + (m - 1) * cell * 0.5;
      pos.y = (minF + maxF) * 0.5 + bodyLift + bodyHalf;
      queries++;
      const free = world.intersectionWithShape(pos, rot, shape, flags, grp) == null;
      if (free) {
        for (let dz = 0; dz < m; dz++) for (let dx = 0; dx < n; dx++) { const j = (iz0 + dz) * nx + ix0 + dx; if (walk[j] === 2) walk[j] = 1; }
        return;
      }
      if (size === 1) { walk[iz0 * nx + ix0] = 0; return; }
      const h = size >> 1;
      test(ix0, iz0, h); test(ix0 + h, iz0, h); test(ix0, iz0 + h, h); test(ix0 + h, iz0 + h, h);
    };
    for (let iz = 0; iz < nz; iz += 4) for (let ix = 0; ix < nx; ix += 4) test(ix, iz, 4);
    this.stats.raysMs = tRays; this.stats.queries = queries;
    this._keepLargestComponent();
    this._distanceTransform();
    this._computeCost();
    this.stats.buildMs = performance.now() - t0;
    this.version++;
    return this.stats.buildMs;
  }

  /** Flood-fill (step-height aware) and drop small disconnected islands (e.g. ledges, sealed rooms). */
  _keepLargestComponent() {
    const { nx, nz, walk, floor } = this;
    const label = new Int32Array(this.n), stack = new Int32Array(this.n);
    const sizes = [0];
    let cur = 0;
    for (let s = 0; s < this.n; s++) {
      if (!walk[s] || label[s]) continue;
      cur++; let size = 0, sp = 0;
      stack[sp++] = s; label[s] = cur;
      while (sp) {
        const i = stack[--sp]; size++;
        const ix = i % nx, iz = (i / nx) | 0;
        for (let k = 0; k < 4; k++) {
          const jx = ix + DX[k], jz = iz + DZ[k];
          if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
          const j = jz * nx + jx;
          if (!walk[j] || label[j] || Math.abs(floor[j] - floor[i]) > this.maxStep) continue;
          label[j] = cur; stack[sp++] = j;
        }
      }
      sizes.push(size);
    }
    let best = 1;
    for (let c = 2; c <= cur; c++) if (sizes[c] > sizes[best]) best = c;
    this.components = cur;
    this.label = label; this.mainLabel = best;
    for (let i = 0; i < this.n; i++) if (walk[i] && label[i] !== best && sizes[label[i]] < 400) walk[i] = 0;
  }

  _distanceTransform() {
    const { nx, nz, walk, clear, cell } = this;
    const INF = 1e6, d1 = cell, d2 = cell * SQRT2;
    for (let i = 0; i < this.n; i++) clear[i] = walk[i] ? INF : 0;
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix; let v = clear[i]; if (v === 0) continue;
      if (ix > 0) v = Math.min(v, clear[i - 1] + d1);
      if (iz > 0) {
        v = Math.min(v, clear[i - nx] + d1);
        if (ix > 0) v = Math.min(v, clear[i - nx - 1] + d2);
        if (ix < nx - 1) v = Math.min(v, clear[i - nx + 1] + d2);
      }
      if (ix === 0 || iz === 0 || ix === nx - 1 || iz === nz - 1) v = Math.min(v, d1); // bounds are walls
      clear[i] = v;
    }
    for (let iz = nz - 1; iz >= 0; iz--) for (let ix = nx - 1; ix >= 0; ix--) {
      const i = iz * nx + ix; let v = clear[i]; if (v === 0) continue;
      if (ix < nx - 1) v = Math.min(v, clear[i + 1] + d1);
      if (iz < nz - 1) {
        v = Math.min(v, clear[i + nx] + d1);
        if (ix < nx - 1) v = Math.min(v, clear[i + nx + 1] + d2);
        if (ix > 0) v = Math.min(v, clear[i + nx - 1] + d2);
      }
      clear[i] = v;
    }
  }

  _computeCost() {
    const { clear, cost, walk } = this;
    for (let i = 0; i < this.n; i++) {
      if (!walk[i]) { cost[i] = 0; continue; }
      const c = clear[i];
      // hug cover (c ~0.5..1.5 m) cheap; wide-open street (> 3 m from anything) expensive; scraping walls slightly costly
      let k = 1;
      if (c < 0.45) k = 1.15;
      else if (c < 1.6) k = 0.85;
      else if (c > 3) k = 1 + Math.min(0.7, (c - 3) * 0.18);
      cost[i] = k;
    }
  }

  /** Nearest walkable cell index to (x,z) within maxR metres (spiral rings). -1 if none. */
  isMain(i) { return i >= 0 && this.walk[i] === 1 && (!this.label || this.label[i] === this.mainLabel); }
  nearestWalkable(x, z, maxR = 4, mainOnly = false) {
    let ix = this.ixOf(x), iz = this.izOf(z);
    ix = Math.min(this.nx - 1, Math.max(0, ix)); iz = Math.min(this.nz - 1, Math.max(0, iz));
    const ok = mainOnly ? (j) => this.isMain(j) : (j) => this.walk[j] === 1;
    if (ok(this.idx(ix, iz))) return this.idx(ix, iz);
    const rings = Math.ceil(maxR / this.cell);
    let best = -1, bestD = Infinity;
    for (let r = 1; r <= rings; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const jx = ix + dx, jz = iz + dz;
        if (!this.inside(jx, jz)) continue;
        const j = this.idx(jx, jz);
        if (!ok(j)) continue;
        const ddx = this.cx(jx) - x, ddz = this.cz(jz) - z, d = ddx * ddx + ddz * ddz;
        if (d < bestD) { bestD = d; best = j; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  // ---------- binary heap (min on f) ----------
  _hpush(i, f) {
    let k = this.heapSize++;
    const hi = this.heapIdx, hf = this.heapF;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hf[p] <= f) break;
      hi[k] = hi[p]; hf[k] = hf[p]; k = p;
    }
    hi[k] = i; hf[k] = f;
  }
  _hpop() {
    const hi = this.heapIdx, hf = this.heapF;
    const top = hi[0];
    const n = --this.heapSize;
    if (n > 0) {
      const li = hi[n], lf = hf[n];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        hi[k] = hi[c]; hf[k] = hf[c]; k = c;
      }
      hi[k] = li; hf[k] = lf;
    }
    return top;
  }

  /**
   * Synchronous A*. Writes smoothed waypoints (x,z pairs) into out (Float32Array) and returns count of points,
   * or 0 if no path. opts.bias: { px, pz, fx, fz, cos, weight, radius } -> extra cost for cells in the threat's
   * view cone (used for flanking); opts.maxExpand.
   */
  findPath(sx, sz, gx, gz, out, opts = {}) {
    const req = { sx, sz, gx, gz, out, opts, ms: 0 };
    this._active = null; // a sliced search in flight restarts (scratch arrays are shared)
    if (!this._begin(req)) { this._account(req); return 0; }
    this._run(req, Infinity);
    return this._finish(req);
  }

  /** Initialise a (resumable) search. Only one search may be in flight (shared scratch arrays). */
  _begin(req) {
    const t0 = performance.now();
    let s = this.nearestWalkable(req.sx, req.sz, 2.5); if (s < 0) s = this.nearestWalkable(req.sx, req.sz, 7);
    const goal = this.nearestWalkable(req.gx, req.gz, 3);
    req.start = s; req.goal = goal; req.found = false; req.expanded = 0; req.done = false;
    if (s < 0 || goal < 0) { req.done = true; req.ms += performance.now() - t0; return false; }
    if (++this.gen >= 0xffffffff) { this.gen = 1; this.stamp.fill(0); this.closed.fill(0); }
    req.gen = this.gen;
    this.heapSize = 0;
    this.g[s] = 0; this.parent[s] = -1; this.stamp[s] = req.gen;
    this._hpush(s, 0);
    req.ms += performance.now() - t0;
    return true;
  }

  /** Expand nodes until done or the deadline (performance.now() ms) passes. Returns true when finished. */
  _run(req, deadline) {
    const t0 = performance.now();
    const gen = req.gen, nx = this.nx, nz = this.nz, cell = this.cell, goal = req.goal;
    const { g, parent, stamp, closed, walk, floor, cost } = this;
    const gxI = goal % nx, gzI = (goal / nx) | 0;
    const bias = req.opts.bias, cor = req.opts.corridor;
    const maxExpand = req.opts.maxExpand ?? 24000;
    const hW = this.hWeight * cell, maxStep = this.maxStep;
    let expanded = req.expanded;
    while (this.heapSize > 0) {
      const cur = this._hpop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      if (cur === goal) { req.found = true; req.done = true; break; }
      if (++expanded > maxExpand) { req.done = true; break; }
      if ((expanded & 63) === 0 && performance.now() > deadline) break;
      const cxI = cur % nx, czI = (cur / nx) | 0, fh = floor[cur], gc = g[cur], cc = cost[cur];
      for (let k = 0; k < 8; k++) {
        const jx = cxI + DX[k], jz = czI + DZ[k];
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const j = jz * nx + jx;
        if (!walk[j] || closed[j] === gen) continue;
        if (Math.abs(floor[j] - fh) > maxStep) continue;
        if (k >= 4 && (!walk[czI * nx + jx] || !walk[jz * nx + cxI])) continue; // no corner cutting
        let step = (k >= 4 ? SQRT2 : 1) * cell * (cost[j] + cc) * 0.5;
        if (bias) step += this._biasCost(j, jx, jz, bias) * cell;
        if (cor && Math.abs(this.cx(jx) - cor.x) > cor.half) step += cell * cor.weight; // stay on the street
        const ng = gc + step;
        if (stamp[j] === gen && ng >= g[j]) continue;
        stamp[j] = gen; g[j] = ng; parent[j] = cur;
        const ddx = Math.abs(jx - gxI), ddz = Math.abs(jz - gzI);
        this._hpush(j, ng + (ddx + ddz + (SQRT2 - 2) * (ddx < ddz ? ddx : ddz)) * hW);
      }
    }
    if (this.heapSize === 0) req.done = true;
    req.expanded = expanded;
    req.ms += performance.now() - t0;
    return req.done;
  }

  _finish(req) {
    const t0 = performance.now();
    let count = 0;
    this.stats.expanded = req.expanded;
    if (req.found) {
      let n = 0;
      for (let c = req.goal; c !== -1; c = this.parent[c]) this.rawPath[n++] = c;
      for (let a = 0, b = n - 1; a < b; a++, b--) { const t = this.rawPath[a]; this.rawPath[a] = this.rawPath[b]; this.rawPath[b] = t; }
      const ts = performance.now();
      count = this._smooth(n, req.sx, req.sz, req.gx, req.gz, req.goal, req.out, req.opts);
      this.stats.smoothMs = performance.now() - ts;
    }
    req.ms += performance.now() - t0;
    this._account(req);
    return count;
  }

  _account(req) {
    this.stats.requests++; this.stats.lastMs = req.ms; this.stats.maxMs = Math.max(this.stats.maxMs, req.ms);
  }

  _biasCost(j, jx, jz, b) {
    // b: threat position (px,pz), facing (fx,fz), cos half-angle, weight, radius
    const x = this.cx(jx) - b.px, z = this.cz(jz) - b.pz;
    const d2 = x * x + z * z;
    if (d2 > b.radius * b.radius) return 0;
    const d = Math.sqrt(d2) + 1e-3;
    const dot = (x * b.fx + z * b.fz) / d;
    if (dot < b.cos) return 0;
    // exposure decreases near cover (clearance small) and with distance
    const c = this.clear[j];
    const cover = c < 1.2 ? 0.35 : 1;
    return b.weight * cover * (1 - d / b.radius) * ((dot - b.cos) / (1 - b.cos) * 0.6 + 0.4);
  }

  /** Grid line-of-walk between two world points: all sampled cells walkable & height-continuous. */
  walkLine(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    let prevH = this.floorAt(ax, az, NaN);
    // sample also with a lateral offset so the agent's body clears corners
    const ox = len > 1e-4 ? (-dz / len) * this.cell * 0.3 : 0, oz = len > 1e-4 ? (dx / len) * this.cell * 0.3 : 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = ax + dx * t, z = az + dz * t;
      const c = this.cellAt(x, z);
      if (c < 0 || !this.walk[c]) return false;
      const c1 = this.cellAt(x + ox, z + oz), c2 = this.cellAt(x - ox, z - oz);
      if (c1 < 0 || !this.walk[c1] || c2 < 0 || !this.walk[c2]) return false;
      const h = this.floor[c];
      if (!Number.isNaN(prevH) && Math.abs(h - prevH) > this.maxStep) return false;
      prevH = h;
    }
    return true;
  }

  _smooth(n, sx, sz, gx, gz, goal, out, opts) {
    const raw = this.rawPath, nx = this.nx;
    const maxPts = (out.length >> 1) - 1;
    // final goal point: requested point if it is itself walkable, otherwise goal cell center
    const goalCx = this.cx(goal % nx), goalCz = this.cz((goal / nx) | 0);
    const gIn = this.cellAt(gx, gz) === goal;
    const fx = gIn ? gx : goalCx, fz = gIn ? gz : goalCz;
    let count = 0;
    let ax = sx, az = sz;
    if (this.cellAt(sx, sz) < 0 || !this.walk[this.cellAt(sx, sz)]) { ax = this.cx(raw[0] % nx); az = this.cz((raw[0] / nx) | 0); out[0] = ax; out[1] = az; count = 1; }
    let i = 0;
    const highCost = !!opts.bias; // keep detail on biased paths (don't string-pull across exposed cells)
    const px = (j) => (j === n - 1 ? fx : this.cx(raw[j] % nx));
    const pz = (j) => (j === n - 1 ? fz : this.cz((raw[j] / nx) | 0));
    const win = highCost ? 10 : 40; // bounded probe window keeps smoothing O(n log w)
    while (i < n - 1 && count < maxPts) {
      // exponential probe then binary search for the furthest directly-walkable raw cell
      let ok = i, step = 1, bad = -1;
      for (;;) {
        const j = Math.min(n - 1, i + step, i + win);
        if (j <= ok) break;
        if (this.walkLine(ax, az, px(j), pz(j))) { ok = j; if (j === n - 1 || j === i + win) break; step *= 2; }
        else { bad = j; break; }
      }
      if (bad > 0) {
        let lo = ok, hi = bad;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.walkLine(ax, az, px(mid), pz(mid))) lo = mid; else hi = mid; }
        ok = lo;
      }
      if (ok <= i) ok = i + 1;
      ax = px(ok); az = pz(ok);
      out[count * 2] = ax; out[count * 2 + 1] = az; count++;
      i = ok;
    }
    if (count === 0) { out[0] = fx; out[1] = fz; count = 1; }
    return count;
  }

  /** Queue a path request; cb(count) called later with points written into out. Returns a handle object. */
  requestPath(sx, sz, gx, gz, out, cb, opts = {}) {
    const req = { sx, sz, gx, gz, out, cb, opts, cancelled: false };
    this.queue.push(req);
    return req;
  }

  /** Serve queued requests within the time budget (always at least one). */
  update() {
    if (!this.queue.length) return;
    const t0 = performance.now(), deadline = t0 + this.budgetMs;
    let frameMs = 0;
    while (this.queue.length) {
      const r = this.queue[0];
      if (r.cancelled) { this.queue.shift(); if (r === this._active) this._active = null; continue; }
      if (this._active !== r) {
        if (performance.now() > deadline - this.budgetMs * 0.4) break; // don't start a new search on fumes
        this._active = r;
        r.ms = 0;
        if (!this._begin(r)) { this.queue.shift(); this._active = null; this._account(r); r.cb(0); continue; }
      }
      if (!this._run(r, deadline)) break; // resume next frame
      this.queue.shift(); this._active = null;
      r.cb(this._finish(r));
    }
    this.stats.frameMs = performance.now() - t0;
    if (this.stats.frameMs > (this.stats.frameMax ?? 0)) this.stats.frameMax = this.stats.frameMs;
  }

  /** Random walkable point within radius of (x,z); returns true and writes into outV3. */
  randomPoint(x, z, radius, rng, outV3, tries = 12) {
    for (let t = 0; t < tries; t++) {
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * radius;
      const i = this.cellAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
      if (i >= 0 && this.walk[i] && this.clear[i] > 0.6) {
        outV3.set(this.cx(i % this.nx), this.floor[i], this.cz((i / this.nx) | 0));
        return true;
      }
    }
    return false;
  }
}
