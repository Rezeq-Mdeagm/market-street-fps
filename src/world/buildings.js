import * as THREE from 'three';
import { Face, mk, wallWithOpenings, compose, UNIT_BOX } from './kit.js';
import {
  K, AWNING, awn, awning, crate, shelfUnit, counter, plasticChair, roundTable, tyreStack, drum, sack, produceCrate,
  hangingBulb, pottedPlant, car, gasCylinder, at, M, CYL, SPH, cached, trashBags, pallet, sandbagWall,
} from './props.js';
import { FACADE, GROUND_H, STOREY_H, BACK_X, buildingHeight, ALLEYS, BUILDINGS } from './layout.js';

const TRIM = mk('concrete', { color: 0xcac2ae });
const TRIM_DARK = mk('concrete', { color: 0xa89c86 });
const PLINTH = mk('concrete', { color: 0x7e7668 });
const DARKWIN = mk('plaster_painted', { color: 0x10141e });
const SHOPDARK = mk('plaster_painted', { color: 0x54402e });
const INTERIOR = mk('plaster_painted', { color: 0xd8c49a });
const INTERIOR2 = mk('plaster_painted', { color: 0x93a89e });
const CEIL = mk('plaster', { color: 0xb8ae9c });
const ROOFTILE = mk('rooftile');
// Lit windows at dusk (merged own-geometry, 1 draw call each): warm rooms + rare cool TV glow.
export const LITWIN = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.1, 1.85, 0.82) }); LITWIN.name = 'map:litwin';
export const LITWIN_COOL = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 1.15, 2.1) }); LITWIN_COOL.name = 'map:litwin-cool';
const WIN_PLANE = new THREE.PlaneGeometry(1, 1);
// Deterministic hash (does not consume the map rng stream, so layout randomness is unchanged).
export const hash01 = (a, b, c) => { const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return x - Math.floor(x); };
function litPane(kit, F, u0, u1, v0, v1, w, seed) {
  const h = hash01(u0 * 3.1 + seed, v0 * 1.7, F.o.x + F.o.z);
  if (h > 0.44) return false;
  kit.ownGeo(WIN_PLANE, h < 0.07 ? LITWIN_COOL : LITWIN,
    F.mat([(u0 + u1) / 2, (v0 + v1) / 2, w], [0, 0, 0], [u1 - u0, v1 - v0, 1]));
  return true;
}
const RAWCON = mk('concrete', { color: 0xb5ada0 });
const SHUTTER = [mk('metal_painted', { color: 0x5b6b5e, variant: 1 }), mk('metal_painted', { color: 0x50657a, variant: 1 }), mk('rust', { variant: 1 }), mk('rust', { variant: 1 }), mk('metal_painted', { color: 0x8a8a84, variant: 1 })];
const WOODSH = [0x4f7275, 0x6d4a30, 0x41604a, 0x8a7a5c, 0x5d6a7c].map((c) => mk('metal_painted', { color: c }));
const CURTAIN = [0xb8a888, 0x8a3a30, 0x3a5a7a, 0xd8d0b8, 0x6a7a4a].map((c) => mk('fabric', { color: c }));
const ACKEY = mk('plastic', { color: 0xd6d3c8 });

// ------------------------------------------------------------------------------------------- cached geometries
function corrugated(w, h) {
  return cached(`corr${w.toFixed(2)},${h.toFixed(2)}`, () => {
    const n = Math.max(2, Math.round(h / 0.07));
    const g = new THREE.PlaneGeometry(w, h, 1, n); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const row = Math.round((p.getY(i) + h / 2) / (h / n)); p.setZ(i, (row % 2) * 0.018); }
    g.translate(0, h / 2, 0); g.computeVertexNormals(); return g;
  });
}
function leafGeo(wl, hl) {
  return cached(`leaf${wl.toFixed(2)},${hl.toFixed(2)}`, () => {
    const parts = [];
    const bx = (w, h, d, x, y, z) => { const b = new THREE.BoxGeometry(w, h, d); b.translate(x, y, z); parts.push(b); };
    bx(0.05, hl, 0.04, -wl / 2 + 0.025, hl / 2, 0); bx(0.05, hl, 0.04, wl / 2 - 0.025, hl / 2, 0);
    for (const y of [0.03, hl / 2, hl - 0.03]) bx(wl - 0.1, 0.06, 0.04, 0, y, 0);
    const n = Math.round((hl - 0.12) / 0.08);
    const z = new THREE.PlaneGeometry(wl - 0.1, hl - 0.12, 1, n); const p = z.attributes.position;
    for (let i = 0; i < p.count; i++) { const row = Math.round((p.getY(i) + (hl - 0.12) / 2) / ((hl - 0.12) / n)); p.setZ(i, (row % 2) * 0.022 - 0.011); }
    z.translate(0, hl / 2, 0); z.computeVertexNormals(); parts.push(z);
    const zb = z.clone(); const a = zb.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; }
    const nn = zb.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    parts.push(zb);
    return mergeAll(parts);
  });
}
function mergeAll(parts) {
  const ps = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of ps) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  let count = 0; for (const g of ps) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of ps) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}
export function atlasPlane(atlas, idx) {
  const r = atlas.rect(idx); const g = new THREE.PlaneGeometry(1, 1); const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, r.u0 + uv.getX(i) * (r.u1 - r.u0), r.v0 + uv.getY(i) * (r.v1 - r.v0));
  return g;
}

// ------------------------------------------------------------------------------------------- facade elements
/** Shutter leaf with hinge at (hingeU, v0); side -1 = left leaf (hinge on left edge), +1 = right leaf. a: 0 closed .. PI flat open */
function leaf(kit, F, hingeU, v0, wl, hl, side, a, key) {
  const du = side < 0 ? Math.cos(a) : -Math.cos(a), dw = Math.sin(a);
  const hw = a < 0.15 ? -0.07 : 0.025;
  const cu = hingeU + du * wl / 2, cw = hw + dw * wl / 2;
  const th = Math.atan2(-dw, du);
  kit.fgeo(F, leafGeo(wl, hl), key, [cu, v0, cw], [0, th, 0], [1, 1, 1], { uv: 'world' });
}

function acUnit(kit, F, u, v, w = 0) {
  kit.marks.push({ F, u0: u - 0.42, u1: u + 0.42, v0: v, v1: v + 0.55, ac: true });
  kit.fbox(F, u - 0.42, u + 0.42, v, v + 0.55, w, w + 0.3, ACKEY);
  kit.fgeo(F, CYL(0.19, 0.19, 0.02, 14), mk('plastic', { color: 0x2a2a2a }), [u - 0.1, v + 0.275, w + 0.305], [Math.PI / 2, 0, 0], [1, 1, 1], { shadow: false });
  for (let i = 0; i < 5; i++) kit.fbox(F, u - 0.32 + i * 0.045 + 0.4, u - 0.3 + i * 0.045 + 0.4, v + 0.08, v + 0.47, w + 0.3, w + 0.31, mk('plastic', { color: 0x8a8a84 }), { shadow: false });
  for (const du of [-0.3, 0.3]) kit.fbox(F, u + du - 0.02, u + du + 0.02, v - 0.05, v, w - 0.02, w + 0.34, K.rust, { shadow: false });
  // drip stain below
  kit.fbox(F, u - 0.06, u + 0.06, v - 0.6, v - 0.05, 0.001, 0.004, mk('plaster_painted', { color: 0x6a6052 }), { shadow: false });
}

/** Recessed window with frame, glass, interior darkness, sill, lintel, optional shutters/bars/AC. */
function recessedWindow(kit, F, u0, u1, v0, v1, style, rng, { raw = false, depth = 0.25, frameKey } = {}) {
  const r = rng;
  kit.marks.push({ F, u0, u1, v0, v1, win: true });
  const lit = style !== 'closed' && style !== 'tarp' && litPane(kit, F, u0, u1, v0, v1, -depth + 0.008, 1.3);
  if (!lit) kit.fbox(F, u0, u1, v0, v1, -depth + 0.005, -depth + 0.01, DARKWIN, { shadow: false });
  if (r() < 0.55) { // curtains
    const ck = r.pick(CURTAIN), cut = r() * 0.5;
    kit.fbox(F, u0, u0 + (u1 - u0) * (0.25 + cut * 0.5), v0, v1, -depth + 0.012, -depth + 0.018, ck, { shadow: false });
    if (r() < 0.6) kit.fbox(F, u1 - (u1 - u0) * (0.2 + r() * 0.2), u1, v0, v1, -depth + 0.012, -depth + 0.018, ck, { shadow: false });
  }
  const fk = frameKey ?? (raw ? K.metal : mk('metal_painted', { color: 0xd8d2c2 }));
  const broken = r() < 0.15;
  if (!broken) kit.fbox(F, u0, u1, v0, v1, -0.17, -0.165, K.glass, { shadow: false });
  const t = 0.055;
  kit.fbox(F, u0, u1, v1 - t, v1, -0.2, -0.13, fk); kit.fbox(F, u0, u1, v0, v0 + t, -0.2, -0.13, fk);
  kit.fbox(F, u0, u0 + t, v0, v1, -0.2, -0.13, fk); kit.fbox(F, u1 - t, u1, v0, v1, -0.2, -0.13, fk);
  kit.fbox(F, (u0 + u1) / 2 - 0.025, (u0 + u1) / 2 + 0.025, v0, v1, -0.19, -0.14, fk);
  if (!raw) kit.fbox(F, u0, u1, v0 + (v1 - v0) * 0.72, v0 + (v1 - v0) * 0.72 + 0.04, -0.19, -0.14, fk);
  // sill + lintel + surround
  kit.fbox(F, u0 - 0.1, u1 + 0.1, v0 - 0.07, v0, -0.06, 0.08, raw ? RAWCON : TRIM);
  if (!raw) {
    kit.fbox(F, u0 - 0.14, u1 + 0.14, v1, v1 + 0.2, 0, 0.05, TRIM);
    kit.fbox(F, u0 - 0.1, u0, v0, v1, 0, 0.025, TRIM); kit.fbox(F, u1, u1 + 0.1, v0, v1, 0, 0.025, TRIM);
  } else kit.fbox(F, u0 - 0.05, u1 + 0.05, v1, v1 + 0.18, 0, 0.03, RAWCON);
  const ww = u1 - u0, hl = v1 - v0;
  if (style === 'shut' || style === 'half' || style === 'closed') {
    const key = r.pick(WOODSH);
    const aL = style === 'closed' ? 0.02 : style === 'half' ? 1.2 + r() * 0.8 : Math.PI - 0.08;
    const aR = style === 'closed' ? 0.02 : style === 'half' ? (r() < 0.5 ? 0.02 : 2.0 + r() * 0.8) : Math.PI - 0.08;
    leaf(kit, F, u0 + (aL < 0.15 ? 0.0 : -0.0), v0 + 0.01, ww / 2 - 0.01, hl - 0.02, -1, aL, key);
    leaf(kit, F, u1, v0 + 0.01, ww / 2 - 0.01, hl - 0.02, 1, aR, key);
  } else if (style === 'bars') {
    const n = Math.max(3, Math.round(ww / 0.13));
    for (let i = 1; i < n; i++) { const u = u0 + i * ww / n; kit.fbox(F, u - 0.009, u + 0.009, v0 - 0.04, v1 + 0.04, 0.02, 0.038, K.black, { shadow: false }); }
    for (const v of [v0 + 0.15, v1 - 0.15]) kit.fbox(F, u0 - 0.04, u1 + 0.04, v - 0.02, v + 0.02, 0.038, 0.05, K.black, { shadow: false });
  } else if (style === 'tarp') {
    const g = new THREE.PlaneGeometry(ww + 0.1, hl + 0.1, 3, 3); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, (r() - 0.5) * 0.05 - 0.05);
    g.computeVertexNormals();
    kit.fgeo(F, g, mk('fabric', { color: r.pick([0x3c6a9a, 0xa8a89a, 0x4f6a3a]) }), [(u0 + u1) / 2, (v0 + v1) / 2, 0], [0, 0, 0], [1, 1, 1], { shadow: false });
  }
  // AC units: under the sill on upper storeys; beside the window on the first storey (keeps clear of shop signs/cornice)
  if (r() < 0.28) {
    if (v0 > GROUND_H + 2.0) acUnit(kit, F, (u0 + u1) / 2 + (r() - 0.5) * 0.3, v0 - 0.75, 0);
    else if (style !== 'shut' && style !== 'half') acUnit(kit, F, u1 + 0.62, v0 + 0.15, 0);
  }
}

