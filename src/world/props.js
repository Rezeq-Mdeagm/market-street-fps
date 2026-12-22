import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit, mk, compose, UNIT_BOX, Q } from './kit.js';

// Procedural prop library. All props take (kit, ...) and push batched geometry + colliders + cover footprints.
// Every prop that blocks movement gets a box collider matching its silhouette.

export const K = {
  wood: mk('wood'), woodDark: mk('wood_dark'), woodOld: mk('wood', { color: 0x9a8a74 }),
  crate: mk('wood', { color: 0xb59a72 }), crateDark: mk('wood', { color: 0x8a7458 }),
  metal: mk('metal'), metalDark: mk('metal', { color: 0x55585a }), rust: mk('rust'),
  black: mk('metal_painted', { color: 0x1d1e1f }), white: mk('metal_painted', { color: 0xd8d6cc }),
  green: mk('metal_painted', { color: 0x3f5a45 }), blue: mk('metal_painted', { color: 0x3c5a73 }),
  rubber: mk('rubber'), plastic: mk('plastic'),
  chairW: mk('plastic', { color: 0xdedbd0 }), chairR: mk('plastic', { color: 0xa8342c }), chairB: mk('plastic', { color: 0x2f5f8f }),
  jersey: mk('concrete', { color: 0xc6c0b2 }), concrete: mk('concrete'), trim: mk('concrete', { color: 0xd8cdb5 }),
  stone: mk('concrete', { color: 0x9a8f7e }), sand: mk('fabric', { color: 0xa89470 }), canvas: mk('fabric', { color: 0x8a8063 }),
  cardboard: mk('cardboard'), dirt: mk('dirt'), rubble: mk('concrete', { color: 0xa79d8b }), rubbleDark: mk('concrete', { color: 0x7c7366 }),
  leaf: mk('fabric', { color: 0x4f6a38 }), leafDark: mk('fabric', { color: 0x38502c }), terracotta: mk('plaster_painted', { color: 0xa65a3a }),
  glass: mk('glass'), dark: mk('plaster_painted', { color: 0x1b1916 }), trash: mk('plastic', { color: 0x1a1b1c }),
  tile: mk('tile'), paper: mk('plaster_painted', { color: 0xa8a294 }),
};
export const AWNING = [0xc22440, 0xf0e2c4, 0x0f7a72, 0xe09a1f, 0x1d8a4e, 0x7430a0, 0x2456a8]; // jewel tones (ruby/cream/teal/amber/emerald/purple/sapphire)
export const awn = (c) => mk('awning', { color: c });
export const CAR_COLORS = [0xcac8c0, 0x7c1a16, 0x1e3c5e, 0x8a8a84, 0xb8a67c, 0x24262a, 0x6a7a8a];

