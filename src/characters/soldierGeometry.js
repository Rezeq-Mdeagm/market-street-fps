import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { B, REST, DIM } from './rig.js';
import { SCHEMES } from './soldierMaterial.js';
import { makeRng } from '../core/rng.js';

// Procedural modern-combatant mesh: a single skinned geometry (rigid segments with blended joints) authored in
// bone-local space, baked into rest pose. Two LODs, cached per variant (variants share geometry across instances).

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _ZERO = new THREE.Vector3();
const _n3 = new THREE.Matrix3(), _c = new THREE.Color(), _dust = new THREE.Color(0x6e604c);

class SkinBuilder {
  constructor(lod) {
    this.lod = lod;
    this.pos = []; this.nor = []; this.col = []; this.si = []; this.sw = []; this.mat = []; this.idx = [];
  }
  /**
   * geo: BufferGeometry in piece space. o: { bone, p, r, s, col, camo, rough, fab, blend:[{bone, axis:[x,y,z], at, w}], detail }
   */
  add(geo, o) {
    if (o.detail && this.lod > 0) { geo.dispose(); return; }
    _e.set(...(o.r ?? [0, 0, 0]));
    _q.setFromEuler(_e);
    _m.compose(_p.set(...(o.p ?? [0, 0, 0])), _q, _s.set(...(o.s ?? [1, 1, 1])));
    geo.applyMatrix4(_m);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    const base = this.pos.length / 3;
    const rest = o.rest ? _ZERO : REST[o.bone];
    _c.set(o.col ?? 0xffffff);
    let camo = o.camo ?? 0, rough = o.rough ?? 0.85, fab = o.fab ?? 0;
    const baseCamo = camo, baseRough = rough, baseFab = fab;
    const blends = o.blend ?? [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      let nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
      const wy = y + rest.y;
      this.pos.push(x + rest.x, wy, z + rest.z);
      this.nor.push(nx, ny, nz);
      // baked shading: soft downward-facing occlusion + dust/grime toward the boots
      if (o.colFn) {
        const cf = o.colFn(x, y, z);
        if (cf) { _c.set(cf.col); camo = cf.camo ?? 0; rough = cf.rough ?? baseRough; fab = cf.fab ?? baseFab; }
        else { _c.set(o.col ?? 0xffffff); camo = baseCamo; rough = baseRough; fab = baseFab; }
      }
      let ao = 0.8 + 0.2 * (ny * 0.5 + 0.5);
      if (o.ao != null) ao *= o.ao;
      let r = _c.r * ao, g = _c.g * ao, b = _c.b * ao;
      const dust = Math.max(0, 1 - wy / 0.5) * 0.35 * (o.noDust ? 0 : 1);
      r += (_dust.r - r) * dust; g += (_dust.g - g) * dust; b += (_dust.b - b) * dust;
      this.col.push(r, g, b);
      // skin weights (rigid + blended joints)
      if (o.wfn) {
        const ws = o.wfn(x, y, z);
        for (let k = 0; k < 4; k++) { this.si.push(ws[k] ? ws[k][0] : 0); }
        for (let k = 0; k < 4; k++) { this.sw.push(ws[k] ? ws[k][1] : 0); }
        this.mat.push(camo, rough, fab);
        continue;
      }
      let w2 = 0, b2 = 0;
      for (const bl of blends) {
        const s = x * bl.axis[0] + y * bl.axis[1] + z * bl.axis[2] - bl.at;
        const w = THREE.MathUtils.clamp(0.5 + 0.5 * s / bl.w, 0, 1);
        if (w > w2) { w2 = w; b2 = bl.bone; }
      }
      this.si.push(o.bone, b2, 0, 0);
      this.sw.push(1 - w2, w2, 0, 0);
      this.mat.push(camo, rough, fab);
    }
    if (geo.index) { const ix = geo.index.array; for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]); }
    else for (let i = 0; i < pos.count; i++) this.idx.push(base + i);
    geo.dispose();
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 3));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.25);
    return g;
  }
}