/** Flat window on a back/side wall (no recess): dark pane, protruding frame & sill, optional bars/AC. */
function flatWindow(kit, F, u0, u1, v0, v1, rng, raw) {
  kit.marks.push({ F, u0, u1, v0, v1, win: true, flat: true });
  if (!litPane(kit, F, u0, u1, v0, v1, 0.006, 4.1)) kit.fbox(F, u0, u1, v0, v1, 0.0, 0.012, DARKWIN, { shadow: false });
  if (rng() < 0.4) kit.fbox(F, u0 + 0.05, u1 - 0.05, v0 + 0.05, v0 + (v1 - v0) * (0.4 + rng() * 0.5), 0.012, 0.016, rng.pick(CURTAIN), { shadow: false });
  const fk = raw ? K.metal : TRIM_DARK, t = 0.07;
  kit.fbox(F, u0 - t, u1 + t, v1, v1 + t, 0, 0.06, fk); kit.fbox(F, u0 - t, u1 + t, v0 - t, v0, 0, 0.09, fk);
  kit.fbox(F, u0 - t, u0, v0, v1, 0, 0.06, fk); kit.fbox(F, u1, u1 + t, v0, v1, 0, 0.06, fk);
  kit.fbox(F, (u0 + u1) / 2 - 0.02, (u0 + u1) / 2 + 0.02, v0, v1, 0, 0.04, fk);
  if (rng() < 0.45) {
    const ww = u1 - u0, n = Math.max(3, Math.round(ww / 0.14));
    for (let i = 1; i < n; i++) { const u = u0 + i * ww / n; kit.fbox(F, u - 0.009, u + 0.009, v0 - 0.03, v1 + 0.03, 0.07, 0.088, K.black, { shadow: false }); }
    kit.fbox(F, u0 - 0.04, u1 + 0.04, (v0 + v1) / 2 - 0.02, (v0 + v1) / 2 + 0.02, 0.088, 0.1, K.black, { shadow: false });
  }
  if (rng() < 0.3) acUnit(kit, F, u1 + 0.55, v0 + 0.2, 0);
}

function balcony(kit, F, u0, u1, v, rng, depth = 1.0, { col = false } = {}) {
  const a = u0 - 0.45, b = u1 + 0.45;
  kit.fbox(F, a, b, v - 0.18, v, 0, depth, TRIM, col ? { col: { surface: 'concrete' } } : {});
  kit.fbox(F, a - 0.02, b + 0.02, v - 0.22, v - 0.16, depth - 0.04, depth + 0.03, TRIM_DARK);
  // brackets
  for (const u of [a + 0.15, b - 0.15]) kit.fgeo(F, cached('bracket', () => { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(0.7, 0); s.lineTo(0, -0.45); s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false }); g.translate(0, 0, -0.06); g.rotateY(-Math.PI / 2); return g; }), TRIM_DARK, [u, v - 0.18, 0], [0, 0, 0], [1, 1, 1]);
  // railing: posts, top rail, balusters (front + sides)
  const rh = 1.02, rk = K.black;
  kit.fbox(F, a, b, v + rh - 0.04, v + rh, depth - 0.06, depth - 0.01, rk);
  kit.fbox(F, a, b, v + 0.08, v + 0.11, depth - 0.05, depth - 0.02, rk, { shadow: false });
  for (const u of [a, b - 0.05]) kit.fbox(F, u, u + 0.05, v + rh - 0.04, v + rh, 0, depth, rk);
  const n = Math.round((b - a) / 0.17);
  for (let i = 0; i <= n; i++) { const u = a + 0.02 + i * (b - a - 0.04) / n; kit.fbox(F, u - 0.008, u + 0.008, v, v + rh, depth - 0.045, depth - 0.03, rk, { shadow: true }); }
  for (const u of [a + 0.02, b - 0.02]) for (let i = 1; i < Math.round(depth / 0.12); i++) kit.fbox(F, u - 0.008, u + 0.008, v, v + rh, i * 0.12 - 0.008, i * 0.12 + 0.008, rk, { shadow: false });
  if (col) {
    kit.fcol(F, a, b, v, v + rh, depth - 0.06, depth, { surface: 'metal', cover: true });
    kit.fcol(F, a, a + 0.06, v, v + rh, 0, depth, { surface: 'metal' }); kit.fcol(F, b - 0.06, b, v, v + rh, 0, depth, { surface: 'metal' });
  }
  // life: plants, laundry, a dish
  if (rng() < 0.6) { const p = F.p(a + 0.35, v, depth - 0.3); pottedPlant(kit, rng, p.x, p.y, p.z, { size: 0.7, col: col }); }
  if (!col && rng() < 0.55) {
    // laundry line between side rails
    const lv = v + rh + 0.55;
    kit.fbox(F, a + 0.05, b - 0.05, lv, lv + 0.012, depth - 0.1, depth - 0.088, K.black, { shadow: false });
    let u = a + 0.25;
    while (u < b - 0.5) {
      const cw = 0.35 + rng() * 0.45, ch = 0.4 + rng() * 0.5;
      kit.fbox(F, u, u + cw, lv - ch, lv, depth - 0.1, depth - 0.09, mk('fabric', { color: rng.pick([0xe8e4da, 0x3a5a8a, 0xb03a2a, 0x5a6a3a, 0xd8b04a, 0x2a2a2a, 0x8a6aa0]) }), { shadow: true });
      u += cw + 0.08 + rng() * 0.25;
    }
  }
  if (rng() < 0.3) satDish(kit, F.p(b - 0.25, v + rh + 0.1, depth - 0.15), F.yaw + 0.6, 0.35);
}

export function satDish(kit, p, yaw, r = 0.45) {
  const g = cached('dish' + r, () => { const s = new THREE.SphereGeometry(r * 1.4, 14, 5, 0, Math.PI * 2, 0, 0.55); s.translate(0, -r * 1.4 * Math.cos(0.55), 0); s.rotateX(Math.PI / 2); return s; });
  kit.geo(g, mk('metal_painted', { color: 0xdedcd4 }), compose([p.x, p.y + r * 1.1, p.z], [-0.5, yaw, 0], [1, 1, 1]));
  kit.geo(UNIT_BOX, K.metalDark, compose([p.x, p.y + r * 0.55, p.z], [0, yaw, 0], [0.04, r * 1.1, 0.04]));
  const [ax, az] = at(p.x, p.z, yaw, 0, r * 0.7);
  kit.geo(UNIT_BOX, K.metalDark, compose([ax, p.y + r * 1.35, az], [0.9, yaw, 0], [0.025, 0.025, r * 1.3]), { shadow: false });
}
export function waterTank(kit, x, y, z, rng) {
  const c = rng.pick([0x1d1e20, 0xd8d6cf, 0x2a4a6a, 0x1d1e20]);
  const key = mk('plastic', { color: c });
  const tall = rng() < 0.6;
  if (tall) {
    kit.geo(CYL(0.55, 0.55, 1.15, 16), key, compose([x, y + 0.5 + 0.575, z]));
    kit.geo(CYL(0.22, 0.22, 0.12, 12), key, compose([x, y + 1.72, z]));
    for (let i = 0; i < 3; i++) kit.geo(CYL(0.565, 0.565, 0.03, 16), key, compose([x, y + 0.75 + i * 0.35, z]), { shadow: false });
  } else {
    kit.geo(CYL(0.5, 0.5, 1.5, 14), key, compose([x, y + 0.5 + 0.5, z], [0, rng() * 3, Math.PI / 2]));
  }
  // steel stand
  for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) kit.geo(UNIT_BOX, K.rust, compose([x + sx, y + 0.25, z + sz], [0, 0, 0], [0.05, 0.5, 0.05]));
  kit.geo(UNIT_BOX, K.rust, compose([x, y + 0.5, z], [0, 0, 0], [1.0, 0.05, 1.0]));
  kit.geo(CYL(0.025, 0.025, 2.5, 5), K.black, compose([x + 0.5, y + 0.25, z], [0, 0, Math.PI / 2.3]), { shadow: false });
}
function solarHeater(kit, x, y, z, yaw) {
  kit.geo(UNIT_BOX, mk('glass'), compose([x, y + 0.9, z], [-0.7, yaw, 0], [2.0, 0.06, 1.3]));
  kit.geo(UNIT_BOX, K.metal, compose([x, y + 0.88, z], [-0.7, yaw, 0], [2.06, 0.05, 1.36]));
  const [tx, tz] = at(x, z, yaw, 0, -0.55);
  kit.geo(CYL(0.25, 0.25, 2.0, 12), K.white, compose([tx, y + 1.45, tz], [0, yaw, Math.PI / 2]));
  for (const lx of [-0.9, 0.9]) { const [px, pz] = at(x, z, yaw, lx, 0); kit.geo(UNIT_BOX, K.metal, compose([px, y + 0.6, pz], [0, yaw, 0], [0.04, 1.2, 1.2])); }
}
export function cable(kit, a, b, sag, r = 0.012, opts = {}) {
  const pts = []; const n = 7;
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push(new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0))); }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, r, 3, false);
  kit.geo(g, K.black, null, { shadow: opts.shadow ?? true, uv: 'keep' });
}

// ------------------------------------------------------------------------------------------- the building
export function buildBuildings(kit, ctx) {
  for (const B of BUILDINGS) building(kit, ctx, B);
}

function isAlleySide(B, end) {
  const z = end === 0 ? B.z0 : B.z1;
  return ALLEYS.some((a) => a.s === B.s && (end === 0 ? a.z1 === z : a.z0 === z));
}