const GC = new Map();
function cached(key, fn) { if (!GC.has(key)) GC.set(key, fn()); return GC.get(key); }
const RBOX = (w, h, d, r = 0.04, seg = 2) => cached(`rb${w},${h},${d},${r},${seg}`, () => new RoundedBoxGeometry(w, h, d, seg, r));
const CYL = (rt, rb, h, n = 12, open = false) => cached(`cy${rt},${rb},${h},${n},${open}`, () => new THREE.CylinderGeometry(rt, rb, h, n, 1, open));
const SPH = (r, w = 8, h = 6) => cached(`sp${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h));
const ICO = (r, d = 0) => cached(`ic${r},${d}`, () => new THREE.IcosahedronGeometry(r, d));

const M = (pos, rot, scale) => compose(pos, rot, scale);
const Y = new THREE.Vector3(0, 1, 0);
/** transform local offset by yaw around (x,z) */
function at(x, z, yaw, lx, lz) { const c = Math.cos(yaw), s = Math.sin(yaw); return [x + lx * c + lz * s, z - lx * s + lz * c]; }

// ---------------------------------------------------------------------------------------------- crates & boxes
export function crate(kit, x, y, z, w, h, d, yaw = 0, { key = K.crate, col = true, chunk = null, cover = false } = {}) {
  const t = 0.045; // batten thickness
  const o = { rotY: yaw, chunk };
  const P = (lx, ly, lz) => { const [px, pz] = at(x, z, yaw, lx, lz); return [px, y + ly, pz]; };
  const add = (lx, ly, lz, sw, sh, sd, k) => { const p = P(lx, ly, lz); kit.geo(UNIT_BOX, k, M(p, [0, yaw, 0], [sw, sh, sd]), o); };
  add(0, h / 2, 0, w - 0.02, h - 0.02, d - 0.02, key);
  const kd = key === K.crate ? K.crateDark : K.woodDark;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(sx * (w / 2 - t / 2), h / 2, sz * (d / 2 - t / 2), t + 0.01, h, t + 0.01, kd);
  for (const ly of [t / 2, h - t / 2]) {
    for (const sz of [-1, 1]) add(0, ly, sz * (d / 2 - t / 2 + 0.005), w, t, t, kd);
    for (const sx of [-1, 1]) add(sx * (w / 2 - t / 2 + 0.005), ly, 0, t, t, d, kd);
  }
  add(0, h / 2, d / 2 + 0.004, w - 0.1, 0.07, 0.01, kd); add(0, h / 2, -d / 2 - 0.004, w - 0.1, 0.07, 0.01, kd);
  if (col) kit.collider(x, y + h / 2, z, w / 2, h / 2, d / 2, { surface: 'wood', cover, penetrable: 0.5 }, yaw);
}

export function crateStack(kit, rng, x, z, yaw, gy = 0, { tall = true } = {}) {
  const s = 0.75; let maxH = 0;
  const layout = tall ? [[-0.4, 0, 0], [0.4, 0, 0], [0, 1, 0.02], [-0.42, 0, 0.8], [0.0, 1, 0.8]] : [[-0.4, 0, 0], [0.4, 0, 0], [0, 0, 0.8]];
  const placed = [];
  for (const [lx, layer, lz] of layout) {
    const [px, pz] = at(x, z, yaw, lx, lz);
    const h = s * (0.9 + rng() * 0.15), yy = gy + layer * s * 1.0;
    crate(kit, px, yy, pz, s, h, s, yaw + (rng() - 0.5) * 0.12, { cover: true });
    placed.push([lx, lz]); maxH = Math.max(maxH, yy + h - gy);
  }
  const [cx, cz] = at(x, z, yaw, 0, 0.4);
  kit.coverObj(cx, cz, 0.8, 0.78, yaw, maxH, gy);
  return maxH;
}

export function pallet(kit, x, y, z, yaw, opts = {}) {
  const o = { rotY: yaw, ...opts };
  for (let i = 0; i < 5; i++) { const [px, pz] = at(x, z, yaw, -0.5 + i * 0.25, 0); kit.geo(UNIT_BOX, K.woodOld, M([px, y + 0.13, pz], [0, yaw, 0], [0.1, 0.022, 1.2]), o); }
  for (const lz of [-0.5, 0, 0.5]) { const [px, pz] = at(x, z, yaw, 0, lz); kit.geo(UNIT_BOX, K.woodOld, M([px, y + 0.06, pz], [0, yaw, 0], [1.0, 0.1, 0.1]), o); }
}

// ---------------------------------------------------------------------------------------------- sandbags
const BAG = () => cached('bag2', () => {
  // burlap pillow ~0.6 x 0.15 x 0.35: squashed top, bulging belly, both ends pinched into tied "ears"
  const g = new THREE.SphereGeometry(0.5, 7, 4); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const nx = p.getX(i) * 2, ny = p.getY(i) * 2, nz = p.getZ(i) * 2; // unit sphere
    const ax = Math.abs(nx);
    const pinch = THREE.MathUtils.smoothstep(ax, 0.72, 1.0);           // 0 body .. 1 at the tie
    const ear = THREE.MathUtils.smoothstep(ax, 0.93, 1.0);
    let x = Math.sign(nx) * Math.pow(ax, 0.42) * 0.29 + Math.sign(nx) * ear * 0.025;
    const sy = ny > 0 ? 0.088 : 0.102;                                // squashed top, rounder belly
    let y = Math.sign(ny) * Math.pow(Math.abs(ny), 0.55) * sy * (1 - pinch * 0.72);
    let z = Math.sign(nz) * Math.pow(Math.abs(nz), 0.6) * 0.175 * (1 - pinch * 0.7);
    if (ny > 0) y -= 0.03 * (1 - nx * nx) * (1 - Math.abs(nz) * 0.6);   // pronounced sag where the next bag sits
    if (ny < 0) y += 0.015 * nx * nx;       // top sags in the middle
    const lump = Math.sin(nx * 9.1 + nz * 5.3) * Math.cos(nz * 7.7) * 0.006;
    p.setXYZ(i, x, y + lump, z + lump * 0.5);
  }
  g.computeVertexNormals(); return g;
});
export function sandbagWall(kit, rng, x, z, len, yaw, { layers = 4, gy = 0, cover = true } = {}) {
  const bl = 0.6, lh = 0.165;
  const n = Math.max(1, Math.round(len / bl));
  const nL = Math.max(2, Math.round((layers * 0.24) / lh));
  for (let l = 0; l < nL; l++) {
    const off = (l % 2) * bl * 0.5, cnt = n - (l % 2);
    const depthRows = l < 2 ? 2 : 1; // two bags deep at the base for a believable wall
    for (let row = 0; row < depthRows; row++) for (let i = 0; i < cnt; i++) {
      const lx = -len / 2 + bl / 2 + off + i * bl * 0.97 + (rng() - 0.5) * 0.12;
      if (l === nL - 1 && rng() < 0.18) continue; // gaps on the top course
      const lz = depthRows === 2 ? (row ? 0.17 : -0.17) : 0;
      const [px, pz] = at(x, z, yaw, lx + (rng() - 0.5) * 0.04, lz + (rng() - 0.5) * 0.05);
      const dark = rng() < 0.35;
      kit.inst(dark ? 'sandbagDark' : 'sandbag', BAG(), mk('fabric', { color: dark ? 0x8c7652 : 0xa08a62 }),
        M([px, gy + 0.09 + l * lh + (rng() - 0.5) * 0.03 - (i === 0 || i === cnt - 1 ? 0.02 : 0), pz], [(rng() - 0.5) * 0.12, yaw + (rng() - 0.5) * 0.28, (rng() - 0.5) * 0.12], [1 + (rng() - 0.5) * 0.14, 0.78 + rng() * 0.42, 1 + (rng() - 0.5) * 0.14]));
    }
  }
  const h = nL * lh + 0.02;
  // dark core behind the bags: gaps between courses/bags read as deep shadowed seams
  kit.geo(UNIT_BOX, K.dark, M([x, gy + h / 2 - 0.02, z], [0, yaw, 0], [len - 0.15, h - 0.06, 0.2]), { shadow: false });
  kit.collider(x, gy + h / 2, z, len / 2, h / 2, 0.3, { surface: 'dirt', cover: true, vaultable: h < 1.2, penetrable: 0 }, yaw);
  if (cover) kit.coverObj(x, z, len / 2, 0.3, yaw, h, gy);
  return h;
}

// ---------------------------------------------------------------------------------------------- jersey barrier
const JERSEY = () => cached('jersey', () => {
  const s = new THREE.Shape();
  const pts = [[-0.32, 0], [0.32, 0], [0.32, 0.08], [0.2, 0.3], [0.12, 0.98], [-0.12, 0.98], [-0.2, 0.3], [-0.32, 0.08]];
  s.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) s.lineTo(p[0], p[1]); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 3.0, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -1.5); g.computeVertexNormals(); return g; // length along Z
});
export function jersey(kit, x, z, yaw, { gy = 0, key = K.jersey } = {}) {
  kit.geo(JERSEY(), key, M([x, gy, z], [0, yaw, 0], [1, 1, 1]));
  // dirt/scuff band at base + lifting slots + faded stripe
  kit.geo(UNIT_BOX, K.rubbleDark, M([x, gy + 0.04, z], [0, yaw, 0], [0.66, 0.08, 3.02]), { shadow: false });
  for (const lz of [-0.9, 0.9]) { const [px, pz] = at(x, z, yaw, 0, lz); kit.geo(UNIT_BOX, K.dark, M([px, gy + 0.08, pz], [0, yaw, 0], [0.67, 0.1, 0.3]), { shadow: false }); }
  kit.collider(x, gy + 0.2, z, 0.33, 0.2, 1.52, { surface: 'concrete', cover: true, vaultable: true }, yaw);
  kit.collider(x, gy + 0.69, z, 0.17, 0.3, 1.52, { surface: 'concrete', cover: true, vaultable: true }, yaw);
  kit.coverObj(x, z, 0.3, 1.5, yaw, 1.0, gy, { sides: 'long' });
}

// ---------------------------------------------------------------------------------------------- concrete T-wall (high cover)
export function tWall(kit, x, z, yaw, gy = 0) {
  kit.geo(UNIT_BOX, K.jersey, M([x, gy + 1.6, z], [0, yaw, 0], [0.25, 3.2, 1.5]));
  const [bx, bz] = at(x, z, yaw, 0, 0); kit.geo(UNIT_BOX, K.jersey, M([bx, gy + 0.2, bz], [0, yaw, 0], [1.2, 0.4, 1.5]));
  kit.geo(UNIT_BOX, K.rubbleDark, M([bx, gy + 0.03, bz], [0, yaw, 0], [1.22, 0.06, 1.52]), { shadow: false });
  kit.collider(x, gy + 1.6, z, 0.13, 1.6, 0.75, { surface: 'concrete', cover: true }, yaw);
  kit.collider(x, gy + 0.2, z, 0.6, 0.2, 0.75, { surface: 'concrete', cover: true }, yaw);
}

// ---------------------------------------------------------------------------------------------- shipping container
export function container(kit, x, z, yaw, color, { gy = 0, len = 6.06, open = false } = {}) {
  const w = 2.44, h = 2.59, key = mk('metal_painted', { color });
  const o = { rotY: yaw };
  kit.geo(UNIT_BOX, key, M([x, gy + h / 2, z], [0, yaw, 0], [w - 0.1, h - 0.1, len - 0.1]));
  // corrugation ribs on long sides
  const n = Math.floor(len / 0.28);
  for (const sx of [-1, 1]) for (let i = 0; i < n; i++) {
    const [px, pz] = at(x, z, yaw, sx * (w / 2 - 0.04), -len / 2 + 0.2 + i * (len - 0.4) / (n - 1));
    kit.geo(UNIT_BOX, key, M([px, gy + h / 2, pz], [0, yaw, 0], [0.06, h - 0.3, 0.12]), o);
  }
  // corner posts & rails
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const [px, pz] = at(x, z, yaw, sx * (w / 2 - 0.08), sz * (len / 2 - 0.08)); kit.geo(UNIT_BOX, K.metalDark, M([px, gy + h / 2, pz], [0, yaw, 0], [0.16, h, 0.16]), o); }
  for (const ly of [0.08, h - 0.08]) for (const sx of [-1, 1]) { const [px, pz] = at(x, z, yaw, sx * (w / 2 - 0.06), 0); kit.geo(UNIT_BOX, K.metalDark, M([px, gy + ly, pz], [0, yaw, 0], [0.14, 0.16, len]), o); }
  // door end: bars
  for (const lx of [-0.75, -0.35, 0.35, 0.75]) { const [px, pz] = at(x, z, yaw, lx, len / 2 + 0.01); kit.geo(UNIT_BOX, K.metal, M([px, gy + h / 2, pz], [0, yaw, 0], [0.05, h - 0.3, 0.05]), o); }
  // rust streaks
  for (let i = 0; i < 6; i++) { const [px, pz] = at(x, z, yaw, w / 2 + 0.005, -len / 2 + 0.5 + i * len / 6.5); kit.geo(UNIT_BOX, K.rust, M([px, gy + h - 0.6, pz], [0, yaw, 0], [0.01, 0.9, 0.18]), { shadow: false }); }
  kit.collider(x, gy + h / 2, z, w / 2, h / 2, len / 2, { surface: 'metal', cover: true }, yaw);
  kit.coverObj(x, z, w / 2, len / 2, yaw, h, gy);
}

// ---------------------------------------------------------------------------------------------- dumpster
export function dumpster(kit, x, z, yaw, color = 0x2f5240, { gy = 0 } = {}) {
  const key = mk('metal_painted', { color });
  const g = cached('dumpster', () => {
    const s = new THREE.Shape(); s.moveTo(-0.55, 0.15); s.lineTo(0.55, 0.15); s.lineTo(0.7, 1.15); s.lineTo(-0.7, 1.15); s.closePath();
    const e = new THREE.ExtrudeGeometry(s, { depth: 1.8, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
    e.translate(0, 0, -0.9); return e;
  });
  kit.geo(g, key, M([x, gy, z], [0, yaw + Math.PI / 2, 0], [1, 1, 1]));
  // lid (slightly ajar) + rim + wheels
  const [lx, lz] = at(x, z, yaw, 0, -0.1);
  kit.geo(UNIT_BOX, K.black, M([lx, gy + 1.22, lz], [0.0, yaw, 0.06], [1.9, 0.05, 1.5]));
  kit.geo(UNIT_BOX, key, M([x, gy + 1.12, z], [0, yaw, 0], [1.88, 0.08, 1.48]));
  for (const sx of [-0.75, 0.75]) for (const sz of [-0.4, 0.4]) { const [px, pz] = at(x, z, yaw, sx, sz); kit.geo(CYL(0.08, 0.08, 0.06, 10), K.rubber, M([px, gy + 0.08, pz], [0, yaw, Math.PI / 2], [1, 1, 1])); }
  // trash bag peeking out
  kit.geo(SPH(0.35, 8, 6), K.trash, M([lx + 0.2, gy + 1.2, lz], [0, 0, 0], [1.2, 0.7, 1]));
  kit.collider(x, gy + 0.62, z, 0.95, 0.62, 0.72, { surface: 'metal', cover: true }, yaw);
  kit.coverObj(x, z, 0.95, 0.72, yaw, 1.25, gy);
}

// ---------------------------------------------------------------------------------------------- tyres / drums / cylinders
const TYRE = () => cached('tyre', () => { const g = new THREE.TorusGeometry(0.28, 0.11, 5, 12); g.rotateX(Math.PI / 2); return g; });
export function tyreStack(kit, rng, x, z, n, gy = 0, { col = true, chunk = null } = {}) {
  for (let i = 0; i < n; i++) kit.geo(TYRE(), K.rubber, M([x + (rng() - 0.5) * 0.06, gy + 0.11 + i * 0.21, z + (rng() - 0.5) * 0.06], [(rng() - 0.5) * 0.06, rng() * 3, 0], [1, 1, 1]), { chunk });
  if (col) kit.collider(x, gy + n * 0.105, z, 0.38, n * 0.105, 0.38, { surface: 'fabric', cover: n >= 4 });
}
export function drum(kit, x, y, z, color, { col = true, tipped = false, yaw = 0 } = {}) {
  const key = mk('metal_painted', { color });
  if (tipped) {
    kit.geo(CYL(0.29, 0.29, 0.88, 14), key, M([x, y + 0.29, z], [0, yaw, Math.PI / 2], [1, 1, 1]));
    for (const o of [-0.3, 0.3]) { const [px, pz] = at(x, z, yaw, o, 0); kit.geo(TYRE(), key, M([px, y + 0.29, pz], [0, yaw, Math.PI / 2], [1.04, 0.15, 1.04])); }
    if (col) kit.collider(x, y + 0.29, z, 0.44, 0.29, 0.29, { surface: 'metal' }, yaw);
    return;
  }
  kit.geo(CYL(0.29, 0.29, 0.88, 14), key, M([x, y + 0.44, z], [0, 0, 0], [1, 1, 1]));
  for (const h of [0.3, 0.6]) kit.geo(CYL(0.3, 0.3, 0.03, 14), key, M([x, y + h, z], [0, 0, 0], [1, 1, 1]));
  kit.geo(CYL(0.27, 0.27, 0.01, 14), K.rust, M([x, y + 0.885, z], [0, 0, 0], [1, 1, 1]), { shadow: false });
  if (col) kit.collider(x, y + 0.44, z, 0.29, 0.44, 0.29, { surface: 'metal' });
}
export function gasCylinder(kit, x, y, z, color = 0x2c5c8c) {
  const key = mk('metal_painted', { color });
  kit.geo(CYL(0.15, 0.15, 0.9, 10), key, M([x, y + 0.45, z], [0, 0, 0], [1, 1, 1]));
  kit.geo(SPH(0.15, 10, 4), key, M([x, y + 0.9, z], [0, 0, 0], [1, 0.6, 1]));
  kit.geo(CYL(0.03, 0.03, 0.12, 6), K.metal, M([x, y + 1.02, z], [0, 0, 0], [1, 1, 1]));
}

// ---------------------------------------------------------------------------------------------- furniture
export function plasticChair(kit, x, y, z, yaw, key = K.chairW, { chunk = null, col = true } = {}) {
  const o = { chunk, rotY: yaw };
  const P = (lx, ly, lz) => { const [px, pz] = at(x, z, yaw, lx, lz); return [px, y + ly, pz]; };
  kit.geo(UNIT_BOX, key, M(P(0, 0.44, 0), [0, yaw, 0], [0.44, 0.04, 0.42]), o);
  kit.geo(UNIT_BOX, key, M(P(0, 0.72, 0.21), [-0.18, yaw, 0], [0.44, 0.5, 0.035]), o);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) kit.geo(UNIT_BOX, key, M(P(sx * 0.19, 0.22, sz * 0.18), [sz * 0.08, yaw, -sx * 0.08], [0.04, 0.46, 0.04]), o);
  for (const sx of [-1, 1]) kit.geo(UNIT_BOX, key, M(P(sx * 0.23, 0.58, 0), [0, yaw, 0], [0.03, 0.03, 0.38]), o);
  if (col) kit.collider(x, y + 0.45, z, 0.23, 0.45, 0.23, { surface: 'plastic' }, yaw);
}
export function roundTable(kit, x, y, z, key = K.white, { chunk = null, h = 0.74, r = 0.4 } = {}) {
  kit.geo(CYL(r, r, 0.035, 16), key, M([x, y + h, z], [0, 0, 0], [1, 1, 1]), { chunk });
  kit.geo(CYL(0.035, 0.035, h, 8), K.metal, M([x, y + h / 2, z], [0, 0, 0], [1, 1, 1]), { chunk });
  kit.geo(CYL(0.22, 0.25, 0.04, 12), K.metal, M([x, y + 0.02, z], [0, 0, 0], [1, 1, 1]), { chunk });
  kit.collider(x, y + h / 2, z, r * 0.8, h / 2, r * 0.8, { surface: 'metal', cover: false });
}
export function shelfUnit(kit, rng, x, y, z, w, h, d, yaw, { goods = true, key = K.woodDark, col = true } = {}) {
  const o = { rotY: yaw };
  const P = (lx, ly, lz) => { const [px, pz] = at(x, z, yaw, lx, lz); return [px, y + ly, pz]; };
  for (const sx of [-1, 1]) kit.geo(UNIT_BOX, key, M(P(sx * (w / 2 - 0.02), h / 2, 0), [0, yaw, 0], [0.04, h, d]), o);
  kit.geo(UNIT_BOX, key, M(P(0, h / 2, -d / 2 + 0.01), [0, yaw, 0], [w, h, 0.02]), o);
  const n = Math.max(2, Math.round(h / 0.45));
  for (let i = 0; i <= n; i++) {
    const ly = 0.08 + i * (h - 0.1) / n;
    kit.geo(UNIT_BOX, key, M(P(0, ly, 0), [0, yaw, 0], [w - 0.04, 0.025, d]), o);
    if (!goods || i === n) continue;
    let lx = -w / 2 + 0.06;
    while (lx < w / 2 - 0.12) {
      const gw = 0.08 + rng() * 0.22, gh = 0.1 + rng() * 0.22, gd = d * (0.5 + rng() * 0.4);
      if (lx + gw > w / 2 - 0.05) break;
      const kind = rng();
      if (kind < 0.25) { // jars / bottles
        const c = [0x8a3d1c, 0xc9a43a, 0x5a7a2a, 0xd8d0b8, 0x2a4a6a][Math.floor(rng() * 5)];
        const cnt = 1 + Math.floor(gw / 0.07);
        for (let j = 0; j < cnt; j++) kit.geo(CYL(0.03, 0.03, gh, 7), mk('plastic', { color: c }), M(P(lx + j * 0.07 + 0.03, ly + 0.012 + gh / 2, d * 0.1), [0, 0, 0], [1, 1, 1]), { shadow: false });
      } else {
        const c = [0xc8b38a, 0xa8423a, 0x3d6a8f, 0xe0c45c, 0x7a5a3a, 0xe8e2d0, 0x4c7a3c][Math.floor(rng() * 7)];
        kit.geo(UNIT_BOX, kind < 0.6 ? mk('plastic', { color: c }) : K.cardboard, M(P(lx + gw / 2, ly + 0.012 + gh / 2, (rng() - 0.5) * 0.05), [0, yaw + (rng() - 0.5) * 0.1, 0], [gw, gh, gd]), { shadow: false });
      }
      lx += gw + 0.04 + rng() * 0.07;
    }
  }
  if (col) kit.collider(x, y + h / 2, z, w / 2, h / 2, d / 2, { surface: 'wood', cover: h > 1.6, penetrable: 0.5 }, yaw);
}
export function counter(kit, x, y, z, w, h, d, yaw, { front = K.woodDark, top = K.trim, cover = true } = {}) {
  kit.geo(UNIT_BOX, front, M([x, y + (h - 0.05) / 2, z], [0, yaw, 0], [w, h - 0.05, d]));
  kit.geo(UNIT_BOX, top, M([x, y + h - 0.025, z], [0, yaw, 0], [w + 0.06, 0.05, d + 0.06]));
  const [kx, kz] = at(x, z, yaw, 0, d / 2 - 0.02);
  kit.geo(UNIT_BOX, K.dark, M([kx, y + 0.05, kz], [0, yaw, 0], [w, 0.1, 0.06]), { shadow: false });
  kit.collider(x, y + h / 2, z, w / 2 + 0.03, h / 2, d / 2 + 0.03, { surface: 'wood', cover, vaultable: h <= 1.15 }, yaw);
  if (cover) kit.coverObj(x, z, w / 2 + 0.03, d / 2 + 0.03, yaw, h, y);
}

// ---------------------------------------------------------------------------------------------- produce
const PRODUCE = [[0xe07a1f, 0.06], [0xb8261c, 0.05], [0x6f9a2a, 0.07], [0xd8c040, 0.055], [0x5a2a4a, 0.05], [0x8fb34a, 0.11], [0xc46a2a, 0.05]];
export function produceCrate(kit, rng, x, y, z, yaw, { chunk = null } = {}) {
  const w = 0.55, d = 0.38, h = 0.22;
  const o = { rotY: yaw, chunk };
  const P = (lx, ly, lz) => { const [px, pz] = at(x, z, yaw, lx, lz); return [px, y + ly, pz]; };
  for (const sz of [-1, 1]) kit.geo(UNIT_BOX, K.crate, M(P(0, h / 2, sz * (d / 2 - 0.01)), [0, yaw, 0], [w, h, 0.02]), o);
  for (const sx of [-1, 1]) kit.geo(UNIT_BOX, K.crateDark, M(P(sx * (w / 2 - 0.01), h / 2, 0), [0, yaw, 0], [0.02, h, d]), o);
  kit.geo(UNIT_BOX, K.crate, M(P(0, 0.02, 0), [0, yaw, 0], [w, 0.02, d]), o);
  const [c, r] = PRODUCE[Math.floor(rng() * PRODUCE.length)];
  const key = mk('plastic', { color: c });
  const nx = Math.floor((w - 0.04) / (r * 2)), nz = Math.floor((d - 0.04) / (r * 2));
  for (let layer = 0; layer < 2; layer++) for (let i = 0; i < nx - layer; i++) for (let j = 0; j < nz - layer; j++) {
    if (layer && rng() < 0.45) continue;
    const lx = -w / 2 + 0.02 + r + i * r * 2 + layer * r, lz = -d / 2 + 0.02 + r + j * r * 2 + layer * r;
    kit.geo(ICO(r, 0), key, M(P(lx, h - r * 0.6 + layer * r * 1.4, lz), [rng() * 3, rng() * 3, 0], [1, 0.9 + rng() * 0.2, 1]), { chunk, shadow: false });
  }
}
export function sack(kit, rng, x, y, z, { chunk = null, color = 0xb8a57c, open = false } = {}) {
  const key = mk('fabric', { color });
  kit.geo(CYL(0.2, 0.24, 0.55, 10), key, M([x, y + 0.27, z], [0, rng() * 3, 0], [1, 1, 0.85]), { chunk });
  if (open) {
    const c = [0xb8401c, 0xd8a030, 0x6a3a1a, 0xe8e0c8, 0x4a6a2a][Math.floor(rng() * 5)];
    kit.geo(SPH(0.19, 10, 5), mk('fabric', { color: c }), M([x, y + 0.53, z], [0, 0, 0], [1, 0.35, 0.85]), { chunk, shadow: false });
  } else kit.geo(SPH(0.2, 8, 5), key, M([x, y + 0.55, z], [0, 0, 0], [0.9, 0.5, 0.75]), { chunk });
}

// ---------------------------------------------------------------------------------------------- awnings / cloth
/** Sagging striped cloth between a back edge (at height y0) and a front edge (height y1), width w, depth d. Local frame: yaw. */
export function awning(kit, x, z, yaw, w, d, y0, y1, colors, { stripes = 6, valance = 0.22, sag = 0.12, shadow = true } = {}) {
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    const g = new THREE.PlaneGeometry(sw, d, 1, 3); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const lx = p.getX(k) + (-w / 2 + sw / 2 + i * sw), lz = p.getZ(k);
      const t = (lz + d / 2) / d; // 0 back -> 1 front
      const across = Math.sin(Math.PI * (lx + w / 2) / w);
      p.setXYZ(k, lx, y0 + (y1 - y0) * t - sag * Math.sin(Math.PI * t) * (0.5 + 0.5 * across) - 0.02 * Math.sin(lx * 9), lz);
    }
    g.computeVertexNormals();
    const key = awn(colors[i % colors.length]);
    // double-sided: add a flipped copy slightly below
    kit.geo(g, key, M([x, 0, z], [0, yaw, 0], [1, 1, 1]), { shadow });
    const gb = g.clone(); gb.scale(1, 1, 1); flip(gb); gb.translate(0, -0.012, 0);
    kit.geo(gb, key, M([x, 0, z], [0, yaw, 0], [1, 1, 1]), { shadow: false });
    if (valance > 0) {
      const vg = new THREE.PlaneGeometry(sw, valance, 1, 1); const vp = vg.attributes.position;
      for (let k = 0; k < vp.count; k++) if (vp.getY(k) < 0) vp.setY(k, vp.getY(k) - 0.05 * Math.cos((vp.getX(k) / sw) * Math.PI * 2));
      vg.translate(-w / 2 + sw / 2 + i * sw, y1 - valance / 2 - 0.01, d / 2);
      kit.geo(vg, key, M([x, 0, z], [0, yaw, 0], [1, 1, 1]), { shadow: false });
      const vb = vg.clone(); flip(vb); kit.geo(vb, key, M([x, 0, z], [0, yaw, 0], [1, 1, 1]), { shadow: false });
    }
  }
}
function flip(g) {
  const idx = g.index; if (idx) { const a = idx.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } }
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
}

// ---------------------------------------------------------------------------------------------- market stall
export function stall(kit, rng, x, z, yaw, { w = 2.4, d = 1.1, gy = 0, colors, goods = 'produce' } = {}) {
  const o = { rotY: yaw };
  const P = (lx, ly, lz) => { const [px, pz] = at(x, z, yaw, lx, lz); return [px, gy + ly, pz]; };
  const H = 2.35, top = 0.95;
  // posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const ph = sz < 0 ? H + 0.25 : H;
    kit.geo(UNIT_BOX, K.woodOld, M(P(sx * (w / 2 - 0.04), ph / 2, sz * (d / 2 - 0.04)), [0, yaw, 0], [0.07, ph, 0.07]), o);
  }
  // table: top + front/side skirts make it solid cover
  kit.geo(UNIT_BOX, K.woodOld, M(P(0, top, 0), [0, yaw, 0], [w, 0.05, d]), o);
  kit.geo(UNIT_BOX, K.wood, M(P(0, top / 2, d / 2 - 0.05), [0, yaw, 0], [w - 0.1, top - 0.05, 0.03]), o);
  kit.geo(UNIT_BOX, K.wood, M(P(0, top / 2, -d / 2 + 0.05), [0, yaw, 0], [w - 0.1, top - 0.05, 0.03]), o);
  for (const sx of [-1, 1]) kit.geo(UNIT_BOX, K.wood, M(P(sx * (w / 2 - 0.05), top / 2, 0), [0, yaw, 0], [0.03, top - 0.05, d - 0.1]), o);
  // cloth hanging in front of table
  const cl = colors?.[1] ?? AWNING[1];
  kit.geo(UNIT_BOX, awn(cl), M(P(0, top - 0.2, d / 2 + 0.01), [0.05, yaw, 0], [w + 0.02, 0.36, 0.01]), { ...o, shadow: false });
  // goods on top
  const ny = Math.floor(w / 0.6);
  for (let i = 0; i < ny; i++) {
    const lx = -w / 2 + 0.3 + i * (w - 0.6) / Math.max(1, ny - 1);
    if (goods === 'produce') { const [px, pz] = at(x, z, yaw, lx, d * 0.15); produceCrate(kit, rng, px, gy + top + 0.025, pz, yaw + (rng() - 0.5) * 0.2); const [qx, qz] = at(x, z, yaw, lx, -d * 0.22); produceCrate(kit, rng, qx, gy + top + 0.025, qz, yaw + (rng() - 0.5) * 0.2); }
    else if (goods === 'cloth') { const c = AWNING[Math.floor(rng() * AWNING.length)]; for (let j = 0; j < 3; j++) kit.geo(UNIT_BOX, awn(c ^ (j * 0x101010)), M(P(lx + (rng() - 0.5) * 0.1, top + 0.04 + j * 0.05, 0), [0, yaw + (rng() - 0.5) * 0.3, 0], [0.45, 0.05, 0.6]), { ...o, shadow: false }); }
    else { const [px, pz] = at(x, z, yaw, lx, 0); sack(kit, rng, px, gy + top + 0.025, pz, { open: true }); }
  }
  // crates under / beside
  const [ux, uz] = at(x, z, yaw, -w / 2 + 0.4, -d / 2 - 0.35); produceCrate(kit, rng, ux, gy, uz, yaw + 0.3);
  // awning: back high, front lower
  awning(kit, ...at(x, z, yaw, 0, 0.1), yaw, w + 0.5, d + 0.9, H + 0.25, H - 0.15, colors ?? [AWNING[0], AWNING[1]], { stripes: 5 });
  // hanging bulb string under awning (own glow material handled elsewhere) -> small bulbs
  kit.collider(x, gy + top / 2 + 0.01, z, w / 2, top / 2 + 0.01, d / 2, { surface: 'wood', cover: true, vaultable: true, penetrable: 0.6 }, yaw);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const [px, pz] = at(x, z, yaw, sx * (w / 2 - 0.04), sz * (d / 2 - 0.04)); kit.collider(px, gy + H / 2, pz, 0.05, H / 2, 0.05, { surface: 'wood' }, yaw); }
  kit.coverObj(x, z, w / 2, d / 2, yaw, top + 0.05, gy, { sides: 'long' });
}

// ---------------------------------------------------------------------------------------------- vehicles
const WHEEL_TORUS = () => cached('wtorus', () => new THREE.TorusGeometry(0.25, 0.045, 4, 18));
function carParts(type) {
  return cached('car' + type, () => {
    const L = type === 'pickup' ? 4.9 : type === 'hatch' ? 3.9 : 4.5, wb = L * 0.6, r = 0.33;
    const lower = new THREE.Shape();
    const f = -L / 2, b = L / 2;
    const beltF = type === 'pickup' ? 0.98 : 0.82;
    // rounded nose, crowned hood, rounded tail
    lower.moveTo(f + 0.05, 0.3); lower.quadraticCurveTo(f - 0.03, 0.42, f, 0.58); lower.quadraticCurveTo(f + 0.02, 0.76, f + 0.3, beltF);
    lower.quadraticCurveTo(-L * 0.28, beltF + 0.12, -L * 0.2, 0.98);
    lower.lineTo(b - 0.45, 1.0); lower.quadraticCurveTo(b - 0.02, 1.0, b, 0.78); lower.quadraticCurveTo(b + 0.02, 0.45, b - 0.05, 0.3);
    lower.lineTo(wb / 2 + r + 0.08, 0.3); lower.absarc(wb / 2, 0.33, r + 0.08, 0, Math.PI, false);
    lower.lineTo(-wb / 2 + r + 0.08, 0.28); lower.absarc(-wb / 2, 0.33, r + 0.08, 0, Math.PI, false);
    lower.closePath();
    const W = type === 'hatch' ? 1.66 : 1.76;
    const body = new THREE.ExtrudeGeometry(lower, { depth: W - 0.12, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2, curveSegments: 5 });
    body.translate(0, 0, -(W - 0.12) / 2);
    let cabin;
    if (type === 'pickup') cabin = [[-L * 0.2, 0.98], [-L * 0.08, 1.52], [L * 0.1, 1.52], [L * 0.12, 1.0]];
    else if (type === 'hatch') cabin = [[-L * 0.2, 0.98], [-0.05, 1.45], [b - 0.45, 1.42], [b - 0.15, 1.0]];
    else cabin = [[-L * 0.2, 0.98], [-0.25, 1.43], [0.85, 1.43], [b - 0.75, 1.0]];
    const lerp2 = (a, c, t) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
    const cs = new THREE.Shape(); cs.moveTo(...cabin[0]);
    cs.lineTo(...lerp2(cabin[0], cabin[1], 0.8)); cs.quadraticCurveTo(...cabin[1], ...lerp2(cabin[1], cabin[2], 0.18));
    cs.lineTo(...lerp2(cabin[1], cabin[2], 0.82)); cs.quadraticCurveTo(...cabin[2], ...lerp2(cabin[2], cabin[3], 0.22));
    cs.lineTo(...cabin[3]); cs.closePath();
    const cw = W - 0.34;
    const glass = new THREE.ExtrudeGeometry(cs, { depth: cw, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.04, bevelSegments: 1, curveSegments: 4 });
    glass.translate(0, 0, -cw / 2);
    // roof skin: thin slab following top edge
    const [p1, p2] = [cabin[1], cabin[2]];
    // roof skin: band following the rounded top of the greenhouse
    const topY = Math.max(p1[1], p2[1]);
    const tp = cs.getPoints(10).filter((q) => q.y >= topY - 0.1);
    tp.sort((a, c) => a.x - c.x);
    const rs = new THREE.Shape(); rs.moveTo(tp[0].x, tp[0].y + 0.035);
    for (const q of tp.slice(1)) rs.lineTo(q.x, q.y + 0.035);
    for (const q of tp.slice().reverse()) rs.lineTo(q.x, q.y - 0.035);
    rs.closePath();
    const roof = new THREE.ExtrudeGeometry(rs, { depth: cw + 0.04, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.03, bevelSegments: 1, curveSegments: 4 });
    roof.translate(0, 0, -(cw + 0.04) / 2);
    // pillars (A, B, C) as thin strips both sides
    const pil = [];
    const strip = (a, bb) => {
      const dx = bb[0] - a[0], dy = bb[1] - a[1], len = Math.hypot(dx, dy);
      for (const sz of [-1, 1]) { const g = new THREE.BoxGeometry(len, 0.08, 0.05); g.rotateZ(Math.atan2(dy, dx)); g.translate((a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2, sz * (cw / 2 + 0.035)); pil.push(g); }
    };
    strip(cabin[0], cabin[1]); strip(cabin[2], cabin[3]);
    const bx = (cabin[1][0] + cabin[2][0]) / 2 + 0.1; strip([bx, 0.99], [bx, cabin[1][1]]);
    strip([cabin[0][0] + 0.1, 0.99], [cabin[3][0] - 0.05, 0.99]);
    const pillars = mergeGeometries(pil);
    let bed = null;
    if (type === 'pickup') {
      const bp = [];
      const bl = b - 0.1 - L * 0.14;
      const bxm = L * 0.14 + bl / 2;
      for (const sz of [-1, 1]) { const g = new THREE.BoxGeometry(bl, 0.45, 0.06); g.translate(bxm, 1.18, sz * (W / 2 - 0.05)); bp.push(g); }
      const tg = new THREE.BoxGeometry(0.06, 0.45, W - 0.1); tg.translate(b - 0.08, 1.18, 0); bp.push(tg);
      const fg = new THREE.BoxGeometry(0.06, 0.5, W - 0.1); fg.translate(L * 0.14, 1.2, 0); bp.push(fg);
      bed = mergeGeometries(bp);
    }
    return { L, W, wb, r, body, glass, roof, pillars, bed, cabin };
  });
}
export function car(kit, rng, x, z, yaw, { type = 'sedan', color = 0xd8d6cf, burnt = false, gy = 0, roll = 0 } = {}) {
  const p = carParts(type);
  const drop = burnt ? -0.16 : 0;
  // car local frame: length along local X -> rotate so length runs along world Z for yaw=0 (front toward -Z)
  const base = compose([x, gy + drop, z], [roll, yaw - Math.PI / 2, 0], [1, 1, 1]);
  const T = (g, key, opts) => kit.geo(g, key, base, opts);
  const T2 = (g, key, pos, rot, scale, opts) => kit.geo(g, key, new THREE.Matrix4().multiplyMatrices(base, compose(pos, rot, scale)), opts);
  const bodyKey = burnt ? K.rust : mk('metal_painted', { color });
  T(p.body, bodyKey); T(p.roof, bodyKey); T(p.pillars, bodyKey);
  if (p.bed) T(p.bed, bodyKey);
  if (burnt) {
    // charred interior visible through empty window frames
    T2(UNIT_BOX, K.dark, [p.cabin[0][0] * 0.3 + 0.3, 1.05, 0], [0, 0, 0], [1.6, 0.25, p.W - 0.5]);
    T2(UNIT_BOX, mk('metal', { color: 0x2a2724 }), [0.2, 1.18, 0], [0, 0, -0.3], [0.1, 0.5, p.W - 0.6]);
  } else if (Q.ultra) {
    // visible interior through the glass: seats, headrests, dash, steering wheel, parcel shelf
    const c0 = p.cabin[0][0], c3 = p.cabin[3][0], seatK = mk('fabric', { color: 0x2c2a28 }), dashK = mk('plastic', { color: 0x1c1d1e });
    T2(UNIT_BOX, dashK, [c0 + 0.32, 1.02, 0], [0, 0, 0.25], [0.5, 0.16, p.W - 0.4]);
    T2(UNIT_BOX, dashK, [c0 + 0.9, 0.72, 0], [0, 0, 0], [Math.max(0.6, c3 - c0 - 0.9), 0.5, p.W - 0.35]);
    for (const sz of [-0.38, 0.38]) {
      T2(UNIT_BOX, seatK, [c0 + 1.05, 1.18, sz], [0, 0, -0.22], [0.12, 0.62, 0.5]);
      T2(UNIT_BOX, seatK, [c0 + 1.0, 1.55, sz], [0, 0, -0.2], [0.1, 0.18, 0.28]);
    }
    if (type !== 'pickup') T2(UNIT_BOX, seatK, [c3 - 0.38, 1.15, 0], [0, 0, -0.25], [0.12, 0.58, p.W - 0.45]);
    T2(WHEEL_TORUS(), dashK, [c0 + 0.62, 1.16, -0.38], [0, Math.PI / 2, 0.5], [0.72, 0.72, 0.5]);
    T(p.glass, K.glass, { shadow: false });
    // panel gaps: door seams, hood + boot lines
    for (const sz of [-1, 1]) for (const gx of [c0 + 0.05, (p.cabin[1][0] + p.cabin[2][0]) / 2 + 0.1, ...(type === 'pickup' ? [] : [c3 - 0.1])])
      T2(UNIT_BOX, K.dark, [gx, 0.66, sz * (p.W / 2 + 0.022)], [0, 0, 0], [0.012, 0.58, 0.006], { shadow: false });
    T2(UNIT_BOX, K.dark, [c0 - 0.55, 0.96, 0], [0, 0, -0.12], [0.012, 0.01, p.W - 0.3], { shadow: false });
  } else {
    T2(p.glass, mk('plastic', { color: 0x0d0f11 }), [0, 0, 0], [0, 0, 0], [0.995, 0.995, 0.99]);
    T(p.glass, K.glass, { shadow: false });
  }
  // wheel-well liners: stop the arches reading as see-through holes
  for (const sx of [-1, 1]) T2(CYL(p.r + 0.07, p.r + 0.07, p.W - 0.42, 12, true), K.dark, [sx * p.wb / 2, 0.36, 0], [Math.PI / 2, 0, 0], [1, 1, 1], { shadow: false });
  // wheels / rims
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wx = sx * p.wb / 2, wz = sz * (p.W / 2 - 0.12);
    const wy = burnt ? p.r * 0.62 - drop * 0.2 : p.r, so = sz * 0.115;
    if (!burnt) {
      T2(CYL(p.r - 0.04, p.r - 0.04, 0.2, 20, true), K.rubber, [wx, p.r, wz], [Math.PI / 2, 0, 0], [1, 1, 1]);
      T2(WHEEL_TORUS(), K.rubber, [wx, p.r, wz + so * 0.55], [0, 0, 0], [p.r / 0.29, p.r / 0.29, 1]);   // rounded sidewall
      T2(WHEEL_TORUS(), K.rubber, [wx, p.r, wz - so * 0.55], [0, 0, 0], [p.r / 0.29, p.r / 0.29, 1]);
    }
    T2(CYL(p.r * 0.6, p.r * 0.6, 0.21, 20), burnt ? K.rust : K.metal, [wx, wy, wz], [Math.PI / 2, 0, 0], [1, 1, 1]);
    T2(CYL(p.r * 0.5, p.r * 0.56, 0.02, 20), burnt ? K.rust : mk('metal', { color: 0x777777 }), [wx, wy, wz + so], [Math.PI / 2, 0, 0], [1, 1, 1]);
    for (let k = 0; k < 5; k++) { const a = k * 1.2566; T2(UNIT_BOX, burnt ? K.rust : K.metal, [wx + Math.cos(a) * p.r * 0.28, wy + Math.sin(a) * p.r * 0.28, wz + so * 1.08], [0, 0, a], [p.r * 0.5, 0.045, 0.025]); }
    T2(CYL(0.05, 0.05, 0.04, 12), K.metalDark, [wx, wy, wz + so * 1.12], [Math.PI / 2, 0, 0], [1, 1, 1]);
  }
  // bumpers, lights, plate, mirrors
  const f = -p.L / 2, b = p.L / 2;
  T2(UNIT_BOX, burnt ? K.rust : K.black, [f - 0.02, 0.42, 0], [0, 0, 0], [0.14, 0.16, p.W - 0.05]);
  T2(UNIT_BOX, burnt ? K.rust : K.black, [b + 0.02, 0.42, 0], [0, 0, 0], [0.14, 0.16, p.W - 0.05]);
  if (!burnt) {
    for (const sz of [-1, 1]) {
      T2(UNIT_BOX, mk('plastic', { color: 0xe8e6dc }), [f + 0.06, 0.66, sz * (p.W / 2 - 0.25)], [0, 0, 0.3], [0.08, 0.1, 0.32]);
      T2(UNIT_BOX, mk('plastic', { color: 0x9a1810 }), [b - 0.02, 0.78, sz * (p.W / 2 - 0.22)], [0, 0, 0], [0.06, 0.14, 0.26]);
      T2(UNIT_BOX, bodyKey, [p.cabin[0][0] + 0.15, 1.05, sz * (p.W / 2 + 0.06)], [0, 0, 0], [0.12, 0.1, 0.14]);
    }
    T2(UNIT_BOX, mk('plastic', { color: 0xe6e2cf }), [f - 0.1, 0.45, 0], [0, 0, 0], [0.02, 0.12, 0.45]);
  }
  // collision: lower body + cabin
  const hh = burnt ? 0.42 : 0.5;
  kit.collider(x, gy + hh, z, p.W / 2, hh, p.L / 2, { surface: 'metal', cover: true, penetrable: 0.2 }, yaw);
  const [cx, cz] = at(x, z, yaw, 0, (p.cabin[0][0] + p.cabin[3][0]) / 2);
  const ch = (burnt ? 1.28 : 1.45);
  kit.collider(cx, gy + (ch + 0.9) / 2, cz, p.W / 2 - 0.2, (ch - 0.9) / 2, Math.abs(p.cabin[3][0] - p.cabin[0][0]) / 2, { surface: burnt ? 'metal' : 'glass', cover: true }, yaw);
  kit.coverObj(x, z, p.W / 2, p.L / 2, yaw, burnt ? 1.3 : 1.45, gy);
  if (burnt) { // scorch + debris around
    for (let i = 0; i < 14; i++) { const [px, pz] = at(x, z, yaw, (rng() - 0.5) * 3, (rng() - 0.5) * 5.5); kit.geo(ICO(1, 0), rng() < 0.5 ? K.dark : K.rust, M([px, gy + 0.01, pz], [rng() * 3, rng() * 3, rng() * 3], [0.04 + rng() * 0.08, 0.02, 0.04 + rng() * 0.1]), { shadow: false }); }
  }
}

// ---------------------------------------------------------------------------------------------- burnt-out cargo truck (hero prop)
export function burntTruck(kit, rng, x, z, yaw, { gy = 0 } = {}) {
  const base = compose([x, gy, z], [0.03, yaw, -0.025], [1, 1, 1]);
  const T = (g, key, pos, rot = [0, 0, 0], scale = [1, 1, 1], o = {}) => kit.geo(g, key, new THREE.Matrix4().multiplyMatrices(base, compose(pos, rot, scale)), o);
  const B = (w, h, d, px, py, pz, key, rot) => T(UNIT_BOX, key, [px, py, pz], rot, [w, h, d]);
  const L = 7.0, W = 2.4;
  const char = mk('metal', { color: 0x2a2724 });
  // chassis rails + axles (truck faces -Z at yaw 0: cab at local -z)
  for (const sx of [-0.45, 0.45]) B(0.16, 0.22, L - 0.4, sx, 0.62, 0, K.rust);
  for (const az of [-2.4, 1.2, 2.5]) B(W - 0.3, 0.12, 0.12, 0, 0.5, az, K.rust);
  // wheels: bare scorched rims, one tyre remnant
  for (const az of [-2.4, 1.2, 2.5]) for (const sx of [-1, 1]) {
    T(CYL(0.36, 0.36, 0.3, 12), K.rust, [sx * (W / 2 - 0.12), 0.36, az], [0, 0, Math.PI / 2]);
    T(CYL(0.15, 0.15, 0.32, 8), char, [sx * (W / 2 - 0.1), 0.36, az], [0, 0, Math.PI / 2]);
    if (az === 2.5 && sx < 0) T(TYRE(), K.rubber, [sx * (W / 2 - 0.12), 0.45, az], [0, 0, Math.PI / 2], [1.65, 2.2, 1.65]);
  }
  // cab: lower box, sloped hood, roof, pillars, empty windows, gutted interior
  B(W, 1.1, 1.9, 0, 1.25, -2.45, K.rust);
  B(W - 0.1, 0.55, 1.0, 0, 1.05, -3.35, K.rust, [0.18, 0, 0]);
  B(W - 0.2, 0.08, 1.7, 0, 2.62, -2.4, K.rust, [0, 0, 0.04]);
  for (const sx of [-1, 1]) for (const pz of [-3.15, -1.62]) B(0.08, 0.86, 0.08, sx * (W / 2 - 0.12), 2.18, pz, K.rust);
  B(W - 0.25, 0.06, 0.08, 0, 1.78, -3.2, K.rust);
  B(W - 0.4, 0.6, 1.4, 0, 1.4, -2.3, K.dark);
  B(1.0, 0.05, 0.5, 0.35, 1.55, -2.0, char, [0.2, 0.3, 0]);
  B(0.04, 0.04, 0.5, -0.4, 1.95, -2.9, char, [0.6, 0, 0]);
  B(0.1, 0.35, 0.18, -W / 2 - 0.08, 2.1, -3.0, K.rust);
  // bumper + grille
  B(W + 0.1, 0.22, 0.14, 0, 0.72, -3.9, K.rust, [0, 0, 0.06]);
  for (let i = 0; i < 6; i++) B(0.05, 0.45, 0.04, -0.6 + i * 0.24, 1.08, -3.86, char);
  // cargo bed: floor + drop sides (one hanging open) + canvas hoops with burnt canvas tatters
  B(W, 0.12, 4.1, 0, 1.0, 1.25, K.rust);
  B(0.06, 0.55, 4.1, W / 2 - 0.03, 1.33, 1.25, K.rust);
  T(UNIT_BOX, K.rust, [-W / 2 - 0.25, 0.8, 1.25], [0, 0, -1.25], [0.06, 0.55, 4.1]);
  B(W, 0.55, 0.06, 0, 1.33, 3.28, K.rust); B(W, 0.85, 0.06, 0, 1.48, -0.78, K.rust);
  for (const hz of [-0.6, 0.8, 2.2, 3.2]) {
    const bend = rng() * 0.3;
    for (const sx of [-1, 1]) B(0.04, 1.2, 0.04, sx * (W / 2 - 0.04), 1.85, hz, K.rust, [0, 0, sx * bend * 0.5]);
    B(W, 0.04, 0.04, 0, 2.45 - bend * 0.4, hz, K.rust, [0, 0, bend * 0.3]);
  }
  for (let i = 0; i < 5; i++) B(0.6 + rng() * 0.6, 0.5 + rng() * 0.4, 0.02, (rng() - 0.5) * 1.5, 1.9, -0.6 + rng() * 3.6, mk('fabric', { color: 0x3a3428 }), [0, rng() * 3, (rng() - 0.5) * 0.5]);
  // cargo debris in the bed
  for (let i = 0; i < 6; i++) B(0.4 + rng() * 0.4, 0.2 + rng() * 0.25, 0.4 + rng() * 0.3, (rng() - 0.5) * 1.6, 1.2, -0.3 + rng() * 3.4, rng() < 0.5 ? K.dark : char, [0, rng() * 3, 0]);
  // scorch + oil + ash around
  for (let i = 0; i < 18; i++) { const [px, pz] = at(x, z, yaw, (rng() - 0.5) * 4.5, (rng() - 0.5) * 8.5); kit.geo(ICO(1, 0), rng() < 0.5 ? K.dark : K.rust, compose([px, gy + 0.01, pz], [rng() * 3, rng() * 3, rng() * 3], [0.05 + rng() * 0.1, 0.025, 0.05 + rng() * 0.12]), { shadow: false }); }
  // collision: chassis+bed block, cab block (high cover), dropped side
  const P = (lx, lz) => at(x, z, yaw, lx, lz);
  { const [cx, cz] = P(0, 1.25); kit.collider(cx, gy + 0.8, cz, W / 2, 0.8, 2.05, { surface: 'metal', cover: true, penetrable: 0.2 }, yaw); }
  { const [cx, cz] = P(0, -2.65); kit.collider(cx, gy + 1.33, cz, W / 2, 1.33, 1.3, { surface: 'metal', cover: true }, yaw); }
  kit.coverObj(...P(0, 1.25), W / 2, 2.05, yaw, 1.6, gy);
  kit.coverObj(...P(0, -2.65), W / 2, 1.3, yaw, 2.66, gy);
}

/** Instanced kerb debris: concrete/brick chunks, stones, flattened bottles and loose tyres. */
export function kerbDebris(kit, rng, zones) {
  const chunkG = cached('debrisChunk', () => { const g = new THREE.IcosahedronGeometry(1, 0); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 0.55); g.computeVertexNormals(); return g; });
  for (const zn of zones) {
    for (let i = 0; i < zn.n; i++) {
      const x = zn.x0 + rng() * (zn.x1 - zn.x0), zz = zn.z0 + rng() * (zn.z1 - zn.z0), s = 0.03 + Math.pow(rng(), 3) * 0.12;
      const brick = rng() < 0.3;
      kit.inst(brick ? 'dbBrick' : 'dbChunk', brick ? UNIT_BOX : chunkG, brick ? mk('brick') : K.rubble,
        M([x, zn.gy + s * 0.3, zz], [rng() * 0.6, rng() * 6, rng() * 0.6], brick ? [s * 2.2, s * 0.9, s * 1.1] : [s, s, s * (0.7 + rng() * 0.6)]), { shadow: false });
    }
  }
}
export function looseTyre(kit, rng, x, z, gy = 0, upright = false) {
  const yaw = rng() * 6;
  // An upright tyre in the driving lane left a capsule-trapping wedge beside the burnt car (z≈25); lay lane tyres flat (no collider).
  if (upright && Math.abs(x) < 4.6) upright = false;
  if (upright) { kit.inst('tyre', TYRE(), K.rubber, M([x, gy + 0.39, z], [Math.PI / 2 - 0.25, yaw, 0], [1, 1, 1])); kit.collider(x, gy + 0.37, z, 0.38, 0.37, 0.16, { surface: 'fabric' }, yaw); }
  else kit.inst('tyre', TYRE(), K.rubber, M([x, gy + 0.11, z], [(rng() - 0.5) * 0.15, yaw, 0], [1, 1, 1]));
}

// ---------------------------------------------------------------------------------------------- street furniture
export function lampPost(kit, x, z, yaw, gy, bulbMat) {
  kit.geo(CYL(0.07, 0.1, 6.2, 8), K.black, M([x, gy + 3.1, z], [0, 0, 0], [1, 1, 1]));
  kit.geo(CYL(0.16, 0.18, 0.5, 8), K.black, M([x, gy + 0.25, z], [0, 0, 0], [1, 1, 1]));
  const [ax, az] = at(x, z, yaw, 0, 0.8);
  kit.geo(UNIT_BOX, K.black, M([ax, gy + 6.15, az], [0, yaw, 0], [0.06, 0.06, 1.6]));
  const [hx, hz] = at(x, z, yaw, 0, 1.5);
  kit.geo(UNIT_BOX, K.black, M([hx, gy + 6.05, hz], [0, yaw, 0], [0.26, 0.12, 0.5]));
  if (bulbMat) kit.ownGeo(UNIT_BOX, bulbMat, M([hx, gy + 5.98, hz], [0, yaw, 0], [0.2, 0.02, 0.42]));
  kit.collider(x, gy + 3.1, z, 0.09, 3.1, 0.09, { surface: 'metal' });
}
export function hangingBulb(kit, x, y, z, len, bulbMat) {
  kit.geo(CYL(0.006, 0.006, len, 4), K.black, M([x, y - len / 2, z], [0, 0, 0], [1, 1, 1]), { shadow: false });
  kit.geo(CYL(0.025, 0.04, 0.08, 8), K.black, M([x, y - len - 0.02, z], [0, 0, 0], [1, 1, 1]), { shadow: false });
  if (bulbMat) kit.ownGeo(SPH(0.045, 7, 5), bulbMat, M([x, y - len - 0.09, z], [0, 0, 0], [1, 1.2, 1]));
}
export function bollard(kit, x, z, gy) {
  kit.geo(CYL(0.1, 0.12, 0.85, 10), K.black, M([x, gy + 0.425, z], [0, 0, 0], [1, 1, 1]));
  kit.geo(CYL(0.11, 0.11, 0.08, 10), mk('metal_painted', { color: 0xc8a32a }), M([x, gy + 0.7, z], [0, 0, 0], [1, 1, 1]), { shadow: false });
  kit.collider(x, gy + 0.425, z, 0.11, 0.425, 0.11, { surface: 'metal' });
}
const LEAF = () => cached('leafStrip', () => {
  // unit-length leaf along +Y, widest at 40%, arching outward (+Z) and curling at the tip
  const g = new THREE.PlaneGeometry(0.11, 1, 1, 4); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5, w = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.6);
    p.setXYZ(i, p.getX(i) * w * 1.6, t * 0.85, 0.32 * t * t + Math.abs(p.getX(i)) * 0.4);
  }
  g.computeVertexNormals(); return g;
});
const LEAF_B = () => cached('leafStripB', () => { const g = LEAF().clone(); const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i)); return g; });
export function pottedPlant(kit, rng, x, y, z, { size = 1, chunk = null, col = true } = {}) {
  const s = size;
  kit.geo(CYL(0.26 * s, 0.19 * s, 0.45 * s, 22), K.terracotta, M([x, y + 0.225 * s, z], [0, 0, 0], [1, 1, 1]), { chunk });
  kit.geo(CYL(0.28 * s, 0.28 * s, 0.05 * s, 22), K.terracotta, M([x, y + 0.45 * s, z], [0, 0, 0], [1, 1, 1]), { chunk });
  kit.geo(CYL(0.24 * s, 0.24 * s, 0.02, 12), K.dirt, M([x, y + 0.44 * s, z], [0, 0, 0], [1, 1, 1]), { chunk, shadow: false });
  // crossed, arching leaf blades (double-sided strips), dense rosette
  const n = 14 + Math.floor(rng() * 5);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng() * 0.4, tilt = 0.25 + rng() * 0.75, len = (0.45 + rng() * 0.4) * s;
    const g = LEAF(); const key = rng() < 0.5 ? K.leaf : K.leafDark;
    const m = M([x + Math.cos(a) * 0.05 * s, y + 0.46 * s, z + Math.sin(a) * 0.05 * s], [tilt, Math.PI / 2 - a, 0], [s * (0.8 + rng() * 0.5), len, s]);
    kit.geo(g, key, m, { chunk, uv: 'keep' }); kit.geo(LEAF_B(), key, m, { chunk, uv: 'keep', shadow: false });
  }
  if (col) kit.collider(x, y + 0.3 * s, z, 0.27 * s, 0.3 * s, 0.27 * s, { surface: 'dirt' });
}
export function trashBags(kit, rng, x, y, z, n = 3, { chunk = null } = {}) {
  for (let i = 0; i < n; i++) {
    const c = rng() < 0.7 ? K.trash : mk('plastic', { color: rng() < 0.5 ? 0x3a4a5a : 0x5a4a2a });
    kit.geo(SPH(0.28, 7, 5), c, M([x + (rng() - 0.5) * 0.8, y + 0.2, z + (rng() - 0.5) * 0.8], [rng(), rng() * 3, rng() * 0.4], [1 + rng() * 0.3, 0.75 + rng() * 0.3, 1]), { chunk });
  }
}
/** Rubble/debris pile: chunks of concrete & brick, a few bars, dust mound. */
export function rubble(kit, rng, x, z, rx, rz, h, { gy = 0, col = true, rebar = true, chunk = null } = {}) {
  // mound
  const mound = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const mp = mound.attributes.position;
  for (let i = 0; i < mp.count; i++) { const k = 1 + (rng() - 0.5) * 0.25; mp.setXYZ(i, mp.getX(i) * k, mp.getY(i) * (0.8 + rng() * 0.3), mp.getZ(i) * k); }
  mound.computeVertexNormals();
  kit.geo(mound, mk('dirt', { color: 0x9c8f7a }), M([x, gy - 0.02, z], [0, rng() * 3, 0], [rx * 0.92, h * 0.62, rz * 0.92]), { chunk });
  // mixed-size debris: many fist-sized bits, mid chunks, a few big broken blocks; heaped toward the centre
  const n = Math.floor(rx * rz * 16);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, rr = Math.pow(rng(), 0.7);
    const px = x + Math.cos(a) * rr * rx, pz = z + Math.sin(a) * rr * rz;
    const big = rng() < 0.12;
    const s = big ? 0.28 + rng() * 0.3 : 0.05 + Math.pow(rng(), 2) * 0.22;
    const ly = gy + h * 0.62 * (1 - rr * rr) + s * 0.25;
    const kind = rng();
    if (kind < 0.55 && !big) kit.geo(ICO(1, 0), rng() < 0.5 ? K.rubble : K.rubbleDark, M([px, ly, pz], [rng() * 3, rng() * 3, rng() * 3], [s, s * (0.65 + rng() * 0.3), s * (0.7 + rng() * 0.3)]), { chunk });
    else if (big && kind < 0.55) kit.geo(UNIT_BOX, K.rubble, M([px, ly, pz], [(rng() - 0.5) * 0.9, rng() * 3, (rng() - 0.5) * 0.9], [s * 1.8, s * 0.5, s * 1.2]), { chunk });
    else if (kind < 0.85) kit.geo(UNIT_BOX, rng() < 0.6 ? mk('brick') : K.rubble, M([px, ly, pz], [rng() * 3, rng() * 3, rng() * 3], [s * 1.6, s * 0.75, s * 0.8]), { chunk });
    else kit.geo(UNIT_BOX, K.rubble, M([px, ly, pz], [(rng() - 0.5) * 1.2, rng() * 3, (rng() - 0.5) * 1.2], [s * 2.2, s * 0.45, s * 1.6]), { chunk });
  }
  if (rebar) for (let i = 0; i < 6; i++) {
    const a = rng() * Math.PI * 2, rr = rng() * 0.6;
    kit.geo(CYL(0.012, 0.012, 1.4, 4), K.rust, M([x + Math.cos(a) * rr * rx, gy + h * 0.6, z + Math.sin(a) * rr * rz], [(rng() - 0.5) * 1.6, rng() * 3, (rng() - 0.5) * 1.6], [1, 1, 1]), { chunk, shadow: false });
  }
  if (col) {
    // stepped collider approximation of the mound
    kit.collider(x, gy + h * 0.25, z, rx * 0.85, h * 0.25, rz * 0.85, { surface: 'dirt', cover: h > 0.9 });
    kit.collider(x, gy + h * 0.6, z, rx * 0.55, h * 0.18, rz * 0.55, { surface: 'dirt', cover: h > 0.9 });
  }
}
export function litter(kit, rng, x0, x1, z0, z1, n, gy = 0) {
  for (let i = 0; i < n; i++) {
    const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0), c = Kit.chunkOf(z), k = rng();
    const o = { shadow: false, chunk: c };
    if (k < 0.45) kit.geo(cached('paperG', () => new THREE.PlaneGeometry(0.16, 0.22).rotateX(-Math.PI / 2)), K.paper, M([x, gy + 0.008, z], [(rng() - 0.5) * 0.2, rng() * 6, (rng() - 0.5) * 0.2], [0.6 + rng(), 1, 0.6 + rng()]), o);
    else if (k < 0.65) kit.geo(CYL(0.033, 0.033, 0.12, 8), mk('metal_painted', { color: rng() < 0.5 ? 0xb02a20 : 0x2a6a3a }), M([x, gy + 0.033, z], [0, rng() * 6, Math.PI / 2], [1, 1, 1]), o);
    else if (k < 0.8) kit.geo(CYL(0.035, 0.035, 0.26, 7), mk('plastic', { color: 0x4e5e3c }), M([x, gy + 0.035, z], [0, rng() * 6, Math.PI / 2], [1, 1, 1]), o);
    else if (k < 0.92) kit.geo(ICO(0.07, 0), K.rubble, M([x, gy + 0.03, z], [rng() * 3, rng() * 3, 0], [1 + rng() * 1.5, 0.6, 1 + rng()]), o);
    else if (k < 0.96) kit.geo(UNIT_BOX, K.cardboard, M([x, gy + 0.012, z], [0, rng() * 6, (rng() - 0.5) * 0.1], [0.25 + rng() * 0.2, 0.02, 0.2 + rng() * 0.2]), o);
  }
}

export { at, M, CYL, SPH, ICO, RBOX, cached, TYRE };
