import * as THREE from 'three';
import { Face, mk, compose, UNIT_BOX, Kit } from './kit.js';
import {
  K, AWNING, awn, awning, crate, crateStack, sandbagWall, jersey, tWall, container, dumpster, tyreStack, drum, gasCylinder,
  plasticChair, stall, car, lampPost, bollard, pottedPlant, trashBags, rubble, litter, pallet, sack, produceCrate,
  at, M, CYL, SPH, ICO, cached, CAR_COLORS, burntTruck, kerbDebris, looseTyre,
} from './props.js';
import { cable, satDish, waterTank, atlasPlane, LITWIN, LITWIN_COOL, hash01 } from './buildings.js';
import { makeRng } from '../core/rng.js';
import { ROAD_HALF, KERB_H, SIDEWALK_X, BACK_X, OUTER_X, END_Z, ALLEYS, BUILDINGS, GROUND_H, buildingHeight } from './layout.js';

const ASPH_PATCH = mk('asphalt', { color: 0x5d5c58, variant: 1 });
const CRACK = mk('rubber');
const PAINT_W = mk('plaster_painted', { color: 0xcac4b2 });
const PAINT_Y = mk('plaster_painted', { color: 0xb89434 });
const GUTTER = mk('concrete', { color: 0x6e6a62 });
const KERB_A = mk('concrete', { color: 0xb8b2a2 });
const KERB_B = mk('plaster_painted', { color: 0x24262c });
const ALLEY = mk('cobble');
const BACKDIRT = mk('dirt', { color: 0x8a7a62 });
const OUTER = mk('plaster', { color: 0xa99e88 });
const BG1 = mk('plaster_painted', { color: 0xa89a84 });
const BG2 = mk('plaster_painted', { color: 0x96876e });
const DUST = mk('sand');
const ROOFTILE = mk('rooftile');
const DARKWIN = mk('plaster_painted', { color: 0x10141e });
const WIN_PLANE = new THREE.PlaneGeometry(1, 1);

export function buildStreet(kit, ctx) {
  const r = kit.rng;
  ground(kit, ctx);
  roadDecals(kit, ctx);
  alleys(kit, ctx);
  perimeter(kit, ctx);
  skyline(kit, ctx);
  overhead(kit, ctx);
  streetCover(kit, ctx);
  sidewalkLife(kit, ctx);
  alleyLife(kit, ctx);
  litter(kit, r, -4.3, 4.3, -60, 60, 170, 0);
  for (const s of [-1, 1]) litter(kit, r, s > 0 ? 4.8 : -7.8, s > 0 ? 7.8 : -4.8, -60, 60, 110, KERB_H);
  for (const s of [-1, 1]) litter(kit, r, s > 0 ? 20.2 : -23.8, s > 0 ? 23.8 : -20.2, -60, 60, 70, KERB_H);
}

// ------------------------------------------------------------------------------------------- ground & colliders
function ground(kit, ctx) {
  const r = kit.rng;
  // huge base plane (beyond bounds, never visible as void)
  kit.box(0, -0.06, 0, 400, 0.1, 400, mk('dirt', { color: 0x7d7260 }), { shadow: false });
  // road: worn cobblestone setts (collider surface stays 'asphalt' for footsteps/ballistics)
  kit.box(0, -0.025, 0, ROAD_HALF * 2 + 0.6, 0.05, 140, mk('cobble'), { shadow: false });
  kit.collider(0, -0.5, 0, ROAD_HALF, 0.5, 70, { surface: 'asphalt' });
  for (const s of [-1, 1]) {
    // gutter strip, kerb stones (alternating paint, faded), sidewalk
    kit.boxMinMax(s * (ROAD_HALF - 0.32), -0.02, -66, s * ROAD_HALF, 0.006, 66, GUTTER, { shadow: false });
    for (let z = -63; z < 63; z += 1.0) {
      const painted = (Math.floor(z) % 2 === 0) && (Math.abs(z) % 37 > 9);
      const h = KERB_H + 0.02 + (r() - 0.5) * 0.012;
      kit.boxMinMax(s * ROAD_HALF, 0, z + 0.01, s * (ROAD_HALF + 0.24), h, z + 0.99, painted ? KERB_B : KERB_A, { shadow: false });
    }
    kit.boxMinMax(s * (ROAD_HALF + 0.24), 0, -66, s * SIDEWALK_X, KERB_H, 66, mk('sidewalk'), { shadow: false });
    kit.colMinMax(s * ROAD_HALF, -1, -70, s * SIDEWALK_X, KERB_H, 70, { surface: 'concrete' });
    // broken / replaced paving patches + dust along the facade line
    for (let i = 0; i < 26; i++) {
      const z = -60 + r() * 120, x = s * (ROAD_HALF + 0.5 + r() * 2.6);
      kit.box(x, KERB_H + 0.003, z, 0.4 + r() * 1.2, 0.008, 0.4 + r() * 1.5, r() < 0.5 ? DUST : mk('concrete', { color: 0x9c968a }), { shadow: false });
    }
    // building footprints + cross alleys + back alley colliders
    for (const B of BUILDINGS.filter((b) => b.s === s)) {
      const surf = B.enter === 'cafe' || B.enter === 'shop' ? 'tile' : 'concrete';
      kit.colMinMax(s * SIDEWALK_X, -1, Math.max(B.z0, -70), s * BACK_X, KERB_H, Math.min(B.z1, 70), { surface: surf });
    }
    for (const A of ALLEYS.filter((a) => a.s === s)) {
      kit.colMinMax(s * SIDEWALK_X, -1, A.z0, s * BACK_X, KERB_H, A.z1, { surface: 'concrete' });
    }
    kit.colMinMax(s * BACK_X, -1, -70, s * 30, KERB_H, 70, { surface: 'dirt' });
  }
}