function building(kit, ctx, B) {
  const r = kit.rng, s = B.s;
  const fx = B.enter ? 8 : 8 + r.pick([0, 0, 0.2, 0.35]);
  B.fx = fx;
  const H = buildingHeight(B), L = B.z1 - B.z0, D = BACK_X - fx;
  const wall = B.raw ? mk('brick') : mk('plaster_painted', { color: FACADE[B.color] });
  const F = Face.span('x', s * fx, -s, B.z0, B.z1);
  const nb = Math.max(2, Math.round(L / 3.9)), bw = L / nb;
  const col = { surface: 'plaster' };
  B.H = H;

  // ---------------- ground floor
  if (!B.enter) groundShops(kit, ctx, B, F, wall, L, D, nb, bw);
  else if (B.enter === 'cafe') cafe(kit, ctx, B, F, wall, L, D);
  else if (B.enter === 'shop') shop(kit, ctx, B, F, wall, L, D);
  else if (B.enter === 'workshop') workshop(kit, ctx, B, F, wall, L, D);

  // ---------------- upper floors (street facade)
  const upperEnter = B.enter === 'workshop';
  const ups = [];
  const winRows = [];
  for (let st = 0; st < B.upper; st++) {
    const base = GROUND_H + st * STOREY_H;
    for (let i = 0; i < nb; i++) {
      const uc = (i + 0.5) * bw;
      if (upperEnter) continue;
      const balc = B.bal && r() < B.bal;
      const pair = !balc && bw > 3.6 && r() < 0.3;
      if (balc) {
        const w = 1.2; ups.push({ u0: uc - w / 2, u1: uc + w / 2, v0: base + 0.02, v1: base + 2.35, kind: 'door', base });
      } else if (pair) {
        for (const d of [-0.8, 0.8]) ups.push({ u0: uc + d - 0.45, u1: uc + d + 0.45, v0: base + 0.95, v1: base + 2.45, kind: 'win', base });
      } else {
        const w = r.pick([1.1, 1.2, 1.35]); ups.push({ u0: uc - w / 2, u1: uc + w / 2, v0: base + 0.95, v1: base + 2.5, kind: 'win', base });
      }
    }
  }
  if (!upperEnter) {
    wallWithOpenings(kit, F, 0, L, GROUND_H, H, -0.25, 0, ups, wall);
    kit.fbox(F, 0, L, GROUND_H, H, -0.25, -D, wall);
    kit.fcol(F, 0, L, GROUND_H - 0.3, H + 1.0, 0, -D, col);
    for (const o of ups) {
      if (o.kind === 'door') {
        recessedWindow(kit, F, o.u0, o.u1, o.v0, o.v1, r.pick(['shut', 'half', 'plain']), r, { raw: B.raw });
        balcony(kit, F, o.u0, o.u1, o.base + 0.02, r, 0.95);
      } else {
        const style = B.raw ? r.pick(['plain', 'plain', 'bars', 'tarp']) : r.pick(['shut', 'shut', 'half', 'closed', 'plain', 'bars']);
        recessedWindow(kit, F, o.u0, o.u1, o.v0, o.v1, style, r, { raw: B.raw });
      }
    }
  }

  // ---------------- facade articulation: string courses, pilasters / raw frame, cornice, parapet
  const parapetH = 1.0;
  if (B.raw) {
    for (let i = 0; i <= nb; i++) { const u = Math.min(L - 0.2, Math.max(0.2, i * bw)); kit.fbox(F, u - 0.2, u + 0.2, GROUND_H - 0.2, H + 0.25, 0, 0.06, RAWCON); }
    for (let st = 0; st <= B.upper; st++) { const v = GROUND_H + st * STOREY_H; kit.fbox(F, 0, L, v - 0.22, v + 0.08, 0, 0.07, RAWCON); }
    // unfinished top: rebar stubs above columns
    for (let i = 0; i <= nb; i++) { const u = Math.min(L - 0.2, Math.max(0.2, i * bw)); for (const du of [-0.1, 0.1]) for (const dw of [-0.1, -0.25]) kit.fgeo(F, CYL(0.012, 0.012, 1.1, 4), K.rust, [u + du, H + 0.8, dw], [(r() - 0.5) * 0.3, 0, (r() - 0.5) * 0.3], [1, 1, 1], { shadow: false }); }
    kit.fbox(F, 0, L, H, H + 0.45, -0.25, 0, RAWCON);
  } else {
    for (let st = 1; st < B.upper; st++) { const v = GROUND_H + st * STOREY_H; kit.fbox(F, 0, L, v - 0.05, v + 0.1, 0, 0.06, TRIM); }
    kit.fbox(F, 0, L, GROUND_H - 0.12, GROUND_H + 0.16, 0, 0.16, TRIM);
    kit.fbox(F, 0, L, GROUND_H + 0.16, GROUND_H + 0.22, 0, 0.08, TRIM_DARK);
    kit.fbox(F, 0, L, H - 0.34, H - 0.16, 0, 0.09, TRIM);
    kit.fbox(F, 0, L, H - 0.16, H + 0.04, 0, 0.22, TRIM);
    // corner quoins
    for (const u of [0, L - 0.35]) for (let v = GROUND_H + 0.3; v < H - 0.5; v += 0.6) kit.fbox(F, u, u + (Math.round(v / 0.6) % 2 ? 0.35 : 0.25), v, v + 0.5, 0, 0.03, TRIM);
    kit.fbox(F, 0, L, H, H + parapetH, -0.25, 0, wall);
    kit.fbox(F, -0.03, L + 0.03, H + parapetH, H + parapetH + 0.08, -0.3, 0.04, ROOFTILE);
  }
  // roof slab & side/back parapets
  const x0 = s * fx, x1 = s * BACK_X;
  kit.boxMinMax(x0 + s * 0.25, H, B.z0, x1, H + 0.06, B.z1, ROOFTILE, { shadow: false });
  const ph = B.raw ? 0.45 : parapetH;
  kit.boxMinMax(x1 - s * 0.25, H, B.z0, x1, H + ph, B.z1, wall);
  kit.boxMinMax(x0, H, B.z0, x1, H + ph, B.z0 + 0.25, wall);
  kit.boxMinMax(x0, H, B.z1 - 0.25, x1, H + ph, B.z1, wall);
  roofProps(kit, ctx, B, H, x0, x1);

  // ---------------- back facade & alley sides
  const BF = Face.span('x', s * BACK_X, s, B.z0, B.z1);
  backFacade(kit, ctx, B, BF, L, H);
  for (const end of [0, 1]) if (isAlleySide(B, end)) {
    const SF = Face.span('z', end === 0 ? B.z0 : B.z1, end === 0 ? -1 : 1, Math.min(x0, x1), Math.max(x0, x1));
    sideFacade(kit, ctx, B, SF, D, H);
  }

  // ---------------- facade cables & lamps
  const cv = GROUND_H + 0.35 + r() * 0.3;
  for (let k = 0; k < 2; k++) {
    const a = F.p(0.2, cv + k * 0.12, 0.1), b = F.p(L - 0.2, cv + k * 0.12 + (r() - 0.5) * 0.3, 0.1);
    cable(kit, a, b, 0.15 + r() * 0.25, 0.012, { shadow: false });
  }
  // vertical downpipe at one end of the facade
  const pu = r() < 0.5 ? 0.15 : L - 0.15;
  kit.fgeo(F, CYL(0.05, 0.05, H, 8), mk('metal_painted', { color: 0x6a6a62 }), [pu, H / 2, 0.08], [0, 0, 0], [1, 1, 1]);
  ctx.facades.push({ B, F, L, H });
}

// ------------------------------------------------------------------------------------------- ground floor shops (non-enterable)
function groundShops(kit, ctx, B, F, wall, L, D, nb, bw) {
  const r = kit.rng;
  const col = { surface: 'plaster' };
  const VD = 2.2; // fake shop depth
  const ops = [];
  const types = ['closed', 'half', 'open', 'glazed'];
  for (let i = 0; i < nb; i++) {
    let t = r.pick(types);
    if (i === 0 && r() < 0.5) t = 'closed';
    const pier = 0.32;
    ops.push({ u0: i * bw + pier, u1: (i + 1) * bw - pier, v0: 0.15, v1: 3.1, type: t, i });
  }
  wallWithOpenings(kit, F, 0, L, 0, GROUND_H, -0.3, 0, ops, wall, { col });
  // stone plinth on piers + pilaster strips
  let prev = 0;
  for (const o of [...ops, { u0: L, u1: L }]) {
    if (o.u0 - prev > 0.05) {
      kit.fbox(F, prev, o.u0, 0, 0.6, 0, 0.045, PLINTH);
      if (!B.raw) kit.fbox(F, prev + 0.04, o.u0 - 0.04, 0.6, GROUND_H - 0.12, 0, 0.035, wall);
    }
    prev = o.u1;
  }
  // core + fake interior
  kit.fbox(F, 0, L, 0, GROUND_H, -VD, -D, wall, { col });
  kit.fbox(F, 0.3, L - 0.3, 0.15, 3.45, -VD + 0.06, -VD, SHOPDARK, { shadow: false });
  kit.fbox(F, 0, L, 0.1, 0.155, -0.3, -VD, K.tile, { shadow: false });
  kit.fbox(F, 0, L, 3.35, 3.45, -0.3, -VD, CEIL);
  kit.fbox(F, 0, 0.3, 0, GROUND_H, -0.3, -VD, wall, { col }); kit.fbox(F, L - 0.3, L, 0, GROUND_H, -0.3, -VD, wall, { col });
  for (let i = 1; i < nb; i++) kit.fbox(F, i * bw - 0.08, i * bw + 0.08, 0.15, 3.35, -0.3, -VD, SHOPDARK, { col });
  let signUsed = false;
  for (const o of ops) {
    const sk = r.pick(SHUTTER), uc = (o.u0 + o.u1) / 2, w = o.u1 - o.u0;
    // shutter housing
    if (o.type !== 'glazed') kit.fbox(F, o.u0 - 0.04, o.u1 + 0.04, 2.84, 3.12, -0.2, 0.04, sk);
    if (o.type === 'closed' || o.type === 'half') {
      const gap = o.type === 'half' ? 0.7 + r() * 0.25 : 0.15;
      const hh = 2.84 - gap;
      kit.fgeo(F, corrugated(w, hh), sk, [uc, gap, -0.12], [0, 0, 0], [1, 1, 1]);
      kit.fbox(F, o.u0, o.u1, gap - 0.02, gap + 0.06, -0.14, -0.07, K.metalDark);
      for (const u of [o.u0, o.u1 - 0.06]) kit.fbox(F, u, u + 0.06, 0.15, 2.84, -0.16, -0.06, K.metalDark);
      if (o.type === 'closed') { kit.fbox(F, uc - 0.05, uc + 0.05, 0.22, 0.34, -0.07, -0.02, K.metal); }
      kit.fcol(F, o.u0, o.u1, gap, 3.1, -0.2, -0.06, { surface: 'metal', penetrable: 0.3 });
      if (o.type === 'closed') kit.fcol(F, o.u0, o.u1, 0.15, gap + 0.01, -0.2, -0.06, { surface: 'metal' });
      else { kit.fcol(F, o.u0, o.u1, 0, 0.15, -0.2, -0.06, { surface: 'metal' }); } // under-gap stays open visually; low clearance blocks players by height
      // posters / graffiti on some closed shutters
      if (r() < 0.35) kit.ownGeo(atlasPlane(ctx.atlas, r() < 0.5 ? 18 : 19), ctx.atlas.material, F.mat([uc + (r() - 0.5) * 0.4, gap + hh * 0.55, -0.095], [0, 0, 0], [Math.min(w - 0.2, 2.2), 0.55, 1]));
      shopContents(kit, ctx, F, o, VD, r, false);
    } else if (o.type === 'open') {
      shopContents(kit, ctx, F, o, VD, r, true);
      kit.fcol(F, o.u0, o.u1, 0, 0.15, -0.2, -0.06, { surface: 'concrete' });
    } else {
      // glazed shopfront: low wall, glass, frame, door
      kit.fbox(F, o.u0, o.u1, 0.15, 0.65, -0.25, -0.1, PLINTH);
      const dw = 1.0, du = r() < 0.5 ? o.u0 + 0.1 : o.u1 - 0.1 - dw;
      kit.fbox(F, o.u0, o.u1, 0.65, 2.9, -0.2, -0.19, K.glass, { shadow: false });
      for (const u of [o.u0, du, du + dw, o.u1 - 0.06]) kit.fbox(F, u, u + 0.06, 0.15, 3.0, -0.22, -0.14, K.metalDark);
      kit.fbox(F, o.u0, o.u1, 2.86, 3.1, -0.22, -0.12, K.metalDark); kit.fbox(F, o.u0, o.u1, 0.62, 0.68, -0.22, -0.12, K.metalDark);
      kit.fbox(F, o.u0, o.u1, 2.3, 2.36, -0.21, -0.15, K.metalDark);
      kit.fbox(F, du, du + dw, 0.15, 2.3, -0.21, -0.2, K.glass, { shadow: false });
      kit.fcol(F, o.u0, o.u1, 0, 3.1, -0.22, -0.12, { surface: 'glass' });
      shopContents(kit, ctx, F, o, VD, r, false);
    }
    if (o.type !== 'closed' && !signUsed || r() < 0.4) {
      signUsed = true;
      const idx = ctx.nextSign();
      kit.fbox(F, o.u0 - 0.1, o.u1 + 0.1, 3.2, 3.86, 0, 0.07, K.black);
      kit.ownGeo(atlasPlane(ctx.atlas, idx), ctx.atlas.material, F.mat([uc, 3.53, 0.075], [0, 0, 0], [w + 0.1, 0.6, 1]));
    }
    if ((o.type === 'open' || (o.type === 'half' && r() < 0.5)) && r() < 0.8) {
      const d = 1.5 + r() * 0.4, p = F.p(uc, 0, d / 2);
      const c = r.pick(AWNING), c2 = r() < 0.5 ? AWNING[1] : r.pick(AWNING);
      awning(kit, p.x, p.z, F.yaw, w + 0.3, d, 3.15, 2.55, [c, c2], { stripes: Math.max(3, Math.round(w / 0.5)) });
      // awning arms
      for (const u of [o.u0, o.u1]) kit.fgeo(F, UNIT_BOX, K.black, [u, 2.85, d / 2], [Math.atan2(0.6, d), 0, 0], [0.025, 0.025, d * 1.1], { shadow: false });
    }
  }
}