// ---------------------------------------------------------------------------------------- shape helpers
const V2 = (x, y) => new THREE.Vector2(x, y);
function lathe(profile, seg) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => V2(Math.max(r, 0.0005), y)), seg);
  g.deleteAttribute('uv');
  return g;
}
function rbox(w, h, d, r, seg) {
  const g = new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  g.deleteAttribute('uv');
  return g;
}
function ell(rx, ry, rz, ws, hs) { const g = new THREE.SphereGeometry(1, ws, hs); g.scale(rx, ry, rz); g.deleteAttribute('uv'); return g; }
function cyl(rt, rb, h, seg, open = false) { const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open); g.deleteAttribute('uv'); return g; }
function torus(R, r, rs, ts, arc = Math.PI * 2) { const g = new THREE.TorusGeometry(R, r, rs, ts, arc); g.deleteAttribute('uv'); return g; }
/** Partial cylinder band (for eyewear / visors): radius R, height h, arc centred on −Z. */
function band(R, h, arc, seg) {
  const g = new THREE.CylinderGeometry(R, R, h, seg, 1, true, Math.PI - arc / 2, arc);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Continuous tube along Y in rest space: rings [y, rx, rz, cz, cx?]; ends closed with poles. No seam duplicates
 * (no UVs needed), so normals are smooth all the way round.
 */
function sweep(rings, radial, cx0 = 0) {
  const pos = [], idx = [];
  const n = rings.length;
  pos.push(cx0 + (rings[0][4] ?? 0), rings[0][0] - 0.004, rings[0][3] ?? 0);
  for (const [y, rx, rz, cz = 0, cx = 0] of rings) {
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      pos.push(cx0 + cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz);
    }
  }
  const last = rings[n - 1];
  pos.push(cx0 + (last[4] ?? 0), last[0] + Math.sign(last[0] - rings[0][0]) * 0.004, last[3] ?? 0);
  const ring = (i, j) => 1 + i * radial + ((j + radial) % radial);
  const down = rings[n - 1][0] < rings[0][0];
  for (let j = 0; j < radial; j++) down ? idx.push(0, ring(0, j + 1), ring(0, j)) : idx.push(0, ring(0, j), ring(0, j + 1));
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = ring(i, j), b = ring(i, j + 1), c = ring(i + 1, j), d = ring(i + 1, j + 1);
    if (down) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const top = pos.length / 3 - 1;
  for (let j = 0; j < radial; j++) down ? idx.push(top, ring(n - 1, j), ring(n - 1, j + 1)) : idx.push(top, ring(n - 1, j + 1), ring(n - 1, j));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const smoothstep = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Smooth partition-of-unity weights along a vertical bone chain. bones top->bottom, joints [{y, w}] between them. */
function chainWeights(bones, joints) {
  return (x, y) => {
    const S = joints.map((j) => smoothstep(j.y + j.w, j.y - j.w, y)); // fraction "below" each joint
    const out = [];
    for (let i = 0; i < bones.length; i++) {
      const above = i === 0 ? 1 : S[i - 1], below = i === bones.length - 1 ? 0 : S[i];
      const w = Math.max(0, above - below);
      if (w > 1e-3) out.push([bones[i], w]);
    }
    out.sort((a, b) => b[1] - a[1]);
    const o = out.slice(0, 4); const t = o.reduce((a, b) => a + b[1], 0) || 1;
    for (const e of o) e[1] /= t;
    return o;
  };
}

const cache = new Map();

/** Returns { lod0, lod1 } skinned geometries for a variant (cached). */
export function soldierGeometry(variant, ultra = false) {
  const key = variant + (ultra ? ':u' : '');
  if (cache.has(key)) return cache.get(key);
  const out = { lod0: buildSoldier(variant, 0, ultra), lod1: buildSoldier(variant, 1, false) };
  cache.set(key, out);
  return out;
}

const SKIN_TONES = [0xc8a084, 0xb28466, 0x9a6b4f, 0x7a5038, 0xd7b195, 0x8e6248];

function buildSoldier(variant, lod, ultra = false) {
  const sc = SCHEMES[variant % SCHEMES.length];
  const set = Math.floor(variant / SCHEMES.length) % 2;
  const rng = makeRng(9001 + variant * 7919);
  const skin = SKIN_TONES[(variant * 5 + 1) % SKIN_TONES.length];
  const S = new SkinBuilder(lod);
  const L = lod === 0;
  const seg = ultra ? 26 : L ? 18 : 10, segS = ultra ? 16 : L ? 12 : 7, rs = ultra ? 4 : L ? 3 : 2;
  const camoF = (o) => ({ col: 0xffffff, camo: 1, rough: 0.9, fab: 1, ...o });
  const gearF = (o) => ({ col: sc.gear, rough: 0.82, fab: 0.65, ...o });
  const gear2F = (o) => ({ col: sc.gear2, rough: 0.8, fab: 0.6, ...o });
  const darkF = (o) => ({ col: 0x1b1c1d, rough: 0.45, fab: 0, ...o });
  const hasBalaclava = set === 0 ? true : rng() < 0.3;
  const hasNvg = set === 0;
  const hasPack = set === 1 || rng() < 0.35;
  const hasShemagh = set === 1;
  const hasElbowPads = set === 1;
  const helmetCamo = sc.name === 'blackops' ? 0.5 : 0.75;

  // ====================================================================== PELVIS (origin at hip-centre height)
  const P = B.pelvis;
  const rolled = set === 1;           // rolled sleeves variant
  const neckCol = hasBalaclava ? sc.balaclava : skin;
  // continuous torso skin: crotch -> hips -> waist -> chest -> shoulders/trapezius -> neck, smoothly weighted
  S.add(sweep([
    [0.80, 0.03, 0.03, 0.01], [0.83, 0.10, 0.08, 0.01], [0.87, 0.15, 0.105, 0.012], [0.93, 0.168, 0.118, 0.014],
    [1.00, 0.163, 0.113, 0.004], [1.07, 0.15, 0.104, -0.004], [1.15, 0.155, 0.106, -0.008], [1.25, 0.168, 0.112, -0.01],
    [1.34, 0.18, 0.118, -0.012], [1.42, 0.19, 0.114, -0.008], [1.47, 0.186, 0.1, 0.0], [1.505, 0.14, 0.086, 0.008],
    [1.535, 0.08, 0.07, 0.01], [1.56, 0.058, 0.06, 0.008], [1.6, 0.053, 0.056, 0.002], [1.645, 0.035, 0.035, 0.0],
  ], seg + 4), camoF({ bone: P, rest: true,
    wfn: chainWeights([P, B.spine, B.chest, B.neck, B.head], [{ y: 1.05, w: 0.05 }, { y: 1.25, w: 0.07 }, { y: 1.53, w: 0.03 }, { y: 1.6, w: 0.025 }]),
    colFn: (x, y) => (y > 1.535 ? { col: neckCol, camo: 0, rough: hasBalaclava ? 0.95 : 0.55, fab: hasBalaclava ? 0.8 : 0 } : null) }));
  for (const sx of [-1, 1]) S.add(ell(0.085, 0.09, 0.07, segS, segS - 2), camoF({ bone: P, p: [sx * 0.068, -0.06, 0.055] }));
  // battle belt + buckle + pouches
  S.add(cyl(0.166, 0.166, 0.058, seg, true), gearF({ bone: P, p: [0, 0.035, 0], s: [1, 1, 0.8] }));
  S.add(cyl(0.165, 0.165, 0.004, seg, false), gearF({ bone: P, p: [0, 0.064, 0], s: [1, 1, 0.8], ao: 0.6, detail: true }));
  S.add(rbox(0.065, 0.038, 0.016, 0.004, rs), darkF({ bone: P, p: [0, 0.035, -0.135], col: 0x5a5a58, rough: -0.35, detail: true }));
  S.add(rbox(0.075, 0.11, 0.05, 0.012, rs), gearF({ bone: P, p: [0.158, 0.0, -0.045], r: [0, 0.55, 0] }));
  S.add(rbox(0.08, 0.035, 0.054, 0.01, rs), gear2F({ bone: P, p: [0.158, 0.05, -0.045], r: [0, 0.55, 0], detail: true }));
  S.add(rbox(0.1, 0.12, 0.06, 0.02, rs), gearF({ bone: P, p: [-0.16, -0.02, 0.045], r: [0, -0.7, 0] }));  // dump pouch
  S.add(rbox(0.07, 0.09, 0.045, 0.012, rs), gearF({ bone: P, p: [0.07, 0.01, 0.13] }));
  S.add(rbox(0.07, 0.09, 0.045, 0.012, rs), gearF({ bone: P, p: [-0.07, 0.01, 0.13] }));
  // IFAK / tourniquet on the right-back
  S.add(cyl(0.018, 0.018, 0.1, 8), { bone: P, col: 0x161616, rough: 0.6, p: [0.12, 0.005, 0.11], r: [0, 0, Math.PI / 2], detail: true });

  // ====================================================================== SPINE (abdomen)
  const SP = B.spine;
  // ====================================================================== CHEST + plate carrier
  const C = B.chest;
  for (const sx of [-1, 1]) S.add(ell(0.085, 0.045, 0.065, segS, segS - 2), camoF({ bone: C, p: [sx * 0.085, 0.24, 0.012], r: [0, 0, sx * -0.42] }));
  for (const sx of [-1, 1]) S.add(ell(0.08, 0.072, 0.076, segS, segS - 2), camoF({ bone: C, p: [sx * 0.176, 0.19, 0.0],
    blend: [{ bone: sx < 0 ? B.uarmL : B.uarmR, axis: [sx, -1, 0], at: 0.16, w: 0.06 }] }));
  // plate carrier: rounded elliptical shell (front/back plates + cummerbund in one bevelled wrap)
  S.add(lathe([[0.168, -0.115], [0.183, -0.1], [0.19, -0.04], [0.194, 0.07], [0.19, 0.15], [0.178, 0.2], [0.158, 0.225], [0.15, 0.218]], seg + 4),
    gearF({ bone: C, p: [0, 0.0, -0.004], s: [1, 1, 0.82] }));
  // plate bulges (front + back) give the carrier its slab-plate profile without hard corners
  S.add(ell(0.142, 0.155, 0.05, seg, segS), gearF({ bone: C, p: [0, 0.07, -0.128], r: [-0.05, 0, 0], s: [1, 1, 1] }));
  S.add(ell(0.142, 0.16, 0.045, seg, segS), gearF({ bone: C, p: [0, 0.08, 0.118], r: [0.05, 0, 0] }));
  // cummerbund edge bindings
  for (const y of [-0.11, 0.0]) S.add(torus(0.192, 0.006, 4, seg + 4), gearF({ bone: C, p: [0, y, -0.004], r: [Math.PI / 2, 0, 0], s: [1, 0.82, 1], ao: 0.75, detail: true }));
  // shoulder straps
  for (const sx of [-1, 1]) S.add(rbox(0.065, 0.028, 0.27, 0.01, rs), gearF({ bone: C, p: [sx * 0.095, 0.245, -0.005], r: [0, 0, sx * -0.18] }));
  // mag placard: 3 rifle mag pouches with flaps
  for (let i = -1; i <= 1; i++) {
    S.add(rbox(0.07, 0.12, 0.05, 0.02, rs + 1), gear2F({ bone: C, p: [i * 0.077, -0.035, -0.188], r: [-0.06, 0, 0] }));
    S.add(rbox(0.074, 0.032, 0.055, 0.014, rs), gearF({ bone: C, p: [i * 0.077, 0.025, -0.19], r: [-0.06, 0, 0], detail: !L }));
    S.add(rbox(0.02, 0.025, 0.008, 0.003, 1), { bone: C, col: 0x1a1a1a, rough: 0.5, p: [i * 0.08, 0.005, -0.222], detail: true });
  }
  // admin pouch + IR patch
  S.add(rbox(0.2, 0.08, 0.03, 0.014, rs + 1), gearF({ bone: C, p: [0, 0.105, -0.178], r: [-0.06, 0, 0] }));
  S.add(rbox(0.07, 0.04, 0.006, 0.004, 1), { bone: C, col: set ? 0x3c3f33 : 0x403a2e, rough: 0.7, p: [-0.05, 0.11, -0.206], r: [-0.06, 0, 0], detail: true });
  // radio pouch + antenna (left side)
  S.add(rbox(0.075, 0.15, 0.065, 0.014, rs), gearF({ bone: C, p: [-0.2, 0.04, 0.07] }));
  S.add(rbox(0.05, 0.04, 0.04, 0.008, 1), darkF({ bone: C, p: [-0.2, 0.13, 0.07] }));
  S.add(cyl(0.004, 0.007, 0.38, 5), darkF({ bone: C, p: [-0.21, 0.33, 0.1], r: [0.18, 0, 0.12] }));
  // right side: medical / grenade pouch
  S.add(rbox(0.06, 0.1, 0.06, 0.02, rs), gear2F({ bone: C, p: [0.205, 0.02, -0.02] }));
  // grab handle
  S.add(torus(0.03, 0.008, 4, 8, Math.PI), gearF({ bone: C, p: [0, 0.245, 0.157], r: [0, 0, 0] }));
  // collar
  S.add(torus(0.07, 0.018, 5, seg), camoF({ bone: C, p: [0, 0.265, 0.005], r: [Math.PI / 2, 0, 0], s: [1, 0.9, 1] }));
  if (hasShemagh) S.add(torus(0.08, 0.035, 6, seg), { bone: C, col: sc.name === 'blackops' ? 0x2c2a27 : 0x8f826a, rough: 0.95, fab: 1, p: [0, 0.27, 0.0], r: [Math.PI / 2 + 0.15, 0, 0], s: [1.08, 1, 1] });
  // back: assault pack or hydration carrier
  if (hasPack) {
    S.add(rbox(0.27, 0.36, 0.13, 0.055, rs + 1), gearF({ bone: C, p: [0, 0.07, 0.215], r: [0.04, 0, 0] }));
    S.add(rbox(0.22, 0.14, 0.05, 0.02, rs), gear2F({ bone: C, p: [0, -0.02, 0.29] }));
    for (const sx of [-1, 1]) S.add(rbox(0.02, 0.3, 0.02, 0.006, 1), gearF({ bone: C, p: [sx * 0.11, 0.08, 0.285], detail: true }));
  } else {
    S.add(ell(0.11, 0.14, 0.04, seg, segS), gearF({ bone: C, p: [0, 0.08, 0.17] }));
    S.add(cyl(0.006, 0.006, 0.3, 5), darkF({ bone: C, p: [0.09, 0.12, 0.05], r: [0.2, 0, -0.5], detail: true }));
  }

  // ====================================================================== NECK
  const N = B.neck;
  // ====================================================================== HEAD
  const H = B.head;
  const faceCol = hasBalaclava ? sc.balaclava : skin;
  S.add(lathe([[0, -0.02], [0.04, -0.017], [0.066, 0.005], [0.08, 0.045], [0.09, 0.095], [0.094, 0.14], [0.085, 0.18], [0.06, 0.21], [0, 0.222]], seg),
    { bone: H, s: [0.9, 1, 1.07], col: faceCol, rough: hasBalaclava ? 0.95 : 0.55, fab: hasBalaclava ? 0.8 : 0 });
  // jaw / chin volume
  S.add(ell(0.062, 0.045, 0.05, segS, segS - 2), { bone: H, p: [0, 0.035, -0.04], col: faceCol, rough: hasBalaclava ? 0.95 : 0.55, fab: hasBalaclava ? 0.8 : 0 });
  // nose
  S.add(rbox(0.024, 0.04, 0.03, 0.01, 1), { bone: H, p: [0, 0.088, -0.098], r: [0.25, 0, 0], col: faceCol, rough: 0.6, fab: hasBalaclava ? 0.6 : 0 });
  // eye-line skin + brow
  if (hasBalaclava) S.add(ell(0.07, 0.024, 0.03, segS, 4), { bone: H, p: [0, 0.12, -0.08], col: skin, rough: 0.5 });
  else {
    S.add(ell(0.066, 0.04, 0.045, segS, segS - 2), { bone: H, p: [0, 0.04, -0.055], col: 0x2a2018, rough: 0.9, fab: 0.5 }); // beard
    S.add(ell(0.06, 0.016, 0.025, segS, 4), { bone: H, p: [0, 0.145, -0.088], col: 0x3a2b20, rough: 0.8, detail: true });  // brows
  }
  // eyewear: wrap-around ballistic glasses or goggles
  S.add(band(0.1, 0.034, 2.1, L ? 10 : 6), { bone: H, p: [0, 0.122, -0.003], s: [0.92, 1, 1.07], col: 0x2a2f33, rough: 0.06, noDust: true });
  S.add(band(0.101, 0.008, 2.2, L ? 10 : 6), { bone: H, p: [0, 0.141, -0.003], s: [0.92, 1, 1.07], col: 0x1d1d1d, rough: 0.5, detail: true });
  // headset ear cups + mic boom
  for (const sx of [-1, 1]) {
    S.add(cyl(0.042, 0.045, 0.04, segS), { bone: H, p: [sx * 0.093, 0.095, 0.01], r: [0, 0, Math.PI / 2], col: sc.name === 'olive' ? 0x3d4230 : 0x222324, rough: 0.55 });
    S.add(cyl(0.028, 0.03, 0.012, segS), darkF({ bone: H, p: [sx * 0.117, 0.095, 0.01], r: [0, 0, Math.PI / 2], detail: true }));
  }
  S.add(cyl(0.004, 0.004, 0.11, 4), darkF({ bone: H, p: [-0.075, 0.06, -0.06], r: [0.9, 0.0, 0.25], detail: true }));
  S.add(ell(0.012, 0.012, 0.014, 6, 4), darkF({ bone: H, p: [-0.03, 0.04, -0.1], detail: true }));
  // chin strap
  for (const sx of [-1, 1]) S.add(rbox(0.008, 0.095, 0.014, 0.003, 1), { bone: H, p: [sx * 0.072, 0.045, -0.035], r: [0.55, 0, -sx * 0.18], col: sc.strap, rough: 0.8, fab: 0.4 });
  S.add(rbox(0.07, 0.01, 0.02, 0.004, 1), { bone: H, p: [0, 0.002, -0.065], col: sc.strap, rough: 0.8 });

  // helmet (high-cut, tilted so the brim clears the brow and is low at the back)
  const hp = [0, 0.012, 0.008], hr = [0.2, 0, 0];
  const helmetMat = { bone: H, col: helmetCamo > 0.6 ? 0xf2ece0 : sc.helmet, camo: helmetCamo, rough: 0.85, fab: 0.55 };
  S.add(lathe([[0, 0.262], [0.05, 0.257], [0.09, 0.24], [0.118, 0.205], [0.132, 0.162], [0.137, 0.12], [0.137, 0.1], [0.128, 0.094], [0.124, 0.104]], seg + 2),
    { ...helmetMat, p: hp, r: hr, s: [0.97, 1, 1.08] });
  // ear cut-outs bulge / side rails
  for (const sx of [-1, 1]) {
    S.add(rbox(0.016, 0.026, 0.13, 0.006, 1), darkF({ bone: H, p: [sx * 0.131, 0.125, 0.005], r: [0.2, sx * -0.05, 0], col: 0x3a3b3e, rough: -0.4 }));
    S.add(rbox(0.02, 0.012, 0.03, 0.004, 1), darkF({ bone: H, p: [sx * 0.133, 0.128, -0.04], r: [0.2, 0, 0], detail: true }));
  }
  // NVG shroud + optional flipped-up NVG
  S.add(rbox(0.055, 0.045, 0.022, 0.008, rs), darkF({ bone: H, p: [0, 0.188, -0.14], r: [0.55, 0, 0], col: 0x202124 }));
  if (hasNvg) {
    S.add(rbox(0.07, 0.045, 0.06, 0.012, rs), darkF({ bone: H, p: [0, 0.235, -0.15], r: [0.9, 0, 0] }));
    for (const sx of [-1, 1]) S.add(cyl(0.017, 0.019, 0.075, L ? 10 : 6), darkF({ bone: H, p: [sx * 0.022, 0.27, -0.125], r: [0.35, 0, 0], col: 0x151618 }));
  }
  // counterweight pouch + velcro panels + strobe
  S.add(rbox(0.08, 0.055, 0.035, 0.012, rs), gearF({ bone: H, p: [0, 0.115, 0.15], r: [-0.3, 0, 0] }));
  S.add(rbox(0.07, 0.006, 0.08, 0.003, 1), { bone: H, p: [0, 0.263, 0.01], r: [0.2, 0, 0], col: sc.gear2, rough: 0.9, detail: true });
  S.add(rbox(0.02, 0.014, 0.025, 0.004, 1), darkF({ bone: H, p: [0, 0.262, 0.06], r: [0.3, 0, 0], detail: true }));

  // ====================================================================== ARMS
  for (const sx of [-1, 1]) {
    const UA = sx < 0 ? B.uarmL : B.uarmR, FA = sx < 0 ? B.farmL : B.farmR, HA = sx < 0 ? B.handL : B.handR;
    const ax = sx * DIM.shoulderX;
    S.add(sweep([
      [1.515, 0.03, 0.03], [1.49, 0.062, 0.064], [1.45, 0.07, 0.072], [1.39, 0.068, 0.07, 0.004], [1.31, 0.062, 0.066, 0.006],
      [1.23, 0.055, 0.058], [1.165, 0.05, 0.052, -0.004], [1.12, 0.052, 0.054, 0.002], [1.06, 0.049, 0.047], [0.99, 0.042, 0.04],
      [0.935, 0.037, 0.036], [0.905, 0.02, 0.02],
    ], seg, ax), camoF({ bone: UA, rest: true,
      wfn: chainWeights([C, UA, FA, HA], [{ y: 1.45, w: 0.05 }, { y: 1.165, w: 0.045 }, { y: 0.9, w: 0.02 }]),
      colFn: rolled ? (x, y) => (y < 1.06 ? { col: skin, camo: 0, rough: 0.55, fab: 0 } : null) : null }));
    // shoulder pocket + flag patch
    S.add(ell(0.014, 0.05, 0.04, segS, segS - 2), camoF({ bone: UA, p: [sx * 0.052, -0.09, -0.005] }));
    S.add(rbox(0.006, 0.04, 0.055, 0.003, 1), { bone: UA, p: [sx * 0.064, -0.075, -0.005], col: sc.gear2, rough: 0.85, detail: true });
    // forearm sleeve
    S.add(torus(rolled ? 0.05 : 0.045, rolled ? 0.014 : 0.009, 6, seg - 2), camoF({ bone: FA, p: [0, rolled ? -0.1 : -0.215, 0], r: [Math.PI / 2, 0, 0], ao: 0.9 }));
    if (rolled) S.add(torus(0.05, 0.011, 6, seg - 2), camoF({ bone: FA, p: [0, -0.08, 0], r: [Math.PI / 2, 0, 0], ao: 0.85, detail: true }));
    if (hasElbowPads) S.add(ell(0.042, 0.045, 0.026, segS, segS - 2), gear2F({ bone: FA, p: [0, -0.005, 0.038] }));
    // glove cuff
    S.add(cyl(0.041, 0.043, 0.05, segS), { bone: FA, p: [0, -0.245, 0], col: sc.glove, rough: 0.75, fab: 0.4 });
    // hand (gloved): palm faces the body centre (−X for right hand); thumb forward
    const hc = { bone: HA, col: sc.glove, rough: 0.72, fab: 0.35 };
    S.add(rbox(0.032, 0.095, 0.085, 0.014, rs), { ...hc, p: [sx * 0.002, -0.05, 0] });
    if (L) {
      for (let f = 0; f < 4; f++) {
        const fz = -0.03 + f * 0.02, len = [0.03, 0.034, 0.032, 0.026][f];
        S.add(new THREE.CapsuleGeometry(0.0095, len, 3, 8), { ...hc, p: [-sx * 0.006, -0.108, fz], r: [0, 0, sx * 0.35] });
        S.add(new THREE.CapsuleGeometry(0.0088, len * 0.8, 3, 8), { ...hc, p: [-sx * 0.03, -0.128, fz], r: [0, 0, sx * 1.45], ao: 0.92 });
      }
    } else S.add(rbox(0.036, 0.06, 0.08, 0.016, rs), { ...hc, p: [-sx * 0.014, -0.112, -0.004], r: [0, 0, sx * 0.5] });   // curled fingers
    S.add(rbox(0.024, 0.05, 0.024, 0.01, 1), { ...hc, p: [-sx * 0.01, -0.045, -0.05], r: [-0.5, 0, sx * 0.3] });    // thumb
    S.add(rbox(0.012, 0.03, 0.07, 0.005, 1), { bone: HA, col: 0x1a1a1a, rough: 0.6, p: [sx * 0.018, -0.075, 0], detail: true }); // knuckle guard
  }

  // ====================================================================== LEGS
  for (const sx of [-1, 1]) {
    const TH = sx < 0 ? B.thighL : B.thighR, SH = sx < 0 ? B.shinL : B.shinR, FT = sx < 0 ? B.footL : B.footR;
    S.add(sweep([
      [1.02, 0.03, 0.03], [0.98, 0.09, 0.094], [0.91, 0.102, 0.106, 0.004], [0.81, 0.1, 0.105, -0.004], [0.71, 0.093, 0.097, -0.006],
      [0.61, 0.082, 0.085, -0.006], [0.535, 0.071, 0.076, -0.008], [0.47, 0.07, 0.074, 0.0], [0.41, 0.073, 0.078, 0.012],
      [0.33, 0.066, 0.07, 0.01], [0.24, 0.057, 0.06, 0.004], [0.16, 0.055, 0.058], [0.09, 0.054, 0.056], [0.05, 0.02, 0.02],
    ], seg + 2, sx * 0.098), camoF({ bone: TH, rest: true,
      wfn: chainWeights([P, TH, SH, FT], [{ y: 0.93, w: 0.07 }, { y: 0.5, w: 0.055 }, { y: 0.08, w: 0.03 }]) }));
    // cargo pocket with flap
    S.add(ell(0.034, 0.08, 0.066, segS, segS - 2), camoF({ bone: TH, p: [sx * 0.08, -0.19, 0.0], r: [0, 0, sx * 0.06] }));
    S.add(ell(0.036, 0.02, 0.068, segS, 4), camoF({ bone: TH, p: [sx * 0.086, -0.125, 0.0], r: [0, 0, sx * 0.06], ao: 0.85, detail: true }));
    // shin
    // knee pad
    S.add(ell(0.056, 0.064, 0.034, segS, segS - 2), gear2F({ bone: SH, p: [0, -0.035, -0.052], r: [-0.12, 0, 0], col: sc.name === 'blackops' ? 0x2a2b2e : sc.gear2 }));
    S.add(cyl(0.064, 0.064, 0.018, segS, true), gearF({ bone: SH, p: [0, -0.085, 0.0], detail: true }));
    // boot
    const bc = { bone: FT, col: sc.boot, rough: 0.7, fab: 0.25 };
    S.add(lathe([[0.051, 0.15], [0.058, 0.14], [0.06, 0.06], [0.058, 0.0], [0.055, -0.03]], segS + 2), { ...bc });
    S.add(rbox(0.092, 0.07, 0.25, 0.034, rs + 1), { ...bc, p: [0, -0.034, -0.06] });
    S.add(ell(0.05, 0.04, 0.075, segS, 8), { ...bc, p: [0, -0.04, -0.165] });
    S.add(rbox(0.098, 0.024, 0.27, 0.011, rs), { bone: FT, col: sc.sole, rough: 0.9, p: [0, -0.068, -0.065], noDust: true });
    for (let k = 0; k < 5; k++) for (const d of [-1, 1]) S.add(cyl(0.0025, 0.0025, 0.05, 4), { bone: FT, col: 0x2a241c, rough: 0.9, p: [0, 0.11 - k * 0.025, -0.059 + (k > 2 ? -0.01 * (k - 2) : 0)], r: [0, 0, Math.PI / 2 + d * 0.45], detail: true });
    S.add(rbox(0.07, 0.03, 0.05, 0.008, 1), { bone: FT, col: sc.sole, rough: 0.9, p: [0, -0.062, 0.03], noDust: true });
    S.add(rbox(0.035, 0.012, 0.1, 0.005, 1), { bone: FT, col: 0x1e1c19, rough: 0.8, p: [0, 0.01, -0.07], r: [-0.45, 0, 0], detail: true });
  }

  return S.build();
}