function crackLine(kit, r, x, z, len, yaw, y = 0.004, depth = 0) {
  let a = yaw, px = x, pz = z;
  const segs = 3 + Math.floor(r() * 5);
  for (let i = 0; i < segs; i++) {
    const l = len / segs * (0.6 + r() * 0.8);
    a += (r() - 0.5) * 0.9;
    const nx = px + Math.sin(a) * l, nz = pz + Math.cos(a) * l;
    kit.box((px + nx) / 2, y, (pz + nz) / 2, 0.008 + r() * 0.012, 0.006, l + 0.02, CRACK, { rotY: a, shadow: false });
    if (depth < 2 && r() < 0.3) crackLine(kit, r, nx, nz, len * 0.35, a + (r() < 0.5 ? 1 : -1) * (0.6 + r()), y, depth + 1);
    px = nx; pz = nz;
  }
}

function roadDecals(kit, ctx) {
  const r = kit.rng;
  // centre line: faded dashed yellow, with missing chunks
  for (let z = -60; z < 60; z += 6) {
    if (r() < 0.18) continue;
    const l = 2.6 + r() * 0.6, wear = r();
    if (wear < 0.35) { kit.box(0, 0.004, z + l * 0.25, 0.13, 0.008, l * 0.45, PAINT_Y, { shadow: false }); kit.box(0.01, 0.004, z + l * 0.8, 0.12, 0.008, l * 0.3, PAINT_Y, { shadow: false }); }
    else kit.box(0, 0.004, z + l / 2, 0.13, 0.008, l, PAINT_Y, { shadow: false });
  }
  // edge lines (solid, worn)
  for (const s of [-1, 1]) {
    let z = -60;
    while (z < 60) { const l = 1 + r() * 7; if (r() > 0.3) kit.box(s * (ROAD_HALF - 0.55), 0.004, z + l / 2, 0.11, 0.008, l, PAINT_W, { shadow: false }); z += l + r() * 2.5; }
  }
  // crosswalk near spawn & mid-street (worn zebra)
  for (const zc of [44, -6]) for (let i = 0; i < 8; i++) {
    const x = -ROAD_HALF + 0.8 + i * 1.05; if (r() < 0.15) continue;
    kit.box(x, 0.005, zc, 0.5, 0.009, 3.0 - r() * 0.8, PAINT_W, { shadow: false });
  }
  // asphalt patches (slightly raised), cracks, potholes, oil stains, sand drifts
  for (let i = 0; i < 24; i++) {
    const x = (r() - 0.5) * 7.5, z = -58 + r() * 116, w = 0.8 + r() * 2.4, d = 0.8 + r() * 3;
    kit.box(x, 0.007, z, w, 0.014, d, ASPH_PATCH, { rotY: (r() - 0.5) * 0.2, shadow: false });
  }
  for (let i = 0; i < 9; i++) {
    const x = (r() - 0.5) * 7, z = -55 + r() * 110;
    kit.geo(CYL(0.4 + r() * 0.35, 0.3, 0.02, 10), DUST, compose([x, 0.0, z], [0, r() * 3, 0], [1.3, 1, 1]), { shadow: false });
    for (let k = 0; k < 5; k++) kit.geo(ICO(0.06, 0), K.rubbleDark, compose([x + (r() - 0.5) * 1.2, 0.02, z + (r() - 0.5) * 1.2], [r() * 3, r() * 3, 0], [1, 0.6, 1]), { shadow: false, chunk: Kit.chunkOf(z) });
  }
  for (let i = 0; i < 0; i++) kit.geo(CYL(0.5 + r() * 0.6, 0.5, 0.004, 12), CRACK, compose([(r() - 0.5) * 6, 0.005, -58 + r() * 116], [0, r() * 3, 0], [1.4 + r(), 1, 1]), { shadow: false });
  for (const s of [-1, 1]) for (let z = -60; z < 60; z += 3 + r() * 6) kit.box(s * (ROAD_HALF - 0.25 - r() * 0.2), 0.008, z, 0.35 + r() * 0.4, 0.014, 1.5 + r() * 3, DUST, { rotY: (r() - 0.5) * 0.08, shadow: false });
  // manholes & kerb drains
  for (const [x, z] of [[1.6, 50], [-1.8, 30], [2.1, 8], [-1.2, -18], [1.4, -40]]) {
    kit.geo(CYL(0.36, 0.36, 0.03, 18), K.rust, compose([x, 0.002, z]), { shadow: false });
    kit.geo(CYL(0.42, 0.42, 0.02, 18), CRACK, compose([x, 0.001, z]), { shadow: false });
    for (let k = -2; k <= 2; k++) kit.box(x + k * 0.12, 0.018, z, 0.03, 0.004, 0.55 - Math.abs(k) * 0.08, CRACK, { shadow: false });
  }
  for (const s of [-1, 1]) for (let z = -54; z < 60; z += 15) {
    const x = s * (ROAD_HALF - 0.22);
    kit.box(x, 0.004, z, 0.42, 0.01, 0.9, K.dark, { shadow: false });
    for (let k = 0; k < 7; k++) kit.box(x, 0.012, z - 0.38 + k * 0.127, 0.4, 0.012, 0.04, K.metalDark, { shadow: false });
    kit.boxMinMax(s * ROAD_HALF - s * 0.001, 0.02, z - 0.4, s * ROAD_HALF + s * 0.01, 0.12, z + 0.4, K.dark, { shadow: false });
  }
}