function shopContents(kit, ctx, F, o, VD, r, open) {
  const uc = (o.u0 + o.u1) / 2, w = o.u1 - o.u0;
  // back shelves
  const ps = F.p(uc, 0.155, -VD + 0.35);
  shelfUnit(kit, r, ps.x, ps.y, ps.z, w - 0.4, 2.2, 0.5, F.yaw, { col: true });
  if (ctx.bulb) { const pb = F.p(uc, 3.35, -VD / 2); hangingBulb(kit, pb.x, pb.y, pb.z, 0.5, ctx.bulb); }
  if (open) {
    // display goods spilling onto the sidewalk
    const kind = r();
    if (kind < 0.4) {
      for (let k = 0; k < 3; k++) { const p = F.p(o.u0 + 0.4 + k * (w - 0.8) / 2, 0.15, 0.45); crate(kit, p.x, 0.15, p.z, 0.55, 0.32, 0.4, F.yaw + (r() - 0.5) * 0.2); produceCrate(kit, r, p.x, 0.47, p.z, F.yaw); }
    } else if (kind < 0.7) {
      for (let k = 0; k < 4; k++) { const p = F.p(o.u0 + 0.35 + k * (w - 0.7) / 3, 0.15, 0.35 + (k % 2) * 0.1); sack(kit, r, p.x, 0.15, p.z, { open: true, color: r.pick([0xb8a57c, 0xd8ccb0, 0x9a8a64]) }); }
      kit.fcol(F, o.u0 + 0.1, o.u1 - 0.1, 0.15, 0.75, 0.1, 0.6, { surface: 'fabric' });
    } else {
      // hanging goods (bags/rugs) on the door frame + stacked buckets
      for (let k = 0; k < 4; k++) { const u = o.u0 + 0.25 + k * (w - 0.5) / 3; kit.fbox(F, u - 0.15, u + 0.15, 1.9 + r() * 0.2, 2.75, 0.02, 0.05, awn(r.pick(AWNING)), { shadow: false }); }
      const p = F.p(o.u0 + 0.4, 0.15, 0.4); plasticChair(kit, p.x, 0.15, p.z, F.yaw + Math.PI + (r() - 0.5), K.chairW);
    }
    // counter inside
    const pc = F.p(uc + (r() - 0.5) * 0.6, 0.155, -0.9);
    counter(kit, pc.x, pc.y, pc.z, Math.min(1.8, w - 0.8), 0.95, 0.5, F.yaw, { cover: false });
  } else if (r() < 0.6) {
    const p = F.p(uc + (r() - 0.5) * (w - 1), 0.155, -VD * 0.5); crate(kit, p.x, p.y, p.z, 0.6, 0.5, 0.5, F.yaw + r(), { col: true });
  }
}

// ------------------------------------------------------------------------------------------- enterable shells
function shellGround(kit, ctx, B, F, wall, L, D, street, back, { interior = INTERIOR, floor = K.tile, slabHole = null } = {}) {
  const s = B.s, col = { surface: 'plaster' };
  wallWithOpenings(kit, F, 0, L, 0, GROUND_H, -0.3, 0, street, wall, { col });
  wallWithOpenings(kit, F, 0.3, L - 0.3, 0.15, GROUND_H - 0.25, -0.36, -0.3, street, interior);
  // plinth on solid parts
  let prev = 0;
  for (const o of [...street.filter((o) => o.v0 < 0.7).sort((a, b) => a.u0 - b.u0), { u0: L, u1: L }]) { if (o.u0 - prev > 0.05) kit.fbox(F, prev, o.u0, 0, 0.6, 0, 0.045, PLINTH); prev = o.u1; }
  for (const o of street) {
    // reveals + frames on openings
    kit.fbox(F, o.u0 - 0.12, o.u1 + 0.12, o.v1, o.v1 + 0.22, 0, 0.06, TRIM);
    if (o.v0 > 0.3) kit.fbox(F, o.u0 - 0.08, o.u1 + 0.08, o.v0 - 0.08, o.v0, -0.36, 0.08, TRIM);
  }
  const BF = Face.span('x', s * BACK_X, s, B.z0, B.z1);
  wallWithOpenings(kit, BF, 0, L, 0, GROUND_H, -0.3, 0, back, wall, { col });
  wallWithOpenings(kit, BF, 0.3, L - 0.3, 0.15, GROUND_H - 0.25, -0.36, -0.3, back, interior);
  const x0 = s * (8 + 0.3), x1 = s * (BACK_X - 0.3);
  // side walls (+ interior lining)
  kit.boxMinMax(s * 8, 0, B.z0, s * BACK_X, GROUND_H, B.z0 + 0.3, wall, { col });
  kit.boxMinMax(s * 8, 0, B.z1 - 0.3, s * BACK_X, GROUND_H, B.z1, wall, { col });
  kit.boxMinMax(x0, 0.15, B.z0 + 0.3, x1, GROUND_H - 0.25, B.z0 + 0.36, interior);
  kit.boxMinMax(x0, 0.15, B.z1 - 0.36, x1, GROUND_H - 0.25, B.z1 - 0.3, interior);
  // skirting
  kit.boxMinMax(x0 - s * 0.06, 0.15, B.z0 + 0.36, x1 + s * 0.06, 0.27, B.z0 + 0.38, K.woodDark, { shadow: false });
  kit.boxMinMax(x0 - s * 0.06, 0.15, B.z1 - 0.38, x1 + s * 0.06, 0.27, B.z1 - 0.36, K.woodDark, { shadow: false });
  // floor
  kit.boxMinMax(x0, 0.1, B.z0 + 0.3, x1, 0.155, B.z1 - 0.3, floor, { shadow: false });
  // ceiling slab (with optional hole)
  const slab = (za, zb, xa, xb) => { kit.boxMinMax(xa, GROUND_H - 0.25, za, xb, GROUND_H + 0.15, zb, CEIL, { col: { surface: 'concrete' } }); };
  if (!slabHole) slab(B.z0, B.z1, s * 8, s * BACK_X);
  else slabHole(slab);
  const box = new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), 0.15, B.z0 + 0.36), new THREE.Vector3(Math.max(x0, x1), GROUND_H - 0.25, B.z1 - 0.36));
  ctx.interiors.push(box);
  dressInterior(kit, kit.rng, box);
  // door / window trim on the inside + thresholds
  for (const o of [...street]) if (o.v0 < 0.3) kit.fbox(F, o.u0, o.u1, 0.1, 0.17, 0.02, -0.36, PLINTH, { shadow: false });
  for (const o of back) if (o.v0 < 0.3) kit.fbox(BF, o.u0, o.u1, 0.1, 0.17, 0.02, -0.36, PLINTH, { shadow: false });
  // ceiling lamps
  return { x0, x1, BF, box };
}
/** world point from depth (metres from facade inward) and z */
const WX = (B, d) => B.s * (8 + d);

function doorLeafOpen(kit, F, o, side = -1, key = K.woodDark) {
  const w = o.u1 - o.u0, hl = o.v1 - o.v0 - 0.05;
  // leaf swung inward against the inner face of the wall
  const hu = side < 0 ? o.u0 : o.u1;
  const u = hu + (side < 0 ? 0.03 : -0.03);
  kit.fbox(F, u - 0.025, u + 0.025, o.v0, o.v0 + hl, -0.4, -0.4 - w * 0.96, key);
  kit.fbox(F, u - 0.03, u + 0.03, o.v0 + hl * 0.48, o.v0 + hl * 0.52, -0.5, -0.56, K.metal, { shadow: false });
}

