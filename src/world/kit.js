import * as THREE from 'three';
import { StaticBatcher, worldUV } from '../core/geom.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Shared low-level map building kit: batched static geometry, colliders (with a JS-side AABB registry used for
// cover-point validation / surface queries), face-local frames for facades, clutter chunks with distance culling.

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
/** Build-time detail tier: ultra adds facade damage, wet ground, vehicle interiors etc. (set by buildMap from perf.quality). */
export const Q = { ultra: false };
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** Material key for StaticBatcher: "name" or "name|{json}" */
export function mk(name, opts) { return opts ? `${name}|${JSON.stringify(opts)}` : name; }

export function compose(pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], order = 'YXZ') {
  _e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, order);
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(pos[0], pos[1], pos[2]), _q, _s.set(scale[0], scale[1], scale[2]));
}

/**
 * A planar frame on a wall: u along the wall, v up, w outward (normal). Right-handed: T = Y x N.
 * origin is the world point at u=0,v=0,w=0.
 */
export class Face {
  constructor(origin, normal) {
    this.o = origin.clone(); this.n = normal.clone().normalize();
    this.y = new THREE.Vector3(0, 1, 0);
    this.t = new THREE.Vector3().crossVectors(this.y, this.n).normalize();
    this.M = new THREE.Matrix4().makeBasis(this.t, this.y, this.n).setPosition(this.o);
    this.yaw = Math.atan2(this.n.x, this.n.z); // rotation turning local +Z into n
  }
  /** Face on plane axis=coord (axis 'x' or 'z'), normal sign, spanning [a,b] along the other axis. u runs 0..|b-a| */
  static span(axis, coord, nsign, a, b, y0 = 0) {
    const n = axis === 'x' ? new THREE.Vector3(nsign, 0, 0) : new THREE.Vector3(0, 0, nsign);
    const t = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n);
    // choose origin at the end where u increases toward the other end
    const other = axis === 'x' ? 'z' : 'x';
    const startAtA = t[other] > 0;
    const o = new THREE.Vector3(); o[axis] = coord; o[other] = startAtA ? a : b; o.y = y0;
    const f = new Face(o, n); f.len = Math.abs(b - a); return f;
  }
  p(u, v, w, out = new THREE.Vector3()) {
    return out.copy(this.o).addScaledVector(this.t, u).addScaledVector(this.y, v).addScaledVector(this.n, w);
  }
  /** matrix for local transform (pos/rot/scale in face space) */
  mat(pos, rot, scale) { return new THREE.Matrix4().multiplyMatrices(this.M, compose(pos, rot, scale)); }
}

export class Kit {
  constructor(game, rng) {
    this.game = game; this.rng = rng; this.physics = game.physics;
    this.main = new StaticBatcher();
    this.chunks = new Map();          // clutter (distance culled), key -> {batcher, z0, z1}
    this.boxes = [];                  // collider AABB registry { min, max, meta }
    this.coverObjs = [];              // { cx, cz, hx, hz, yaw, h, gy, sides? }
    this.instanced = new Map();       // key -> { geometry, material, matrices[], shadow }
    this.extra = [];                  // ready THREE objects to add
    this.own = new Map();             // own (non-contract) material -> { geos, shadow }
    this.stats = { geos: 0, colliders: 0 };
    this.marks = [];                  // facade features (windows, AC units) for weathering decals
  }

  /** Add geometry with transform matrix. opts: { shadow, receive, uv:'world'|'keep', chunk } */
  geo(g, key, matrix, { shadow = true, receive = true, uv = 'world', chunk = null } = {}) {
    const geom = g.index ? g.toNonIndexed() : g.clone();
    if (matrix) geom.applyMatrix4(matrix);
    if (uv === 'world') worldUV(geom);
    const target = chunk != null ? this._chunk(chunk) : this.main;
    target.add(geom, null, key, { castShadow: shadow, receiveShadow: receive });
    this.stats.geos++;
    return geom;
  }