// ------------------------------------------------------------------------------------------- alleys
function alleys(kit, ctx) {
  const r = kit.rng;
  for (const A of ALLEYS) {
    const s = A.s;
    kit.boxMinMax(s * SIDEWALK_X, 0, A.z0, s * BACK_X, KERB_H + 0.002, A.z1, ALLEY, { shadow: false });
    // centre gutter + puddle stains
    kit.boxMinMax(s * SIDEWALK_X, KERB_H, (A.z0 + A.z1) / 2 - 0.15, s * BACK_X, KERB_H + 0.006, (A.z0 + A.z1) / 2 + 0.15, GUTTER, { shadow: false });
    for (let i = 0; i < 5; i++) kit.box(s * (9 + r() * 10), KERB_H + 0.006, A.z0 + 0.5 + r() * 3, 0.6 + r(), 0.006, 0.6 + r(), DUST, { shadow: false, rotY: r() * 3 });
  }
  for (const s of [-1, 1]) {
    kit.boxMinMax(s * BACK_X, 0, -66, s * OUTER_X, KERB_H, 66, BACKDIRT, { shadow: false });
    // worn concrete path stones
    for (let z = -60; z < 60; z += 1.4 + r() * 2) kit.box(s * (21.2 + r() * 1.6), KERB_H + 0.01, z, 0.6 + r() * 0.5, 0.03, 0.5 + r() * 0.4, ALLEY, { rotY: r(), shadow: false });
  }
}

// ------------------------------------------------------------------------------------------- perimeter: outer walls, end gates, rubble
function perimeter(kit, ctx) {
  const r = kit.rng;
  const wallH = 3.6;
  for (const s of [-1, 1]) {
    // outer compound wall along the back alleys
    for (let z = -63; z < 63; z += 6) {
      const h = wallH + (r() - 0.5) * 0.3;
      kit.boxMinMax(s * OUTER_X, 0, z, s * (OUTER_X + 0.4), h, z + 6, OUTER);
      kit.boxMinMax(s * (OUTER_X - 0.04), h, z - 0.02, s * (OUTER_X + 0.44), h + 0.1, z + 6.02, K.trim);
      kit.boxMinMax(s * (OUTER_X - 0.03), 0, z, s * OUTER_X, 0.6, z + 6, mk('concrete', { color: 0x857b6c }), { shadow: false });
      // piers
      kit.boxMinMax(s * (OUTER_X - 0.12), 0, z - 0.25, s * (OUTER_X + 0.45), h + 0.25, z + 0.25, OUTER);
      // broken glass / barbed wire on top
      if (r() < 0.6) coilWire(kit, new THREE.Vector3(s * (OUTER_X + 0.2), h + 0.3, z + 0.3), new THREE.Vector3(s * (OUTER_X + 0.2), h + 0.3, z + 5.7), 0.22);
      if (r() < 0.25) kit.ownGeo(atlasPlane(ctx.atlas, r() < 0.5 ? 18 : 19), ctx.atlas.material, Face.span('x', s * (OUTER_X - 0.005), -s, z, z + 6).mat([3, 1.6, 0], [0, 0, 0], [2.6, 0.7, 1]));
    }
    kit.colMinMax(s * OUTER_X, -1, -70, s * (OUTER_X + 0.45), wallH + 0.3, 70, { surface: 'plaster' });
    // back alley end walls with sheet-metal gates
    for (const ez of [-1, 1]) {
      const z = ez * END_Z;
      kit.boxMinMax(s * BACK_X, 0, z, s * (OUTER_X + 0.4), wallH + 0.4, z + ez * 0.4, OUTER, { col: { surface: 'plaster' } });
      kit.boxMinMax(s * (BACK_X + 0.6), 0.1, z - ez * 0.02, s * (BACK_X + 3.2), 2.6, z + ez * 0.02, mk('metal_painted', { color: 0x4f6a5a }));
      for (let k = 0; k < 9; k++) kit.boxMinMax(s * (BACK_X + 0.6 + k * 0.29), 0.1, z - ez * 0.03, s * (BACK_X + 0.65 + k * 0.29), 2.6, z - ez * 0.05, mk('metal_painted', { color: 0x40574a }), { shadow: false });
      rubble(kit, r, s * 22, z - ez * 1.4, 1.2, 0.9, 0.7, { gy: KERB_H });
    }
  }
  // ---- south end (enemy side): T-wall blast barrier with steel gate
  endBarrier(kit, ctx, -1);
  // ---- north end (behind player): collapsed building + container + T-walls
  endBarrier(kit, ctx, 1);
}

function coilWire(kit, a, b, rad) {
  const n = Math.max(6, Math.round(a.distanceTo(b) / 0.18));
  const pts = [];
  const dir = new THREE.Vector3().subVectors(b, a); const len = dir.length(); dir.normalize();
  const side = new THREE.Vector3(-dir.z, 0, dir.x);
  for (let i = 0; i <= n * 5; i++) {
    const t = i / (n * 5), ang = t * n * Math.PI * 2;
    pts.push(new THREE.Vector3().copy(a).addScaledVector(dir, t * len).addScaledVector(side, Math.cos(ang) * rad).add(new THREE.Vector3(0, Math.sin(ang) * rad, 0)));
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 5, 0.006, 3, false);
  kit.geo(g, K.metal, null, { shadow: false, uv: 'keep' });
}