function cafe(kit, ctx, B, F, wall, L, D) {
  const r = kit.rng;
  const street = [
    { u0: 0.9, u1: 4.3, v0: 0.95, v1: 2.95 },
    { u0: 5.2, u1: 6.8, v0: 0.15, v1: 2.6 },
    { u0: 7.7, u1: 11.1, v0: 0.95, v1: 2.95 },
  ];
  const back = [{ u0: 2.0, u1: 3.0, v0: 0.15, v1: 2.3 }];
  const sh = shellGround(kit, ctx, B, F, wall, L, D, street, back, { interior: mk('plaster_painted', { color: 0xc9b48e }) });
  // window frames: broken glass remnants & frames, café is shoot-through
  for (const o of [street[0], street[2]]) {
    for (const u of [o.u0, o.u1 - 0.06, (o.u0 + o.u1) / 2 - 0.03]) kit.fbox(F, u, u + 0.06, o.v0, o.v1, -0.2, -0.12, K.metalDark);
    kit.fbox(F, o.u0, o.u1, o.v1 - 0.06, o.v1, -0.2, -0.12, K.metalDark);
    // shards
    for (let k = 0; k < 3; k++) {
      const g = new THREE.BufferGeometry(); const u = o.u0 + 0.06 + r() * 0.2, v = o.v1 - 0.06;
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.25 + r() * 0.3, 0, 0, 0.05, -0.2 - r() * 0.35, 0], 3)); g.computeVertexNormals();
      kit.fgeo(F, g, K.glass, [k === 1 ? o.u1 - 0.5 : u, k === 2 ? o.v0 + 0.25 : v, -0.16], [0, 0, k === 2 ? Math.PI : 0], [1, 1, 1], { shadow: false });
    }
  }
  doorLeafOpen(kit, F, street[1], -1, mk('wood', { color: 0x6a3a22 }));
  // sign + awning + shutters housing
  kit.fbox(F, 0.8, L - 0.8, 3.18, 3.88, 0, 0.08, K.black);
  kit.ownGeo(atlasPlane(ctx.atlas, 1), ctx.atlas.material, F.mat([L / 2, 3.53, 0.085], [0, 0, 0], [L - 1.7, 0.62, 1]));
  for (const o of [street[0], street[2]]) { const p = F.p((o.u0 + o.u1) / 2, 0, 0.9); awning(kit, p.x, p.z, F.yaw, o.u1 - o.u0 + 0.4, 1.8, 3.12, 2.6, [0xc22440, AWNING[1]], { stripes: 7 }); }
  // counter along back wall
  const z0 = B.z0, z1 = B.z1;
  const cd = 8.6;
  counter(kit, WX(B, cd), 0.155, (z0 + z1) / 2 + 1.2, 6.5, 1.08, 0.65, Math.PI / 2, { front: mk('wood', { color: 0x5a3420 }), top: mk('concrete', { color: 0xe8e0d0 }) });
  counter(kit, WX(B, cd - 1.6), 0.155, (z0 + z1) / 2 + 4.15, 2.6, 1.08, 0.65, 0, { front: mk('wood', { color: 0x5a3420 }), top: mk('concrete', { color: 0xe8e0d0 }) });
  // espresso machine, register, jars
  kit.box(WX(B, cd), 0.155 + 1.08 + 0.22, z0 + 5.0, 0.5, 0.44, 0.7, K.metal);
  kit.box(WX(B, cd), 0.155 + 1.08 + 0.46, z0 + 5.0, 0.52, 0.05, 0.72, K.black);
  for (let k = 0; k < 4; k++) kit.geo(CYL(0.08, 0.08, 0.25, 10), K.glass, compose([WX(B, cd), 1.36, z0 + 6.2 + k * 0.25]));
  // cash register (tilted display) at the counter end
  kit.box(WX(B, cd), 1.29, z0 + 3.8, 0.3, 0.1, 0.34, mk('plastic', { color: 0x8a8a84 }));
  kit.box(WX(B, cd) + 0.05, 1.42, z0 + 3.8, 0.04, 0.16, 0.26, mk('plastic', { color: 0x2a2c2e }), { rot: [0, 0, -0.4] });
  // back shelves with bottles + menu board
  shelfUnit(kit, r, WX(B, D - 0.65), 0.155, (z0 + z1) / 2 + 1.0, 4.5, 2.3, 0.4, -B.s * Math.PI / 2, { col: true });
  const MF = Face.span('x', B.s * (BACK_X - 0.37), -B.s, z0, z1);
  kit.ownGeo(atlasPlane(ctx.atlas, 16), ctx.atlas.material, MF.mat([L / 2 + 0.5 * (B.s < 0 ? -1 : 1), 2.95, 0.02], [0, 0, 0], [2.4, 0.6, 1]));
  // TV on bracket
  kit.box(WX(B, 2.5), 2.9, z1 - 0.42, 0.9, 0.55, 0.06, K.black);
  // tables + chairs
  const tables = [[2.0, 1.8], [4.6, 3.0], [2.2, 8.9], [5.0, 6.6], [5.2, 9.8], [2.4, 11.0]];
  for (const [d, dz] of tables) {
    const x = WX(B, d), z = z0 + dz;
    roundTable(kit, x, 0.155, z, mk('metal_painted', { color: 0xd8d0c0 }), { r: 0.38 });
    for (let k = 0; k < 3; k++) { const a = k * 2.1 + r() * 0.6; plasticChair(kit, x + Math.sin(a) * 0.72, 0.155, z + Math.cos(a) * 0.72, a + Math.PI + (r() - 0.5) * 0.4, r.pick([K.chairW, K.chairR, K.chairW])); }
    // tea glasses
    kit.geo(CYL(0.025, 0.02, 0.08, 8), K.glass, compose([x + 0.1, 0.155 + 0.8, z]), { shadow: false });
  }
  // one overturned table + chair (firefight aftermath) as cover near window
  kit.box(WX(B, 1.2), 0.155 + 0.4, z0 + 8.0, 0.05, 0.8, 0.8, mk('metal_painted', { color: 0xd8d0c0 }), { rotY: 0.1, col: { surface: 'metal', cover: true } });
  // hookahs
  for (const [d, dz] of [[4.6, 3.0], [5.0, 6.6]]) { const x = WX(B, d) + 0.5, z = z0 + dz + 0.5; kit.geo(CYL(0.1, 0.13, 0.3, 10), K.glass, compose([x, 0.3, z])); kit.geo(CYL(0.015, 0.015, 0.5, 5), mk('metal_painted', { color: 0xb89a3a }), compose([x, 0.7, z])); }
  // ceiling fans + bulbs
  for (const dz of [3, 8]) {
    const x = WX(B, 4), z = z0 + dz, y = GROUND_H - 0.25;
    kit.geo(CYL(0.02, 0.02, 0.45, 6), K.black, compose([x, y - 0.22, z]));
    kit.geo(CYL(0.12, 0.12, 0.12, 10), K.black, compose([x, y - 0.5, z]));
    for (let k = 0; k < 3; k++) kit.box(x, y - 0.52, z, 0.12, 0.012, 1.2, K.woodDark, { rotY: k * 2.094 + 0.3, shadow: false });
  }
  if (ctx.bulb) for (const [d, dz] of [[2, 1.5], [6.5, 6], [2, 10], [8.6, 3], [8.6, 9]]) hangingBulb(kit, WX(B, d), GROUND_H - 0.25, z0 + dz, 0.7, ctx.bulb);
  // fridge
  kit.box(WX(B, D - 0.8), 0.155 + 0.95, z1 - 1.0, 0.7, 1.9, 0.7, K.white, { col: { surface: 'metal', cover: true } });
  kit.box(WX(B, D - 1.16), 0.155 + 1.0, z1 - 1.0, 0.02, 1.5, 0.55, K.glass, { shadow: false });
  // clutter: stacked chairs, bottle crates behind the counter, carton piles, debris under the windows
  stackedChairs(kit, WX(B, 7.2), 0.155, z0 + 1.0, 0.3, 5, K.chairW);
  stackedChairs(kit, WX(B, 7.0), 0.155, z0 + 1.9, -0.2, 3, K.chairR);
  for (let k = 0; k < 3; k++) crate(kit, WX(B, 10.3), 0.155 + (k === 2 ? 0.32 : 0), z0 + 1.6 + (k % 2) * 0.6, 0.6, 0.32, 0.45, 0.1 * k, { key: mk('plastic', { color: 0x2f5f8f }), col: k < 2 });
  pileAt(kit, r, WX(B, 6.8), 0.155, z1 - 0.9, { boxes: 4 });
  pileAt(kit, r, WX(B, 10.6), 0.155, z1 - 2.6, { boxes: 2 });
  pileAt(kit, r, WX(B, 1.0), 0.155, z0 + 5.0, { boxes: 0, col: false });
  pileAt(kit, r, WX(B, 1.0), 0.155, z0 + 11.4, { boxes: 0, col: false });
  // outdoor: tables on sidewalk
  for (const dz of [1.6, 10.2]) {
    const x = B.s * 6.9, z = z0 + dz;
    roundTable(kit, x, 0.15, z, mk('metal_painted', { color: 0x2a2a2a }), { r: 0.35 });
    plasticChair(kit, x - B.s * 0.65, 0.15, z + 0.2, B.s * Math.PI / 2 + 0.3, K.chairR);
    plasticChair(kit, x + B.s * 0.1, 0.15, z + 0.75, Math.PI + 0.2, K.chairW);
  }
}

function shop(kit, ctx, B, F, wall, L, D) {
  const r = kit.rng;
  // F (west): u = z1 - z. door at u 6.2..7.8 -> z 40.2..41.8. back face BF u = z - z0.
  const street = [
    { u0: 1.1, u1: 4.6, v0: 0.85, v1: 2.85 },
    { u0: 6.2, u1: 7.8, v0: 0.15, v1: 2.6 },
    { u0: 9.4, u1: 12.9, v0: 0.85, v1: 2.85 },
  ];
  const back = [{ u0: 6.2, u1: 7.8, v0: 0.15, v1: 2.5 }, { u0: 11, u1: 12.4, v0: 1.4, v1: 2.4 }];
  const sh = shellGround(kit, ctx, B, F, wall, L, D, street, back, { interior: INTERIOR2 });
  for (const o of [street[0], street[2]]) {
    kit.fbox(F, o.u0, o.u1, o.v0, o.v0 + 0.06, -0.2, -0.12, K.metalDark);
    for (const u of [o.u0, o.u1 - 0.05]) kit.fbox(F, u, u + 0.05, o.v0, o.v1, -0.2, -0.12, K.metalDark);
    kit.fbox(F, o.u0 - 0.04, o.u1 + 0.04, 2.84 + 0.05, 3.12, -0.2, 0.04, SHUTTER[1]);
  }
  kit.fbox(F, street[1].u0 - 0.04, street[1].u1 + 0.04, 2.6, 2.86, -0.2, 0.04, SHUTTER[1]);
  doorLeafOpen(kit, sh.BF, back[0], 1, SHUTTER[0]);
  kit.fbox(F, 0.8, L - 0.8, 3.2, 3.88, 0, 0.08, K.black);
  kit.ownGeo(atlasPlane(ctx.atlas, 5), ctx.atlas.material, F.mat([L / 2, 3.54, 0.085], [0, 0, 0], [L - 1.7, 0.62, 1]));
  { const p = F.p(L / 2, 0, 0.85); awning(kit, p.x, p.z, F.yaw, L - 1.2, 1.7, 3.14, 2.62, [0x0f7a72, AWNING[1]], { stripes: 16 }); }
  // street-front goods
  for (let k = 0; k < 3; k++) { const p = F.p(1.6 + k * 1.2, 0.15, 0.5); crate(kit, p.x, 0.15, p.z, 0.6, 0.38, 0.45, F.yaw); produceCrate(kit, r, p.x, 0.53, p.z, F.yaw); }
  for (let k = 0; k < 3; k++) { const p = F.p(9.8 + k * 1.1, 0.15, 0.45); sack(kit, r, p.x, 0.15, p.z, { open: true }); }
  kit.fcol(F, 9.4, 12.9, 0.15, 0.75, 0.1, 0.7, { surface: 'fabric' });
  // interior: side wall shelving (high cover), island shelves, cashier counter; aisle z 40..42 kept clear for the through-route
  const z0 = B.z0, z1 = B.z1, s = B.s;
  shelfUnit(kit, r, WX(B, 6.0), 0.155, z0 + 0.65, 8.5, 2.1, 0.55, 0, { col: true });
  shelfUnit(kit, r, WX(B, 6.0), 0.155, z1 - 0.65, 8.5, 2.1, 0.55, Math.PI, { col: true });
  for (const [d, z] of [[5.0, 37.0], [5.0, 44.6]]) {
    shelfUnit(kit, r, WX(B, d), 0.155, z - 0.33, 4.0, 1.45, 0.6, Math.PI, { col: true });
    shelfUnit(kit, r, WX(B, d), 0.155, z + 0.33, 4.0, 1.45, 0.6, 0, { col: true });
    kit.coverObj(WX(B, d), z, 2.0, 0.66, 0, 1.45, 0.155);
  }
  counter(kit, WX(B, 1.9), 0.155, 44.0, 1.8, 1.05, 0.7, 0, { front: mk('wood', { color: 0x7a5a3a }) });
  kit.box(WX(B, 1.9), 1.32, 44.0, 0.4, 0.22, 0.35, K.black);
  // drinks fridge + sacks + crates in the back
  kit.box(WX(B, D - 0.7), 0.155 + 0.95, z0 + 3.0, 0.75, 1.9, 1.3, mk('metal_painted', { color: 0xb02a20 }), { col: { surface: 'metal', cover: true } });
  kit.box(WX(B, D - 1.08), 0.155 + 1.05, z0 + 3.0, 0.02, 1.5, 1.1, K.glass, { shadow: false });
  for (let k = 0; k < 6; k++) sack(kit, r, WX(B, D - 0.6 - (k % 2) * 0.5), 0.155, z1 - 3.0 - Math.floor(k / 2) * 0.55, { color: 0xc8b68a });
  kit.colMinMax(WX(B, D - 0.35), 0.15, z1 - 4.4, WX(B, D - 1.2), 0.75, z1 - 2.5, { surface: 'fabric', cover: true, vaultable: true });
  crate(kit, WX(B, D - 0.9), 0.155, z0 + 5.2, 0.7, 0.6, 0.7, 0.2, { cover: true });
  crate(kit, WX(B, D - 0.9), 0.155 + 0.6, z0 + 5.2, 0.6, 0.5, 0.6, -0.1, { cover: true });
  if (ctx.bulb) for (const [d, z] of [[2.5, 37], [2.5, 44], [7.5, 41], [9, 36], [9, 46]]) hangingBulb(kit, WX(B, d), GROUND_H - 0.25, z, 0.5, ctx.bulb);
  pileAt(kit, r, WX(B, 8.6), 0.155, 38.5, { boxes: 4 });
  pileAt(kit, r, WX(B, 8.6), 0.155, 43.4, { boxes: 3 });
  for (let k = 0; k < 9; k++) kit.box(WX(B, 3.4 + r() * 3.4), 0.155 + 0.06, 38.2 + r() * 1.3, 0.2 + r() * 0.15, 0.12, 0.15 + r() * 0.1, r() < 0.5 ? K.cardboard : mk('plastic', { color: r.pick([0xa8423a, 0x3d6a8f, 0xe0c45c]) }), { rotY: r() * 3, rot: [0, r() * 3, r() < 0.3 ? Math.PI / 2 : 0], shadow: false });
  pileAt(kit, r, WX(B, 1.2), 0.155, 36.2, { boxes: 0, col: false });
}