  /** Geometry with a map-owned material (signs atlas, emissive bulbs). Keeps its own UVs. */
  ownGeo(g, material, matrix, { shadow = false } = {}) {
    const geom = g.index ? g.toNonIndexed() : g.clone();
    if (matrix) geom.applyMatrix4(matrix);
    for (const k of Object.keys(geom.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geom.deleteAttribute(k);
    const k = material.uuid + (shadow ? 's' : '');
    if (!this.own.has(k)) this.own.set(k, { material, geos: [], shadow });
    this.own.get(k).geos.push(geom);
  }

  /** Axis-aligned-ish box by centre & size (with optional yaw / full euler). opts.col = meta to add collider. */
  box(cx, cy, cz, w, h, d, key, opts = {}) {
    const rot = opts.rot ?? [0, opts.rotY ?? 0, 0];
    this.geo(UNIT_BOX, key, compose([cx, cy, cz], rot, [w, h, d]), opts);
    if (opts.col) this.collider(cx, cy, cz, w / 2, h / 2, d / 2, opts.col, opts.rotY ?? 0);
  }
  /** Box between two corners (axis aligned). */
  boxMinMax(x0, y0, z0, x1, y1, z1, key, opts = {}) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1), az = Math.min(z0, z1), bz = Math.max(z0, z1);
    if (bx - ax < 1e-4 || by - ay < 1e-4 || bz - az < 1e-4) return;
    this.box((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, bx - ax, by - ay, bz - az, key, opts);
  }
  /** Box in face-local coords (u0..u1, v0..v1, w0..w1). */
  fbox(face, u0, u1, v0, v1, w0, w1, key, opts = {}) {
    if (Math.abs(u1 - u0) < 1e-4 || Math.abs(v1 - v0) < 1e-4 || Math.abs(w1 - w0) < 1e-4) return;
    face.p(u0, v0, w0, _a); face.p(u1, v1, w1, _b);
    this.boxMinMax(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, key, opts);
  }
  /** Arbitrary geometry in face space */
  fgeo(face, g, key, pos, rot, scale, opts) { return this.geo(g, key, face.mat(pos, rot, scale), opts); }

  collider(cx, cy, cz, hx, hy, hz, meta, rotY = 0) {
    const c = this.physics.addStaticBox({ x: cx, y: cy, z: cz }, { x: hx, y: hy, z: hz }, meta, rotY ? rotY : null);
    const ca = Math.abs(Math.cos(rotY)), sa = Math.abs(Math.sin(rotY));
    const ex = hx * ca + hz * sa, ez = hx * sa + hz * ca;
    this.boxes.push({ min: new THREE.Vector3(cx - ex, cy - hy, cz - ez), max: new THREE.Vector3(cx + ex, cy + hy, cz + ez), meta, rotY, c: new THREE.Vector3(cx, cy, cz), h: new THREE.Vector3(hx, hy, hz) });
    this.stats.colliders++;
    return c;
  }
  colMinMax(x0, y0, z0, x1, y1, z1, meta) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1), az = Math.min(z0, z1), bz = Math.max(z0, z1);
    return this.collider((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, (bx - ax) / 2, (by - ay) / 2, (bz - az) / 2, meta);
  }
  fcol(face, u0, u1, v0, v1, w0, w1, meta) {
    face.p(u0, v0, w0, _a); face.p(u1, v1, w1, _b);
    return this.colMinMax(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, meta);
  }

  /** Register a cover object footprint (yawed rectangle) for cover point generation. */
  coverObj(cx, cz, hx, hz, yaw, height, gy = 0, opts = {}) {
    this.coverObjs.push({ cx, cz, hx, hz, yaw, h: height, gy, ...opts });
  }

  /** Instanced prop: register a shared geometry + material key, add matrices. */
  inst(name, geometry, key, matrix, { shadow = true, chunk = null } = {}) {
    const k = `${name}@${chunk ?? 'all'}`;
    if (!this.instanced.has(k)) this.instanced.set(k, { geometry, key, matrices: [], shadow, chunk });
    this.instanced.get(k).matrices.push(matrix.clone());
  }

  _chunk(c) {
    if (!this.chunks.has(c)) this.chunks.set(c, new StaticBatcher());
    return this.chunks.get(c);
  }
  static PIN = [0x6a8a36, 0x55722c, 0xa08a62, 0x8c7652, 0x1a1815];
  static chunkOf(z) { return Math.max(0, Math.min(5, Math.floor((z + 66) / 22))); }
  static chunkRange(c) { return [-66 + c * 22, -66 + (c + 1) * 22]; }