function endBarrier(kit, ctx, ez) {
  const r = kit.rng, z = ez * END_Z;
  // T-walls across the street, from facade to facade
  for (let x = -7.25; x <= 7.3; x += 1.5) {
    if (ez < 0 && Math.abs(x) < 2) continue; // gate gap
    tWall(kit, x, z - ez * 0.1, Math.PI / 2 + (r() - 0.5) * 0.02);
  }
  // graffiti / posters on the T-walls
  for (let k = 0; k < 3; k++) kit.ownGeo(atlasPlane(ctx.atlas, 19 - (k % 2)), ctx.atlas.material, compose([-6 + k * 5.2, 1.7, z - ez * 0.24], [0, ez > 0 ? Math.PI : 0, 0], [2.2, 0.6, 1]));
  if (ez < 0) {
    // steel double gate (closed) in the middle
    const gk = mk('metal_painted', { color: 0x3f5a4a });
    kit.boxMinMax(-2.0, 0, z - 0.06, 2.0, 3.4, z + 0.06, gk, { col: { surface: 'metal' } });
    for (let x = -1.9; x < 2; x += 0.25) kit.boxMinMax(x, 0.1, z + 0.06, x + 0.06, 3.3, z + 0.1, mk('metal_painted', { color: 0x34493c }), { shadow: false });
    for (const y of [0.4, 1.7, 3.0]) kit.boxMinMax(-2, y, z + 0.06, 2, y + 0.12, z + 0.12, mk('metal_painted', { color: 0x34493c }), { shadow: false });
    kit.boxMinMax(-0.02, 0, z + 0.06, 0.02, 3.4, z + 0.14, K.black, { shadow: false });
    for (const x of [-2.15, 2.15]) kit.boxMinMax(x - 0.15, 0, z - 0.2, x + 0.15, 4.0, z + 0.2, K.jersey);
    kit.ownGeo(atlasPlane(ctx.atlas, 17), ctx.atlas.material, compose([0, 2.4, z + 0.13], [0, 0, 0], [3.0, 0.45, 1]));
    coilWire(kit, new THREE.Vector3(-7.5, 3.45, z + 0.1), new THREE.Vector3(7.5, 3.45, z + 0.1), 0.25);
    // sandbag nest in front of the gate (enemy side)
    sandbagWall(kit, r, -4.5, z + 2.6, 3.0, 0.15, { layers: 4 });
    rubble(kit, r, 5.6, z + 1.6, 1.9, 1.3, 1.0);
  } else {
    // collapsed building rubble spilling over the barrier + container
    rubble(kit, r, -5.2, z - 2.2, 2.8, 2.0, 1.6);
    rubble(kit, r, 6.0, z - 1.6, 1.8, 1.5, 1.1);
    container(kit, 1.2, z - 1.7, Math.PI / 2 + 0.06, 0x7a3a2a);
    coilWire(kit, new THREE.Vector3(-7.5, 3.45, z), new THREE.Vector3(7.5, 3.45, z), 0.25);
  }
}