function workshop(kit, ctx, B, F, wall, L, D) {
  const r = kit.rng, s = B.s, z0 = B.z0, z1 = B.z1;
  // F (west): u = z1 - z.
  const street = [
    { u0: 1.4, u1: 5.4, v0: 0.15, v1: 3.0 },   // garage bay z 10.6..14.6
    { u0: 7.6, u1: 9.2, v0: 0.15, v1: 2.55 },  // door z 6.8..8.4
    { u0: 10.8, u1: 13.0, v0: 1.0, v1: 2.6 },  // window z 3..5.2
  ];
  // stair: x in [-19.7,-18.4], from z=3.2 (y=.155) to z=9.4 (y=GROUND_H+0.15)
  const sx0 = -(BACK_X - 0.3), sx1 = -(BACK_X - 1.6), sz0 = z0 + 1.2, sz1 = z0 + 7.4;
  const slabHole = (slab) => {
    slab(sz1, z1, s * 8, s * BACK_X);
    slab(z0, sz1, s * 8, sx1);
    slab(z0, z0 + 0.3, sx1, s * BACK_X);
  };
  const sh = shellGround(kit, ctx, B, F, wall, L, D, street, [{ u0: 9.5, u1: 10.6, v0: 1.4, v1: 2.4 }], { interior: mk('plaster_painted', { color: 0xbfb8a6 }), floor: mk('concrete', { color: 0x8f877a }), slabHole });
  // garage shutter rolled up, housing
  kit.fbox(F, street[0].u0 - 0.05, street[0].u1 + 0.05, 2.75, 3.15, -0.2, 0.05, SHUTTER[3]);
  kit.fgeo(F, corrugated(street[0].u1 - street[0].u0, 0.3), SHUTTER[3], [(street[0].u0 + street[0].u1) / 2, 2.72, -0.12], [0, 0, 0], [1, 1, 1]);
  doorLeafOpen(kit, F, street[1], 1, SHUTTER[0]);
  kit.fbox(F, 1.2, 5.6, 3.2, 3.86, 0, 0.07, K.black);
  kit.ownGeo(atlasPlane(ctx.atlas, 7), ctx.atlas.material, F.mat([3.4, 3.53, 0.075], [0, 0, 0], [4.2, 0.6, 1]));
  // window frame w/ broken glass and bars only on lower half
  { const o = street[2]; for (const u of [o.u0, o.u1 - 0.06]) kit.fbox(F, u, u + 0.06, o.v0, o.v1, -0.2, -0.12, K.metalDark); kit.fbox(F, o.u0, o.u1, o.v1 - 0.06, o.v1, -0.2, -0.12, K.metalDark); }
  // oil stains on the floor
  for (let k = 0; k < 6; k++) kit.box(WX(B, 2 + r() * 6), 0.158, z0 + 6 + r() * 7, 0.6 + r(), 0.004, 0.5 + r() * 0.8, K.dark, { rotY: r() * 3, shadow: false });

  // ---- stairs (visual steps + ramp collider + under-stair solid)
  const rise = GROUND_H + 0.15 - 0.155, run = sz1 - sz0, nSteps = 20;
  const stepH = rise / nSteps, stepD = run / nSteps;
  for (let i = 0; i < nSteps; i++) {
    const yTop = 0.155 + (i + 1) * stepH, z = sz0 + i * stepD;
    kit.boxMinMax(sx0, 0.155, z, sx1, yTop, z + stepD + 0.02, mk('concrete', { color: 0xa8a092 }));
    kit.boxMinMax(sx0, yTop - 0.02, z - 0.03, sx1, yTop + 0.005, z + stepD, TRIM, { shadow: false });
  }
  const ang = Math.atan2(rise, run), len = Math.hypot(rise, run);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -ang);
  const nrm = new THREE.Vector3(0, Math.cos(ang), -Math.sin(ang));
  const mid = new THREE.Vector3((sx0 + sx1) / 2, 0.155 + rise / 2, (sz0 + sz1) / 2 - stepD).addScaledVector(nrm, -0.12);
  const rc = kit.physics.addStaticBox(mid, { x: Math.abs(sx1 - sx0) / 2, y: 0.12, z: len / 2 + 0.05 }, { surface: 'concrete' }, q);
  kit.boxes.push({ min: new THREE.Vector3(Math.min(sx0, sx1), 0, sz0), max: new THREE.Vector3(Math.max(sx0, sx1), rise + 0.2, sz1), meta: { surface: 'concrete', ramp: true } });
  ctx.stairs.push({ x: (sx0 + sx1) / 2, z0: sz0, z1: sz1, y0: 0.155, y1: GROUND_H + 0.15, collider: rc });
  // handrail on open side
  const hr = new THREE.Vector3(sx1 - s * 0.05, 0.155 + rise / 2 + 0.95, (sz0 + sz1) / 2);
  kit.geo(UNIT_BOX, K.black, new THREE.Matrix4().compose(hr, q, new THREE.Vector3(0.05, 0.05, len)));
  for (let i = 0; i <= 5; i++) { const t = i / 5, z = sz0 + run * t, y = 0.155 + rise * t; kit.boxMinMax(sx1 - s * 0.07, y, z - 0.02, sx1 - s * 0.03, y + 0.95, z + 0.02, K.black, { shadow: false }); }
  // upstairs guard rail around stairwell
  kit.boxMinMax(sx1 - s * 0.03, GROUND_H + 1.1, sz0 - 0.9, sx1 + s * 0.03, GROUND_H + 1.15, sz1, K.black);
  kit.colMinMax(sx1 - s * 0.05, GROUND_H + 0.15, z0 + 0.3, sx1 + s * 0.05, GROUND_H + 1.15, sz1 - 0.2, { surface: 'metal' });
  for (let z = z0 + 0.4; z < sz1; z += 0.12) kit.boxMinMax(sx1 - s * 0.01, GROUND_H + 0.15, z - 0.008, sx1 + s * 0.01, GROUND_H + 1.15, z + 0.008, K.black, { shadow: false });
  // under-stair blocker colliders (stepped) so you can't walk beneath the flight
  for (let k = 0; k < 4; k++) {
    const za = sz0 + run * (k + 1) / 4 - run / 4 * 0.98, zb = sz0 + run * (k + 1) / 4, yTop = 0.155 + rise * k / 4;
    if (k > 0) kit.colMinMax(sx0, 0.15, za, sx1, yTop, zb, { surface: 'concrete' });
  }
  kit.colMinMax(sx0, 0.15, sz1 - 0.1, sx1, GROUND_H - 0.3, sz1 + 0.01, { surface: 'concrete' });
  // under-stair closed off with planks & storage

  // ---- garage contents
  car(kit, r, WX(B, 4.2), z0 + 12.4, Math.PI / 2 + 0.05, { type: 'hatch', color: 0x9a9a94 });
  kit.box(WX(B, 2.0), 0.155 + 0.45, z0 + 0.8, 2.4, 0.06, 0.8, K.wood, { col: { surface: 'wood', cover: true } });
  kit.box(WX(B, 2.0), 0.155 + 0.2, z0 + 0.8, 2.3, 0.4, 0.7, K.woodDark, {});
  kit.box(WX(B, 2.0), 1.5, z0 + 0.38, 2.4, 1.2, 0.03, mk('wood', { color: 0xb89a6a }), { shadow: false });
  for (let k = 0; k < 9; k++) kit.box(WX(B, 1.0 + k * 0.25), 1.3 + r() * 0.5, z0 + 0.41, 0.04, 0.2 + r() * 0.2, 0.02, K.metal, { shadow: false });
  tyreStack(kit, r, WX(B, 6.5), z0 + 0.9, 5); tyreStack(kit, r, WX(B, 7.3), z0 + 0.9, 3); tyreStack(kit, r, WX(B, 7.0), z0 + 1.7, 4);
  drum(kit, WX(B, 9.5), 0.155, z1 - 0.8, 0x2a5a8a); drum(kit, WX(B, 10.2), 0.155, z1 - 0.9, 0xa83a2a); drum(kit, WX(B, 9.8), 0.155, z1 - 1.6, 0x3a6a3a, { tipped: true, yaw: 0.4 });
  kit.box(WX(B, 8.3), 0.155 + 0.4, z0 + 4.8, 0.7, 0.8, 0.5, mk('metal_painted', { color: 0x8a2a1a }), { col: { surface: 'metal', cover: true } });
  kit.box(WX(B, 8.3), 0.155 + 0.15, z0 + 4.8, 0.9, 0.3, 0.7, K.rust, {}); // engine block on pallet
  gasCylinder(kit, WX(B, 1.0), 0.155, z1 - 0.7, 0x3a6a3a); gasCylinder(kit, WX(B, 1.4), 0.155, z1 - 0.6, 0x8a2a2a);
  if (ctx.bulb) for (const [d, z] of [[3, 6], [3, 12], [8, 9], [8, 4]]) hangingBulb(kit, WX(B, d), GROUND_H - 0.25, z, 0.6, ctx.bulb);

  // ---- upper floor interior (enterable): street skin w/ openings, side/back walls, roof slab
  const base = GROUND_H, top = GROUND_H + B.upper * STOREY_H; // 7.25
  const ups = [
    { u0: 1.8, u1: 3.2, v0: base + 0.95, v1: base + 2.5 },
    { u0: 4.6, u1: 6.0, v0: base + 0.95, v1: base + 2.5 },
    { u0: 7.6, u1: 9.0, v0: base + 0.15, v1: base + 2.45 }, // balcony door
    { u0: 10.6, u1: 12.0, v0: base + 0.95, v1: base + 2.5 },
  ];
  const col = { surface: 'plaster' };
  const IN2 = mk('plaster_painted', { color: 0xa9b8b0 });
  wallWithOpenings(kit, F, 0, L, base, top, -0.3, 0, ups, wall, { col });
  wallWithOpenings(kit, F, 0.3, L - 0.3, base + 0.15, top - 0.25, -0.36, -0.3, ups, IN2);
  for (const o of ups) {
    kit.fbox(F, o.u0 - 0.1, o.u1 + 0.1, o.v1, o.v1 + 0.2, 0, 0.05, TRIM);
    if (o.v0 > base + 0.5) kit.fbox(F, o.u0 - 0.1, o.u1 + 0.1, o.v0 - 0.07, o.v0, -0.36, 0.08, TRIM);
    for (const u of [o.u0, o.u1 - 0.05]) kit.fbox(F, u, u + 0.05, o.v0, o.v1, -0.2, -0.13, mk('metal_painted', { color: 0xd8d2c2 }));
  }
  leaf(kit, F, ups[0].u0, ups[0].v0, 0.69, 1.53, -1, Math.PI - 0.1, WOODSH[0]); leaf(kit, F, ups[0].u1, ups[0].v0, 0.69, 1.53, 1, 2.2, WOODSH[0]);
  leaf(kit, F, ups[3].u0, ups[3].v0, 0.69, 1.53, -1, 1.7, WOODSH[0]); leaf(kit, F, ups[3].u1, ups[3].v0, 0.69, 1.53, 1, Math.PI - 0.1, WOODSH[0]);
  balcony(kit, F, ups[2].u0, ups[2].u1, base + 0.15, r, 1.25, { col: true });
  const x0 = s * 8.3, x1 = s * (BACK_X - 0.3);
  kit.boxMinMax(s * 8, base, z0, s * BACK_X, top, z0 + 0.3, wall, { col });
  kit.boxMinMax(s * 8, base, z1 - 0.3, s * BACK_X, top, z1, wall, { col });
  kit.boxMinMax(s * (BACK_X - 0.3), base, z0, s * BACK_X, top, z1, wall, { col });
  kit.boxMinMax(x0, base + 0.15, z0 + 0.3, x1, top - 0.25, z0 + 0.36, IN2);
  kit.boxMinMax(x0, base + 0.15, z1 - 0.36, x1, top - 0.25, z1 - 0.3, IN2);
  kit.boxMinMax(x1 - s * 0.06, base + 0.15, z0 + 0.3, x1, top - 0.25, z1 - 0.3, IN2);
  kit.boxMinMax(s * 8, top - 0.25, z0, s * BACK_X, top, z1, CEIL, { col: { surface: 'concrete' } });
  kit.boxMinMax(x0, base + 0.15, sz1, x1, base + 0.16, z1 - 0.3, mk('tile', { color: 0xb8a890 }), { shadow: false });
  kit.boxMinMax(sx1, base + 0.15, z0 + 0.3, x0, base + 0.16, sz1, mk('tile', { color: 0xb8a890 }), { shadow: false });
  ctx.interiors.push(new THREE.Box3(new THREE.Vector3(Math.min(x0, x1), base + 0.15, z0 + 0.36), new THREE.Vector3(Math.max(x0, x1), top - 0.25, z1 - 0.36)));
  ctx.upper = { x: WX(B, 4), y: base + 0.15, z: z0 + 9 };
  dressInterior(kit, r, ctx.interiors[ctx.interiors.length - 1]);
  // more furniture + debris clusters where the street-side view lands
  kit.box(WX(B, 3.5), base + 0.15 + 0.74, z0 + 10.2, 1.2, 0.05, 0.75, K.wood, { col: { surface: 'wood' } });
  for (const [dx, dz] of [[-0.5, -0.32], [0.5, 0.32]]) kit.box(WX(B, 3.5 + dx), base + 0.15 + 0.36, z0 + 10.2 + dz, 0.05, 0.72, 0.05, K.woodDark);
  for (const [dx, dz] of [[-0.5, 0.32], [0.5, -0.32]]) kit.box(WX(B, 3.5 + dx), base + 0.15 + 0.36, z0 + 10.2 + dz, 0.05, 0.72, 0.05, K.woodDark);
  kit.geo(CYL(0.12, 0.1, 0.03, 10), K.metal, compose([WX(B, 3.3), base + 0.95, z0 + 10.1]), { shadow: false });
  kit.geo(CYL(0.025, 0.02, 0.08, 8), K.glass, compose([WX(B, 3.7), base + 0.98, z0 + 10.3]), { shadow: false });
  plasticChair(kit, WX(B, 3.5) - s * 0.1, base + 0.15, z0 + 11.05, Math.PI + 0.3, K.chairR);
  plasticChair(kit, WX(B, 2.6), base + 0.15, z0 + 9.6, -1.2, K.chairW);
  pileAt(kit, r, WX(B, 1.1), base + 0.15, z0 + 4.2 + 2.0, { boxes: 3 });
  pileAt(kit, r, WX(B, 4.2), base + 0.15, z0 + 1.0, { boxes: 2 });
  for (let k = 0; k < 7; k++) kit.box(WX(B, 8.3 + r() * 0.8), base + 0.18 + k * 0.03, z0 + 4.2 + r() * 0.8, 0.5 + r() * 0.3, 0.05, 0.4 + r() * 0.3, mk('fabric', { color: r.pick([0x3a5a8a, 0xb03a2a, 0x6a6a5a, 0xe8e4da, 0x5a6a3a]) }), { rotY: r() * 3, shadow: false });
  for (let k = 0; k < 3; k++) kit.geo(CYL(0.13, 0.13, 0.4, 10), mk('plastic', { color: 0x2f5f8f }), compose([WX(B, 1.0 + k * 0.3), base + 0.35, z1 - 0.7]));
  kit.box(WX(B, 3.6), base + 0.15 + 0.45, z1 - 0.62, 1.0, 0.9, 0.45, K.woodDark, { col: { surface: 'wood', cover: true } });
  for (let k = 0; k < 4; k++) kit.box(WX(B, 3.3 + k * 0.2), base + 1.12, z1 - 0.62, 0.12, 0.25, 0.2, mk('plastic', { color: r.pick([0xa8423a, 0xe0c45c, 0x3d6a8f]) }), { shadow: false });
  // wardrobe / cupboard (door ajar) against the back wall
  { const cx = WX(B, 11.35), cz = z0 + 12.6, fy2 = base + 0.15;
    kit.box(cx, fy2 + 1.0, cz, 0.6, 2.0, 1.2, mk('wood_dark'), { col: { surface: 'wood', cover: true } });
    kit.box(cx + s * 0.31, fy2 + 1.02, cz - 0.3, 0.02, 1.85, 0.56, K.wood, {});
    kit.box(cx + s * 0.55, fy2 + 1.02, cz + 0.52, 0.56, 1.85, 0.02, K.wood, { rot: [0, 0.35, 0] });
    for (let k = 0; k < 3; k++) kit.box(cx + s * 0.1, fy2 + 1.4 - k * 0.05, cz + 0.2 + k * 0.08, 0.04, 0.8, 0.3, mk('fabric', { color: [0x3a5a8a, 0xb03a2a, 0x6a6a5a][k] }), { shadow: false }); }
  // third mattress with blanket and pillow, propped against the side wall
  kit.box(WX(B, 7.6), base + 0.15 + 1.0, z0 + 0.62, 1.9, 0.9, 0.18, mk('fabric', { color: 0x8a7a5a }), { rot: [0.12, 0, Math.PI / 2 - 0.1], col: { surface: 'fabric' } });
  // upper furniture: sandbagged window, mattress, ammo crates, table, chairs
  { const p = F.p(2.5, base + 0.15, -0.9); sandbagWall(kit, r, p.x, p.z, 1.8, Math.PI / 2, { layers: 3, gy: base + 0.15, cover: true }); }
  kit.box(WX(B, 9.5), base + 0.15 + 0.1, z0 + 11.5, 1.9, 0.2, 0.9, mk('fabric', { color: 0x7a6a52 }), { rotY: 0.1, col: { surface: 'fabric' } });
  kit.box(WX(B, 9.5), base + 0.15 + 0.24, z0 + 12.2, 0.6, 0.1, 0.4, mk('fabric', { color: 0xd8d0c0 }), { rotY: 0.1 });
  for (let k = 0; k < 3; k++) crate(kit, WX(B, 6.5 + k * 0.7), base + 0.15, z1 - 1.0, 0.6, 0.35, 0.4, 0.05 * k, { key: mk('wood', { color: 0x5a6a3a }) });
  kit.box(WX(B, 5.5), base + 0.15 + 0.38, z0 + 5.0, 1.4, 0.05, 0.8, K.wood, { col: { surface: 'wood' } });
  kit.box(WX(B, 5.5), base + 0.15 + 0.18, z0 + 5.0, 1.3, 0.36, 0.7, K.woodDark);
  plasticChair(kit, WX(B, 5.5) + 0.2, base + 0.15, z0 + 5.9, Math.PI, K.chairW);
  if (ctx.bulb) for (const [d, z] of [[4, 6], [4, 12], [9, 9]]) hangingBulb(kit, WX(B, d), top - 0.25, z, 0.4, ctx.bulb);
  // lived-in / overwatch post: rug, second mattress, ammo cans, radio, stove, posters, blanket over a window
  const fy = base + 0.15;
  kit.box(WX(B, 6.5), fy + 0.01, z0 + 10.5, 2.6, 0.012, 1.8, mk('fabric', { color: 0x8a2a22 }), { shadow: false });
  kit.box(WX(B, 6.5), fy + 0.016, z0 + 10.5, 2.2, 0.012, 1.4, mk('fabric', { color: 0xc8a050 }), { shadow: false });
  kit.box(WX(B, 9.6), fy + 0.1, z0 + 8.2, 1.9, 0.2, 0.9, mk('fabric', { color: 0x4a5a6a }), { rotY: -0.08, col: { surface: 'fabric' } });
  kit.box(WX(B, 9.4), fy + 0.23, z0 + 8.4, 1.2, 0.08, 0.8, mk('fabric', { color: 0x6a7a4a }), { rotY: 0.3 });
  for (let k = 0; k < 4; k++) kit.box(WX(B, 3.0 + (k % 2) * 0.32), fy + 0.12 + Math.floor(k / 2) * 0.24, z0 + 7.0, 0.3, 0.24, 0.16, mk('metal_painted', { color: 0x4a5a3a }), { rotY: 0.05 * k, col: k === 0 ? { surface: 'metal' } : null });
  kit.box(WX(B, 5.4), fy + 0.48, z0 + 4.8, 0.28, 0.16, 0.12, K.black);
  kit.geo(CYL(0.005, 0.005, 0.35, 4), K.metal, compose([WX(B, 5.5), fy + 0.72, z0 + 4.8], [0.2, 0, 0.3]), { shadow: false });
  kit.box(WX(B, 10.8), fy + 0.15, z1 - 0.7, 0.5, 0.3, 0.4, K.metal, { col: { surface: 'metal' } });
  kit.geo(CYL(0.12, 0.12, 0.18, 10), K.metalDark, compose([WX(B, 10.8), fy + 0.39, z1 - 0.7]));
  gasCylinder(kit, WX(B, 11.3), fy, z1 - 0.6, 0x2c5c8c);
  const IF = Face.span('z', z1 - 0.37, -1, Math.min(x0, x1), Math.max(x0, x1));
  kit.ownGeo(atlasPlane(ctx.atlas, 18), ctx.atlas.material, IF.mat([IF.len * 0.45, base + 1.9, 0.01], [0, 0, 0], [2.4, 0.6, 1]));
  // parapet & roof handled by building(); upper street cornice lines handled there too.
}