  /**
   * Draw-call consolidation: per base material, cluster tint colours into a capped palette (weighted farthest-point
   * sampling keeps distinct hues), and fold non-shadow buckets into the shadow-casting bucket of the same material
   * (except ground-only materials). Turns ~230 material keys into ~70.
   */
  _consolidate(batcher, { chunk = false } = {}) {
    const CAP = { plaster_painted: 10, plaster: 4, concrete: 4, metal_painted: 8, fabric: 4, plastic: 3, wood: 3, cardboard: 2, dirt: 3, asphalt: 2, tile: 2, metal: 2, cobble: 2, sand: 2, rooftile: 2, awning: 6 };
    const GROUND = new Set(['asphalt', 'sidewalk', 'tile', 'cobble', 'sand']);
    const groups = new Map(); // base -> [{bucket, color, n}]
    const TINT = new Set(['plaster_painted', 'metal_painted', 'fabric', 'plastic', 'skin', 'cloth_uniform', 'gear', 'awning']);
    for (const b of batcher.buckets.values()) {
      const [name, json] = b.materialKey.split('|'); const o = json ? JSON.parse(json) : {};
      if (!TINT.has(name)) delete o.color; // only mask materials honour tint (FX contract)
      const base = name + (o.variant != null ? '#v' + o.variant : '');
      const n = b.geos.reduce((a, g) => a + g.attributes.position.count, 0);
      if (!groups.has(base)) groups.set(base, { name, variant: o.variant, items: [] });
      groups.get(base).items.push({ b, color: o.color ?? null, n });
    }
    const out = new Map();
    const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
    const dist = (a, b) => { const x = rgb(a), y = rgb(b); return 0.3 * (x[0] - y[0]) ** 2 + 0.59 * (x[1] - y[1]) ** 2 + 0.11 * (x[2] - y[2]) ** 2; };
    for (const [, g] of groups) {
      const cap = chunk ? Math.max(2, Math.ceil((CAP[g.name] ?? 2) / 4)) : (CAP[g.name] ?? 2);
      const colors = new Map(); // color -> weight
      for (const it of g.items) colors.set(it.color, (colors.get(it.color) ?? 0) + it.n);
      const list = [...colors.keys()];
      const centers = [];
      if (list.includes(null)) centers.push(null);
      for (const p of Kit.PIN) if (colors.has(p) && centers.length < cap) centers.push(p); // guaranteed hues (foliage, burlap)
      const tinted = list.filter((c) => c !== null).sort((a, b) => colors.get(b) - colors.get(a));
      if (tinted.length && centers.length < cap) centers.push(tinted[0]);
      while (centers.length < Math.min(cap, list.length)) {
        let best = null, bd = -1;
        for (const c of tinted) { if (centers.includes(c)) continue; let d = Infinity; for (const k of centers) if (k !== null) d = Math.min(d, dist(c, k)); const score = d * Math.sqrt(colors.get(c)); if (score > bd) { bd = score; best = c; } }
        if (best === null) break; centers.push(best);
      }
      const snap = (c) => { if (c === null) return centers.includes(null) ? null : centers[0]; let best = centers[0], bd = Infinity; for (const k of centers) { if (k === null) continue; const d = dist(c, k); if (d < bd) { bd = d; best = k; } } return best; };
      for (const it of g.items) {
        const c = snap(it.color);
        const opts = {}; if (c !== null) opts.color = c; if (g.variant != null) opts.variant = g.variant;
        const key = Object.keys(opts).length ? `${g.name}|${JSON.stringify(opts)}` : g.name;
        const cast = GROUND.has(g.name) || chunk || (!it.b.castShadow && it.n > 4000) ? it.b.castShadow : true;
        const k = `${key}#${cast ? 1 : 0}`;
        if (!out.has(k)) out.set(k, { materialKey: key, castShadow: cast, receiveShadow: true, geos: [] });
        out.get(k).geos.push(...it.b.geos);
      }
    }
    batcher.buckets = out;
  }

  build(scene) {
    const mats = this.game.materials;
    this._consolidate(this.main);
    for (const b of this.chunks.values()) this._consolidate(b, { chunk: true });
    const root = new THREE.Group(); root.name = 'map';
    const main = this.main.build(mats); root.add(main);
    const chunkGroups = [];
    for (const [c, b] of this.chunks) {
      const g = b.build(mats); g.name = 'clutter-' + c;
      for (const m of g.children) { m.castShadow = false; }
      const [z0, z1] = Kit.chunkRange(c); g.userData.z0 = z0; g.userData.z1 = z1;
      chunkGroups.push(g); root.add(g);
    }
    for (const it of this.instanced.values()) {
      const [name, json] = it.key.split('|');
      const im = new THREE.InstancedMesh(it.geometry, mats.get(name, json ? JSON.parse(json) : {}), it.matrices.length);
      it.matrices.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true; im.castShadow = it.shadow; im.receiveShadow = true;
      im.computeBoundingSphere(); im.matrixAutoUpdate = false; im.updateMatrix();
      im.name = 'inst:' + it.key;
      if (it.chunk != null) {
        const [z0, z1] = Kit.chunkRange(it.chunk); im.userData.z0 = z0; im.userData.z1 = z1; chunkGroups.push(im);
      }
      root.add(im);
    }
    for (const o of this.own.values()) {
      const merged = mergeGeometries(o.geos, false); if (!merged) continue;
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, o.material); m.castShadow = o.shadow; m.receiveShadow = true;
      m.matrixAutoUpdate = false; m.name = 'own:' + (o.material.name || ''); root.add(m);
    }
    for (const o of this.extra) root.add(o);
    scene.add(root);
    return { root, chunkGroups };
  }
}

/** Solid wall with rectangular openings, in face space. openings: [{u0,u1,v0,v1}] (non-overlapping). Emits boxes. */
export function wallWithOpenings(kit, face, u0, u1, v0, v1, w0, w1, openings, key, opts = {}) {
  const cuts = new Set([u0, u1]);
  for (const o of openings) { if (o.u0 > u0 && o.u0 < u1) cuts.add(o.u0); if (o.u1 > u0 && o.u1 < u1) cuts.add(o.u1); }
  const us = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i < us.length - 1; i++) {
    const a = us[i], b = us[i + 1], mid = (a + b) / 2;
    const holes = openings.filter((o) => o.u0 < mid && o.u1 > mid).sort((x, y) => x.v0 - y.v0);
    let v = v0;
    for (const h of holes) {
      if (h.v0 > v) kit.fbox(face, a, b, v, Math.min(h.v0, v1), w0, w1, key, opts);
      v = Math.max(v, h.v1);
    }
    if (v < v1) kit.fbox(face, a, b, v, v1, w0, w1, key, opts);
  }
}