// ------------------------------------------------------------------------------------------- skyline (beyond bounds, visual only)
function skyline(kit, ctx) {
  const r = kit.rng;
  const bg = (x0, x1, z0, z1, h) => {
    const k = r() < 0.5 ? BG1 : BG2;
    kit.boxMinMax(x0, 0, z0, x1, h, z1, k, { shadow: false });
    // parapet line + dark window grid on visible faces (cheap)
    kit.boxMinMax(x0 - 0.1, h, z0 - 0.1, x1 + 0.1, h + 0.6, z1 + 0.1, ROOFTILE, { shadow: false });
    const faces = [];
    if (Math.abs(x0) > 20 || Math.abs(x1) > 20) faces.push(Face.span('x', Math.abs(x0) < Math.abs(x1) ? x0 : x1, Math.abs(x0) < Math.abs(x1) ? -Math.sign(x1) : -Math.sign(x0), z0, z1));
    if (Math.abs(z0) > 60 || Math.abs(z1) > 60) { const zz = Math.abs(z0) < Math.abs(z1) ? z0 : z1; faces.push(Face.span('z', zz, -Math.sign(zz), x0, x1)); }
    for (const F of faces) for (let v = 4; v < h - 1.5; v += 3.2) for (let u = 1; u < F.len - 1.5; u += 2.6 + r() * 1.2) {
      if (r() < 0.25) continue;
      // dusk skyline: ~40% of windows lit warm (rare cool), the rest dark glass planes
      const hh = hash01(u * 1.3 + x0, v * 2.1, z0 + F.o.x);
      if (hh < 0.40) kit.ownGeo(WIN_PLANE, hh < 0.06 ? LITWIN_COOL : LITWIN, F.mat([u + 0.5, v + 0.7, 0.02], [0, 0, 0], [1.0, 1.4, 1]));
      else kit.geo(WIN_PLANE, DARKWIN, F.mat([u + 0.5, v + 0.7, 0.02], [0, 0, 0], [1.0, 1.4, 1]), { shadow: false, uv: 'keep' });
    }
    if (r() < 0.6) waterTankLite(kit, (x0 + x1) / 2 + (r() - 0.5) * 3, h, (z0 + z1) / 2 + (r() - 0.5) * 3);
    if (r() < 0.4) satDish(kit, new THREE.Vector3((x0 + x1) / 2, h, (z0 + z1) / 2), r() * 6, 0.5);
  };
  // behind the outer walls
  for (const s of [-1, 1]) {
    let z = -70;
    while (z < 70) {
      const d = 6 + r() * 8, h = 6 + r() * 11;
      bg(s * (OUTER_X + 2.5 + r() * 2), s * (OUTER_X + 16), z, z + d, h);
      if (r() < 0.6) bg(s * (OUTER_X + 18), s * (OUTER_X + 30), z + 1, z + d - 1, h + 3 + r() * 8);
      z += d + (r() < 0.3 ? 2 + r() * 2 : 0);
    }
  }
  // beyond the end gates
  for (const ez of [-1, 1]) {
    let x = -42;
    while (x < 42) {
      const w = 6 + r() * 9, h = 9 + r() * 14;
      const z0 = ez * (68 + r() * 8);
      bg(x, x + w, Math.min(z0, z0 + ez * 12), Math.max(z0, z0 + ez * 12), h);
      x += w + r() * 1.5;
    }
  }
  // minaret + dome far south-west, water tower north-east: strong silhouettes for orientation
  const mk2 = mk('plaster_painted', { color: 0xb8b0a0 });
  const mx = -18, mz = -98;
  kit.geo(CYL(1.6, 1.8, 26, 12), mk2, compose([mx, 13, mz]), { shadow: false });
  kit.geo(CYL(2.3, 2.0, 0.8, 12), mk2, compose([mx, 20, mz]), { shadow: false });
  kit.geo(CYL(1.2, 1.4, 6, 12), mk2, compose([mx, 29, mz]), { shadow: false });
  kit.geo(CYL(1.7, 1.5, 0.5, 12), mk2, compose([mx, 26.2, mz]), { shadow: false });
  kit.geo(new THREE.SphereGeometry(1.25, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mk('metal_painted', { color: 0x2f6a5e }), compose([mx, 32, mz], [0, 0, 0], [1, 1.4, 1]), { shadow: false });
  kit.geo(CYL(0.05, 0.05, 2.5, 5), K.metal, compose([mx, 34.5, mz]), { shadow: false });
  kit.geo(new THREE.SphereGeometry(9, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), mk('metal_painted', { color: 0x35685c }), compose([mx + 14, 14, mz - 6]), { shadow: false });
  kit.boxMinMax(mx + 4, 0, mz - 16, mx + 24, 14, mz + 4, mk2, { shadow: false });
  const tx = 22, tz = 92;
  for (const sx of [-2, 2]) for (const sz of [-2, 2]) kit.box(tx + sx, 9, tz + sz, 0.3, 18, 0.3, K.metalDark, { shadow: false });
  kit.geo(CYL(4, 4, 4, 16), mk('metal_painted', { color: 0xd8d6cc }), compose([tx, 20, tz]), { shadow: false });
  // tall apartment blocks far away
  for (const [x, z, w, d, h] of [[-36, -88, 10, 10, 30], [30, -84, 12, 9, 26], [-30, 88, 12, 10, 22], [8, 104, 16, 10, 28]]) bg(x, x + w, z, z + d, h);
}
function waterTankLite(kit, x, y, z) { kit.geo(CYL(0.6, 0.6, 1.2, 10), mk('plastic', { color: 0x1d1e20 }), compose([x, y + 1.1, z]), { shadow: false }); }

// ------------------------------------------------------------------------------------------- overhead cables, bunting, lamps
function overhead(kit, ctx) {
  const r = kit.rng;
  const fxAt = (s, z) => { const B = BUILDINGS.find((b) => b.s === s && z >= b.z0 && z <= b.z1); return B ? { x: s * (B.fx ?? 8), h: buildingHeight(B) } : null; };
  for (let z = -56; z < 58; z += 4 + r() * 5) {
    const a = fxAt(-1, z), b = fxAt(1, z + (r() - 0.5) * 3);
    if (!a || !b) continue;
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const ya = Math.min(a.h - 0.5, 4.6 + r() * 3.2), yb = Math.min(b.h - 0.5, 4.6 + r() * 3.2);
      const A = new THREE.Vector3(a.x + 0.1, ya, z + k * 0.3), Bv = new THREE.Vector3(b.x - 0.1, yb, z + (r() - 0.5) * 3);
      cable(kit, A, Bv, 0.5 + r() * 0.9, 0.013, { shadow: false }); // no shadow: thin cable shadows read as black road scribbles
    }
    if (r() < 0.3) { // bunting flags
      const ya = Math.min(a.h - 0.5, 6.2), A = new THREE.Vector3(a.x + 0.1, ya, z), Bv = new THREE.Vector3(b.x - 0.1, ya - 0.3, z + 1);
      cable(kit, A, Bv, 0.8, 0.006, { shadow: false });
      const tri = cached('flagTri', () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-0.13, 0, 0, 0.13, 0, 0, 0, -0.32, 0, 0.13, 0, 0, -0.13, 0, 0, 0, -0.32, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1, 1, 0, 0, 0, 0.5, 1], 2)); g.computeVertexNormals(); return g; });
      const n2 = 26;
      for (let i = 1; i < n2; i++) {
        const t = i / n2, p = new THREE.Vector3().lerpVectors(A, Bv, t); p.y -= 0.8 * 4 * t * (1 - t);
        const yaw = Math.atan2(Bv.x - A.x, Bv.z - A.z) + Math.PI / 2;
        kit.geo(tri, awn(AWNING[i % AWNING.length]), compose([p.x, p.y, p.z], [(r() - 0.5) * 0.3, yaw, 0], [1, 1, 1]), { shadow: false, uv: 'keep' });
      }
    }
  }
  // ---- festoon string lights across the street (the lantern-market signature at dusk).
  // Own rng stream so street-cover randomness downstream is unchanged. Merged emissive bulbs: 3 draw calls.
  {
    const fr = makeRng(20261221);
    const bulbGeo = cached('festoonBulb', () => new THREE.SphereGeometry(0.07, 6, 4));
    const poolGeo = cached('lightPool', () => new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2));
    const mats = [ctx.bulb, ctx.bulb, ctx.lanternMats?.[0] ?? ctx.bulb, ctx.bulb, ctx.lanternMats?.[1] ?? ctx.bulb, ctx.bulb];
    for (let z = 52; z > -56; z -= 10.5) {
      const ya = 5.5 + fr() * 0.7, yb = 5.5 + fr() * 0.7, sag = 0.75;
      const A = new THREE.Vector3(-7.9, ya, z), Bv = new THREE.Vector3(7.9, yb, z + (fr() - 0.5) * 1.6);
      cable(kit, A, Bv, sag, 0.008, { shadow: false });
      const n = 13;
      for (let i = 1; i < n; i++) {
        const t = i / n, p = new THREE.Vector3().lerpVectors(A, Bv, t);
        p.y -= sag * 4 * t * (1 - t) + 0.09;
        kit.ownGeo(bulbGeo, mats[i % mats.length], compose([p.x, p.y, p.z], [0, 0, 0], [1, 1.3, 1]));
      }
      if (ctx.poolMat) kit.ownGeo(poolGeo, ctx.poolMat, compose([0, 0.02, z], [0, 0, 0], [2.6, 1, 2.0]));
    }
    // warm pools spilling from shopfronts + market stalls
    if (ctx.poolMat) {
      for (const sd of [-1, 1]) for (let z = -54; z < 58; z += 12)
        kit.ownGeo(poolGeo, ctx.poolMat, compose([sd * 6.5, KERB_H + 0.02, z + (sd > 0 ? 3 : 0)], [0, 0, 0], [1.6, 1, 2.4]));
      for (const [x, z] of [[-3.15, 37.6], [-3.15, 34.6], [3.15, 19.6], [3.15, 16.6], [-1.05, -10.2], [1.05, -10.2], [-3.15, -36], [-3.15, -38.9]])
        kit.ownGeo(poolGeo, ctx.poolMat, compose([x, 0.021, z], [0, 0, 0], [1.7, 1, 1.7]));
    }
  }
  // lamp posts
  let side = 1;
  for (let z = 50; z > -56; z -= 13) {
    lampPost(kit, side * (ROAD_HALF + 0.55), z, side > 0 ? -Math.PI / 2 : Math.PI / 2, KERB_H, ctx.lampMat);
    if (ctx.poolMat) { // fake warm pool under the lamp head (no extra real lights)
      const poolGeo = cached('lightPool', () => new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2));
      kit.ownGeo(poolGeo, ctx.poolMat, compose([side * (ROAD_HALF - 0.9), 0.022, z], [0, 0, 0], [2.0, 1, 2.0]));
    }
    side = -side;
  }
}