// ------------------------------------------------------------------------------------------- roof props
function roofProps(kit, ctx, B, H, x0, x1) {
  const r = kit.rng, s = B.s;
  const zc = (B.z0 + B.z1) / 2, L = B.z1 - B.z0;
  const nT = 1 + Math.floor(r() * 3);
  for (let i = 0; i < nT; i++) waterTank(kit, s * (BACK_X - 1.4 - r() * 5), H + 0.06, B.z0 + 1.3 + r() * (L - 2.6), r);
  const nD = 1 + Math.floor(r() * 3);
  for (let i = 0; i < nD; i++) {
    const p = new THREE.Vector3(s * (B.fx + 0.6 + r() * 1.5), H + 0.06, B.z0 + 1 + r() * (L - 2));
    satDish(kit, p, (s > 0 ? -Math.PI / 2 : Math.PI / 2) + (r() - 0.5) * 1.2, 0.4 + r() * 0.2);
  }
  if (r() < 0.6) solarHeater(kit, s * (BACK_X - 3.5), H + 0.06, B.z0 + 2 + r() * (L - 4), Math.PI + (r() - 0.5) * 0.3);
  if (r() < 0.5) { // stair bulkhead
    const bz = B.z0 + 2 + r() * (L - 6);
    kit.boxMinMax(s * (BACK_X - 3.2), H, bz, s * (BACK_X - 0.3), H + 2.5, bz + 2.6, mk('plaster_painted', { color: FACADE[B.color] }));
    kit.boxMinMax(s * (BACK_X - 3.3), H + 2.5, bz - 0.1, s * (BACK_X - 0.2), H + 2.62, bz + 2.7, ROOFTILE);
    kit.boxMinMax(s * (BACK_X - 3.22), H + 0.06, bz + 0.8, s * (BACK_X - 3.18), H + 2.2, bz + 1.8, SHUTTER[3]);
  }
  for (let i = 0; i < 2; i++) { const ax = s * (B.fx + 3 + r() * 6), az = B.z0 + 1 + r() * (L - 2); kit.box(ax, H + 0.3, az, 0.8, 0.55, 0.45, ACKEY); }
  if (r() < 0.6) { // antenna mast
    const ax = s * (BACK_X - 1 - r() * 6), az = B.z0 + 1.5 + r() * (L - 3);
    kit.geo(CYL(0.02, 0.025, 3.2, 5), K.metal, compose([ax, H + 1.6, az]), { shadow: true });
    for (let k = 0; k < 4; k++) kit.box(ax, H + 2.4 + k * 0.22, az, 0.02, 0.02, 0.8 - k * 0.12, K.metal, { rotY: 0.4, shadow: false });
  }
  if (r() < 0.5) { // rooftop laundry lines
    const a = new THREE.Vector3(s * (B.fx + 2), H + 1.6, B.z0 + 1.5), b = new THREE.Vector3(s * (B.fx + 2 + 5), H + 1.6, B.z0 + 1.5 + (r() - 0.5) * 3);
    cable(kit, a, b, 0.12, 0.006, { shadow: false });
    for (let t = 0.12; t < 0.9; t += 0.12 + r() * 0.08) {
      const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= 0.12 * 4 * t * (1 - t);
      kit.box(p.x, p.y - 0.3, p.z, 0.4, 0.6, 0.01, mk('fabric', { color: r.pick([0xe8e4da, 0x3a5a8a, 0xb03a2a, 0xd8b04a, 0x6a6a6a]) }), { rotY: Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2, shadow: true });
    }
  }
}