// ------------------------------------------------------------------------------------------- street cover (main lane)
function lowWallPlanter(kit, r, x, z, len, yaw, gy = 0) {
  const h = 1.0;
  kit.box(x, gy + h / 2, z, len, h, 0.55, mk('concrete', { color: 0xcfc5b0 }), { rotY: yaw, col: { surface: 'concrete', cover: true, vaultable: true } });
  kit.box(x, gy + h + 0.04, z, len + 0.08, 0.08, 0.63, K.trim, { rotY: yaw });
  kit.box(x, gy + 0.08, z, len + 0.02, 0.16, 0.57, K.stone, { rotY: yaw, shadow: false });
  kit.box(x, gy + h - 0.04, z, len - 0.12, 0.04, 0.43, K.dirt, { rotY: yaw, shadow: false });
  for (let i = 0; i < Math.round(len / 0.7); i++) {
    const [px, pz] = at(x, z, yaw, -len / 2 + 0.35 + i * 0.7, 0);
    for (let k = 0; k < 2; k++) kit.geo(ICO(0.16 + r() * 0.08, 1), K.leaf, compose([px + (r() - 0.5) * 0.3, gy + h + 0.12 + r() * 0.12, pz + (r() - 0.5) * 0.2], [r() * 3, r() * 3, 0], [1.2, 0.7, 1]));
    for (let k = 0; k < 4; k++) kit.geo(ICO(0.08 + r() * 0.07, 1), r() < 0.5 ? K.leaf : K.leafDark, compose([px + (r() - 0.5) * 0.45, gy + h + 0.08 + r() * 0.1, pz + (r() - 0.5) * 0.3], [r() * 3, r() * 3, 0], [1.1, 0.75, 1]), { shadow: false });
  }
  kit.coverObj(x, z, len / 2, 0.28, yaw, h + 0.08, gy, { sides: 'long' });
}

function palm(kit, r, x, z, gy) {
  const h = 6 + r() * 2.5, lean = (r() - 0.5) * 0.25;
  const segs = 10;
  for (let i = 0; i < segs; i++) {
    const t = i / segs, y = gy + 0.5 + t * h;
    kit.geo(CYL(0.17 - t * 0.04, 0.2 - t * 0.04, h / segs + 0.05, 8), mk('wood', { color: 0x7a6a52 }), compose([x + lean * t * t * h * 0.3, y + h / segs / 2, z], [0, r() * 3, lean * t * 0.5], [1, 1, 1]));
  }
  const tx = x + lean * h * 0.3, ty = gy + 0.5 + h;
  const frond = cached('frond', () => {
    const g = new THREE.PlaneGeometry(0.55, 2.8, 2, 8); g.rotateX(-Math.PI / 2); g.translate(0, 0, -1.4);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const t = -p.getZ(i) / 2.8; p.setY(i, 0.4 * t - 1.1 * t * t + Math.abs(p.getX(i)) * 0.4); p.setX(i, p.getX(i) * (1 - t * 0.85)); }
    g.computeVertexNormals(); return g;
  });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2 + r() * 0.3;
    kit.geo(frond, i % 2 ? K.leaf : K.leafDark, compose([tx, ty, z], [(r() - 0.3) * 0.4, a, 0], [1, 1, 1]), { uv: 'keep' });
    const fb = frond.clone(); const ix = fb.index.array; for (let k = 0; k < ix.length; k += 3) { const t = ix[k]; ix[k] = ix[k + 1]; ix[k + 1] = t; }
    kit.geo(fb, i % 2 ? K.leaf : K.leafDark, compose([tx, ty - 0.01, z], [(r() - 0.3) * 0.4, a, 0], [1, 1, 1]), { uv: 'keep', shadow: false });
  }
  // planter ring
  kit.geo(CYL(0.75, 0.8, 0.5, 14), K.stone, compose([x, gy + 0.25, z]));
  kit.geo(CYL(0.68, 0.68, 0.02, 14), K.dirt, compose([x, gy + 0.5, z]), { shadow: false });
  kit.collider(x, gy + 0.25, z, 0.75, 0.25, 0.75, { surface: 'concrete' });
  kit.collider(x, gy + 0.5 + h / 2, z, 0.18, h / 2, 0.18, { surface: 'wood' });
}

function streetCover(kit, ctx) {
  const r = kit.rng;
  const P = Math.PI;
  // near spawn
  jersey(kit, -2.6, 49, P / 2 + 0.15); jersey(kit, 2.9, 48.4, P / 2 - 0.22);
  car(kit, r, 3.25, 41, 0.04, { type: 'sedan', color: CAR_COLORS[0] });
  stall(kit, r, -3.15, 37.6, P / 2, { colors: [AWNING[0], AWNING[1]], goods: 'produce' });
  stall(kit, r, -3.15, 34.6, P / 2, { colors: [AWNING[3], AWNING[1]], goods: 'sacks' });
  sandbagWall(kit, r, 1.9, 30, 3.0, 0.05, { layers: 4 });
  car(kit, r, -1.3, 23.5, 0.55, { burnt: true, type: 'sedan', roll: 0.04 });
  stall(kit, r, 3.15, 19.6, -P / 2, { colors: [AWNING[2], AWNING[1]], goods: 'produce' });
  stall(kit, r, 3.15, 16.6, -P / 2, { colors: [AWNING[4], AWNING[1]], goods: 'cloth' });
  crateStack(kit, r, -2.0, 12.2, 0.2, 0, { tall: true });
  dumpster(kit, 6.8, 10.2, P / 2, 0x2f5240, { gy: KERB_H });
  lowWallPlanter(kit, r, -2.7, 5.0, 3.2, 0.06);
  jersey(kit, 2.6, 5.6, P / 2 - 0.12);
  car(kit, r, -3.25, -3.2, P + 0.03, { type: 'pickup', color: CAR_COLORS[4] });
  stall(kit, r, -1.05, -10.2, -P / 2, { colors: [AWNING[5], AWNING[1]], goods: 'produce' });
  stall(kit, r, 1.05, -10.2, P / 2, { colors: [AWNING[0], AWNING[3]], goods: 'sacks' });
  crate(kit, 0.2, 0, -12.2, 0.7, 0.65, 0.7, 0.3, { cover: true }); crate(kit, -0.5, 0, -12.6, 0.7, 0.6, 0.7, -0.2, { cover: true });
  sandbagWall(kit, r, 2.5, -16.2, 3.0, 0.1, { layers: 4 });
  car(kit, r, 1.9, -22.6, -0.6, { burnt: true, type: 'hatch' });
  jersey(kit, -1.3, -28.2, P / 2); jersey(kit, 1.85, -28.4, P / 2 + 0.1);
  dumpster(kit, -6.85, -25.5, P / 2, 0x3c5a73, { gy: KERB_H });
  stall(kit, r, -3.15, -36.0, P / 2, { colors: [AWNING[2], AWNING[3]], goods: 'produce' });
  stall(kit, r, -3.15, -38.9, P / 2, { colors: [AWNING[0], AWNING[1]], goods: 'cloth' });
  crateStack(kit, r, -0.6, -31.4, -0.3, 0, { tall: false });
  // hero prop: burnt-out cargo truck slewed across the east lane
  burntTruck(kit, r, 2.0, -36.2, -0.22);
  // kerb-side rubble spills from damaged facades, loose tyres
  rubble(kit, r, -3.85, 18.2, 0.9, 1.6, 0.5);
  rubble(kit, r, 3.9, -1.2, 0.9, 1.5, 0.45);
  rubble(kit, r, -3.85, -24.2, 1.0, 1.7, 0.55);
  rubble(kit, r, 3.85, 26.6, 0.85, 1.3, 0.42);
  rubble(kit, r, -6.9, 4.0, 0.8, 1.2, 0.55, { gy: KERB_H });
  rubble(kit, r, 6.9, -8.6, 0.8, 1.3, 0.6, { gy: KERB_H });
  for (const [x, z, up] of [[-2.2, 44.5, 0], [1.6, 25.2, 1], [-0.4, 15.6, 0], [3.4, 8.2, 0], [-3.6, 0.6, 1], [0.8, -19.6, 0], [-2.9, -30.6, 0], [3.6, -27.2, 1], [-0.9, -44.0, 0], [4.0, -33.0, 0]]) looseTyre(kit, r, x, z, 0, !!up);
  kerbDebris(kit, r, [
    { x0: -4.45, x1: -3.6, z0: -58, z1: 58, n: 120, gy: 0 }, { x0: 3.6, x1: 4.45, z0: -58, z1: 58, n: 120, gy: 0 },
    { x0: -3.5, x1: 3.5, z0: -58, z1: 58, n: 90, gy: 0 },
    { x0: -7.9, x1: -4.8, z0: -58, z1: 58, n: 65, gy: KERB_H }, { x0: 4.8, x1: 7.9, z0: -58, z1: 58, n: 65, gy: KERB_H },
    { x0: 20.2, x1: 23.8, z0: -60, z1: 60, n: 50, gy: KERB_H }, { x0: -23.8, x1: -20.2, z0: -60, z1: 60, n: 50, gy: KERB_H },
  ]);
  car(kit, r, 3.25, -43.2, 0.02, { type: 'hatch', color: CAR_COLORS[2] });
  // enemy-end fortification: container + T-walls hide the spawn
  container(kit, -1.6, -50, P / 2 + 0.03, 0x2f4f6a);
  tWall(kit, 2.6, -52.6, P / 2); tWall(kit, 4.1, -52.6, P / 2);
  kit.coverObj(3.35, -52.6, 1.5, 0.15, 0, 3.2, 0);
  sandbagWall(kit, r, 2.9, -46.8, 2.6, 0.0, { layers: 4 });
  tyreStack(kit, r, -4.0, -45.5, 4); tyreStack(kit, r, -3.4, -45.9, 3);
  drum(kit, 0.9, 0, -47.5, 0x2a5a8a); drum(kit, 1.5, 0, -47.9, 0x8a2a1a); drum(kit, 1.2, 0, -48.6, 0x2a5a8a, { tipped: true, yaw: 1.2 });
}