// ------------------------------------------------------------------------------------------- back & alley facades
function backFacade(kit, ctx, B, BF, L, H) {
  const r = kit.rng;
  for (let st = 0; st < B.upper; st++) {
    const base = GROUND_H + st * STOREY_H;
    let u = 0.8 + r() * 1.2;
    while (u < L - 1.5) {
      const w = 0.7 + r() * 0.6;
      if (!(B.enter === 'workshop')) flatWindow(kit, BF, u, u + w, base + 1.1, base + 2.2, r, B.raw);
      u += w + 1.5 + r() * 2.5;
    }
  }
  if (!B.enter) {
    // ground: back door + small high window
    const du = 1.5 + r() * (L - 4);
    kit.fbox(BF, du, du + 1.0, 0.15, 2.2, 0, 0.06, r.pick(SHUTTER));
    kit.fbox(BF, du - 0.08, du + 1.08, 2.2, 2.3, 0, 0.1, TRIM_DARK);
    kit.fbox(BF, du - 0.1, du + 1.1, 0.0, 0.15, 0, 0.5, PLINTH, { col: { surface: 'concrete' } });
    flatWindow(kit, BF, du + 2.0, du + 2.7, 1.6, 2.3, r, B.raw);
  }
  // downpipes, meter box, cables
  for (const u of B.enter ? [0.25] : [0.25, L * (0.4 + r() * 0.3)]) kit.fgeo(BF, CYL(0.05, 0.05, H, 8), mk('metal_painted', { color: 0x6a6a62 }), [u, H / 2, 0.08], [0, 0, 0], [1, 1, 1]);
  if (!B.enter) kit.fbox(BF, L * 0.55, L * 0.55 + 0.5, 1.4, 2.1, 0, 0.18, K.metal);
  cable(kit, BF.p(0.2, 3.4, 0.1), BF.p(L - 0.2, 3.5, 0.1), 0.3, 0.012, { shadow: false });
  if (!B.enter) kit.fbox(BF, 0, L, 0, 0.5, 0, 0.03, PLINTH);
  ctx.backFaces.push({ B, BF, L });
}
function sideFacade(kit, ctx, B, SF, D, H) {
  const r = kit.rng;
  for (let st = 0; st < B.upper; st++) {
    const base = GROUND_H + st * STOREY_H;
    if (r() < 0.75) { const u = 2 + r() * (D - 4); flatWindow(kit, SF, u, u + 0.8, base + 1.1, base + 2.1, r, B.raw); }
  }
  if (!B.enter && r() < 0.6) { const u = 2 + r() * (D - 5); kit.fbox(SF, u, u + 1.0, 0.15, 2.2, 0, 0.06, r.pick(SHUTTER)); }
  kit.fbox(SF, 0, D, 0, 0.5, 0, 0.03, PLINTH);
  kit.fgeo(SF, CYL(0.05, 0.05, H, 8), mk('metal_painted', { color: 0x6a6a62 }), [D - 0.3, H / 2, 0.08], [0, 0, 0], [1, 1, 1]);
  if (r() < 0.6) acUnit(kit, SF, D * 0.5, 2.6, 0);
}

// ------------------------------------------------------------------------------------------- interior dressing
const GRIME = mk('plaster_painted', { color: 0x3b332a });
const STAIN = mk('plaster_painted', { color: 0x6e6252 });
/** Wall-base grime bands, damp stains, plaster debris, papers and broken tile bits inside an interior Box3. */
function dressInterior(kit, rng, box) {
  const y0 = box.min.y, { min, max } = box;
  // grime gradient bands along the long (side) walls + damp/water stains higher up
  for (const z of [min.z + 0.004, max.z - 0.004]) {
    kit.boxMinMax(min.x + 0.05, y0, z - 0.002, max.x - 0.05, y0 + 0.32, z + 0.002, GRIME, { shadow: false });
    kit.boxMinMax(min.x + 0.05, y0 + 0.32, z - 0.0015, max.x - 0.05, y0 + 0.55, z + 0.0015, STAIN, { shadow: false });
    for (let k = 0; k < 3; k++) {
      const x = min.x + 1 + rng() * (max.x - min.x - 2), w = 0.3 + rng() * 0.8, top = max.y - 0.05;
      kit.boxMinMax(x, top - 0.4 - rng() * 1.2, z - 0.003, x + w, top, z + 0.003, STAIN, { shadow: false });
    }
  }
  // floor debris: plaster chunks along wall bases, papers, broken tiles, a few bottles
  const nx = max.x - min.x, nz = max.z - min.z;
  const n = Math.round(nx * nz * 1.2);
  for (let i = 0; i < n; i++) {
    const nearWall = rng() < 0.6;
    const x = min.x + 0.2 + rng() * (nx - 0.4);
    const z = nearWall ? (rng() < 0.5 ? min.z + 0.15 + rng() * 0.35 : max.z - 0.15 - rng() * 0.35) : min.z + 0.4 + rng() * (nz - 0.8);
    const k = rng();
    if (k < 0.45) kit.geo(ICO_D(), rng() < 0.6 ? K.rubble : K.trim, compose([x, y0 + 0.02, z], [rng() * 3, rng() * 3, 0], [0.05 + rng() * 0.08, 0.03 + rng() * 0.04, 0.05 + rng() * 0.08]), { shadow: false });
    else if (k < 0.8) kit.geo(UNIT_BOX, K.paper, compose([x, y0 + 0.004, z], [(rng() - 0.5) * 0.1, rng() * 6, 0], [0.18 + rng() * 0.12, 0.003, 0.22 + rng() * 0.1]), { shadow: false });
    else if (k < 0.92) kit.geo(UNIT_BOX, K.tile, compose([x, y0 + 0.01, z], [(rng() - 0.5) * 0.3, rng() * 6, (rng() - 0.5) * 0.3], [0.2, 0.015, 0.2]), { shadow: false });
    else kit.geo(CYL(0.035, 0.035, 0.26, 7), mk('plastic', { color: 0x4e5e3c }), compose([x, y0 + 0.035, z], [0, rng() * 6, Math.PI / 2]), { shadow: false });
  }
}
const ICO_D = () => cached('icoDebris', () => new THREE.IcosahedronGeometry(1, 0));

/** Floor clutter cluster: stacked cartons (with collider), a sack, spilled papers and plaster bits. */
function pileAt(kit, rng, x, y, z, { boxes = 3, col = true, debris = true } = {}) {
  let top = 0;
  for (let i = 0; i < boxes; i++) {
    const w = 0.35 + rng() * 0.25, h = 0.25 + rng() * 0.2, d = 0.3 + rng() * 0.2;
    const layer = i < 2 ? 0 : 1, ox = layer ? (rng() - 0.5) * 0.15 : (i - 0.5) * 0.45, oz = (rng() - 0.5) * 0.15;
    const yy = y + (layer ? top : 0);
    kit.box(x + ox, yy + h / 2, z + oz, w, h, d, K.cardboard, { rotY: (rng() - 0.5) * 0.5 });
    if (!layer) top = Math.max(top, h);
  }
  if (col && boxes) kit.collider(x, y + 0.3, z, 0.55, 0.3, 0.3, { surface: 'cardboard', penetrable: 0.8 });
  if (rng() < 0.6) kit.geo(CYL(0.2, 0.24, 0.5, 10), mk('fabric', { color: 0xb8a57c }), compose([x + 0.7, y + 0.25, z + (rng() - 0.5) * 0.4], [rng() * 0.3, rng() * 3, 0.15]));
  if (debris) for (let i = 0; i < 10; i++) {
    const dx = (rng() - 0.5) * 1.6, dz = (rng() - 0.5) * 1.2;
    if (rng() < 0.5) kit.geo(UNIT_BOX, K.paper, compose([x + dx, y + 0.004, z + dz], [0, rng() * 6, 0], [0.2, 0.003, 0.26]), { shadow: false });
    else kit.geo(ICO_D(), rng() < 0.5 ? K.rubble : K.trim, compose([x + dx, y + 0.03, z + dz], [rng() * 3, rng() * 3, 0], [0.05 + rng() * 0.1, 0.04 + rng() * 0.05, 0.05 + rng() * 0.1]), { shadow: false });
  }
}
function stackedChairs(kit, x, y, z, yaw, n = 4, key = K.chairW) {
  for (let i = 0; i < n; i++) plasticChair(kit, x, y + i * 0.11, z, yaw, key, { col: i === 0 });
}