// ------------------------------------------------------------------------------------------- sidewalk life
function sidewalkLife(kit, ctx) {
  const r = kit.rng;
  const y = KERB_H;
  for (const s of [-1, 1]) {
    for (let z = -55; z < 55; z += 5 + r() * 6) {
      const x = s * (7.3 - r() * 0.3), c = Kit.chunkOf(z), k = r();
      if (Math.abs(z - 36) < 6 && s > 0) continue; // café frontage
      if (s < 0 && ((z > 38.5 && z < 43.5) || (z > 5.5 && z < 15.5))) continue; // shop door, workshop door + garage
      if (ALLEYS.some((a) => a.s === s && z > a.z0 - 1.2 && z < a.z1 + 1.2)) continue;
      if (k < 0.2) pottedPlant(kit, r, x, y, z, { size: 0.8 + r() * 0.5 });
      else if (k < 0.35) trashBags(kit, r, x, y, z, 2 + Math.floor(r() * 3), { chunk: c });
      else if (k < 0.5) { plasticChair(kit, x, y, z, s * P2() + (r() - 0.5), r.pick([K.chairW, K.chairR, K.chairB])); if (r() < 0.5) plasticChair(kit, x, y, z + 0.8, s * P2() + (r() - 0.5), K.chairW); }
      else if (k < 0.62) { crate(kit, x, y, z, 0.6, 0.45, 0.45, r(), { cover: false }); if (r() < 0.6) produceCrate(kit, r, x, y + 0.45, z, r()); }
      else if (k < 0.7) gasCylinder(kit, x, y, z, r.pick([0x2c5c8c, 0x8a2a2a, 0x3a6a3a]));
      else if (k < 0.78) { pallet(kit, x - s * 0.1, y, z, r() * 0.3, { chunk: c }); }
      else if (k < 0.86) sack(kit, r, x, y, z, { color: 0xc8b68a });
    }
    // bollards at alley mouths
    for (const A of ALLEYS.filter((a) => a.s === s)) for (const dz of [0.6, 1.6, 2.4, 3.4]) bollard(kit, s * (SIDEWALK_X - 0.5), A.z0 + dz, y);
  }
  palm(kit, r, 6.3, 26.2, y); palm(kit, r, -6.3, -19.5, y); palm(kit, r, 6.4, -46.5, y);
}
const P2 = () => Math.PI / 2;

// ------------------------------------------------------------------------------------------- alleys & back alleys
function alleyLife(kit, ctx) {
  const r = kit.rng;
  const y = KERB_H;
  for (const A of ALLEYS) {
    const s = A.s, zc = (A.z0 + A.z1) / 2;
    // overhead laundry + cables across the alley
    for (let k = 0; k < 3; k++) {
      const x = s * (10 + k * 3.5 + r()), a = new THREE.Vector3(x, 5 + r() * 2, A.z0), b = new THREE.Vector3(x + s * (r() - 0.5), 5 + r() * 2, A.z1);
      cable(kit, a, b, 0.25, 0.008, { shadow: false });
      if (r() < 0.6) for (let t = 0.2; t < 0.85; t += 0.18 + r() * 0.1) {
        const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= 0.25 * 4 * t * (1 - t);
        kit.box(p.x, p.y - 0.3, p.z, 0.01, 0.55, 0.4 + r() * 0.3, mk('fabric', { color: r.pick([0xe8e4da, 0x3a5a8a, 0xb03a2a, 0xd8b04a]) }));
      }
    }
    // cover inside alleys: crate stack or dumpster + clutter against walls
    const side = r() < 0.5 ? A.z0 + 0.85 : A.z1 - 0.85;
    if (r() < 0.5) { dumpster(kit, s * 13.5, side, 0, r() < 0.5 ? 0x2f5240 : 0x3c5a73, { gy: y }); }
    else crateStack(kit, r, s * 13.0, side + (side > zc ? -0.8 : 0), 0, y, { tall: r() < 0.6 });
    trashBags(kit, r, s * 17.5, y, A.z1 - 0.6, 3, { chunk: Kit.chunkOf(zc) });
    pallet(kit, s * 18.8, y, A.z0 + 0.6, Math.PI / 2 + 0.1);
    gasCylinder(kit, s * 10.0, y, A.z1 - 0.35, 0x8a2a2a);
  }
  // back alleys: dumpsters, rubble, burnt car, sandbags, pallets — cover for flanking routes
  for (const s of [-1, 1]) {
    const items = s > 0
      ? [['dump', 50], ['crates', 38], ['sand', 26], ['rubble', 14], ['car', 2], ['dump', -10], ['crates', -20], ['sand', -40], ['rubble', -52]]
      : [['crates', 52], ['dump', 40], ['rubble', 24], ['sand', 12], ['dump', -6], ['car', -24], ['crates', -38], ['sand', -46], ['dump', -58]];
    for (const [t, z] of items) {
      const xa = s * 21.6, xb = s * 22.9;
      if (t === 'dump') dumpster(kit, s * 23.1, z, Math.PI / 2, r.pick([0x2f5240, 0x3c5a73, 0x6a4a2a]), { gy: y });
      else if (t === 'crates') crateStack(kit, r, s * 23.25, z, s > 0 ? -Math.PI / 2 : Math.PI / 2, y, { tall: r() < 0.5 });
      else if (t === 'sand') sandbagWall(kit, r, s * 21.4, z, 2.4, 0, { gy: y, layers: 4 });
      else if (t === 'rubble') rubble(kit, r, xb, z, 1.3, 1.6, 0.8, { gy: y });
      else if (t === 'car') car(kit, r, s * 22.5, z, 0.03, { burnt: true, type: 'sedan', gy: y });
      trashBags(kit, r, s * 20.6, y, z + 3, 2, { chunk: Kit.chunkOf(z) });
      if (r() < 0.5) tyreStack(kit, r, s * 23.4, z + 4.5, 2 + Math.floor(r() * 3), y);
    }
  }
}
