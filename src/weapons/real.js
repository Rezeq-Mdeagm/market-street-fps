import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

// Real (scanned/modelled, CC-BY) gun models from public/models/<id>.glb, re-expressed in our gun space:
// bore on y = 0, forward −Z, origin at the trigger. Anchors were measured from side/top silhouettes of the
// normalised models (tests/weapons_probe.test.mjs) in the "flipped" frame (muzzle at −Z); `o` is the point in that
// frame that becomes our origin: [bore x, bore y, trigger z].
// Separable parts come from node names or from triangle regions (predicates take flipped-frame coordinates).

const box = (x0, x1, y0, y1, z0, z1) => (x, y, z) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
const AR_BASIS = [[-1, 0, 0], [0, 0, -1], [0, -1, 0]];
const guardHand = (rx, rz) => ({ rx, rz, fingers: [0.01, -0.01, -0.03], index: 'wrap', indexY: 0.03,
  thumb: [[-0.012, 0.03, rz + 0.012], [-rx - 0.01, 0.042, 0.01], [-rx - 0.011, 0.062, 0.0], [-rx - 0.009, 0.078, -0.004]], wrist: [0.024, -0.02, 0.107] });
const rifleHandR = { rx: 0.015, rz: 0.024, fingers: [0.028, 0.008, -0.013], index: 'trigger',
  trigger: [[0.025, 0.05, -0.006], [0.021, 0.062, -0.034], [0.008, 0.071, -0.055], [0.001, 0.069, -0.066]],
  thumb: [[-0.0075, 0.05, 0.036], [-0.025, 0.056, 0.007], [-0.026, 0.056, -0.012], [-0.024, 0.053, -0.028]], wrist: [0.024, 0.0, 0.1] };
const pistolHandR = { rx: 0.015, rz: 0.0225, fingers: [0.018, -0.002, -0.022], index: 'trigger',
  trigger: [[0.025, 0.036, -0.006], [0.021, 0.046, -0.03], [0.007, 0.052, -0.05], [0.001, 0.05, -0.058]],
  thumb: [[-0.0075, 0.04, 0.0345], [-0.025, 0.046, 0.007], [-0.026, 0.047, -0.011], [-0.024, 0.045, -0.032]], wrist: [0.024, -0.01, 0.097] };
const pistolHandL = { rx: 0.03, rz: 0.036, fingers: [-0.008, -0.028, -0.046], index: 'wrap', indexY: 0.012,
  thumb: [[-0.015, 0.02, 0.048], [-0.04, 0.032, 0.007], [-0.034, 0.045, -0.01]], wrist: [0.024, -0.03, 0.106] };

export const REAL_CFG = {
  ar: { flip: true, o: [-0.006, 0.036, 0.075],
    nodes: { mag: /MAGAZINE/, bolt: /BOLT_CARRIER/, adsFade: /REAR_SIGHT/ }, // solid rear aperture: ghosted while aiming
    muzzle: -0.575, sight: [0, 0.06, -0.41], optic: 'iron', eye: 0.34,
    magWell: [0.001, -0.061, -0.075], port: [0.022, 0.0, -0.085],
    gripR: { pos: [0, -0.112, 0.07], rot: [-0.42, 0, 0] }, handR: rifleHandR,
    gripL: { pos: [0, -0.012, -0.275], basis: AR_BASIS }, handL: { ...guardHand(0.03, 0.036), thumb: [[-0.012, 0.03, 0.04], [-0.04, 0.042, 0.004], [-0.041, 0.062, -0.006], [-0.039, 0.078, -0.01]] } },
  smg: { flip: true, o: [0, 0.072, 0.02],
    split: { mag: box(-0.04, 0.04, -0.2, 0.012, -0.16, -0.06) },
    muzzle: -0.36, sight: [0, 0.058, -0.32], optic: 'iron', eye: 0.43,
    magWell: [0, -0.06, -0.113], port: [0.02, 0.008, -0.04],
    gripR: { pos: [0, -0.122, 0.045], rot: [-0.3, 0, 0] }, handR: rifleHandR,
    gripL: { pos: [0, 0.003, -0.21], basis: AR_BASIS }, handL: guardHand(0.026, 0.03) },
  shotgun: { flip: false, o: [0, 0.074, 0.12],
    split: { pump: box(-0.04, 0.04, 0.0, 0.059, -0.315, -0.045) },
    muzzle: -0.65, sight: [0, 0.024, -0.64], optic: 'iron', eye: 0.86,
    magWell: [0, -0.056, -0.08], port: [0.023, 0.0, -0.09],
    gripR: { pos: [0, -0.088, 0.105], rot: [-0.95, 0, 0] }, handR: rifleHandR,
    gripL: { pos: [0, -0.038, -0.32], basis: AR_BASIS, parent: 'pump' }, handL: guardHand(0.024, 0.026) },
  sniper: { flip: true, o: [0, 0.039, 0.2],
    split: { mag: box(-0.04, 0.04, -0.1, -0.012, 0.06, 0.125) },
    muzzle: -0.76, sight: [0, 0.039, 0.1], optic: 'scope', eye: 0.08,
    magWell: [0, -0.057, -0.107], port: [0.02, 0.0, -0.05],
    gripR: { pos: [0, -0.084, 0.12], rot: [-0.7, 0, 0] }, handR: rifleHandR, boltShift: [0.03, 0.084, -0.07],
    gripL: { pos: [0, -0.033, -0.2], basis: AR_BASIS }, handL: guardHand(0.022, 0.02) },
  lmg: { flip: false, o: [0, 0.054, 0.15],
    nodes: { mag: /^Mag_/ },
    muzzle: -0.69, sight: [-0.004, 0.0915, -0.1], optic: 'holo', eye: 0.21,
    magWell: [0, -0.054, -0.133], port: [0.03, 0.0, -0.05],
    gripR: { pos: [0, -0.13, 0.095], rot: [-0.25, 0, 0] }, handR: rifleHandR,
    gripL: { pos: [0, 0.011, -0.35], basis: AR_BASIS }, handL: guardHand(0.03, 0.046) },
  pistol: { flip: true, o: [-0.003, 0.04, 0.02],
    drop: box(-1, 1, -1, -0.036, -1, -0.066), // display plate baked into the source mesh
    split: { bolt: (x, y) => y > 0.026, mag: (x, y) => y < -0.056 },
    muzzle: -0.098, sight: [0, 0.026, -0.09], optic: 'iron', eye: 0.47,
    magWell: [0, -0.03, 0.045], port: [0.012, 0.018, -0.02],
    gripR: { pos: [0, -0.07, 0.04], rot: [-0.37, 0, 0] }, handR: pistolHandR,
    gripL: { pos: [0, -0.074, 0.04], rot: [-0.37, -Math.PI / 2, 0] }, handL: pistolHandL },
  revolver: { flip: true, roll: 0.337, o: [0.002, 0.0485, 0.035], // source model is rolled ~19°
    nodes: { drum: /^wheel_low|^wheel_rot|^wheel_pan|^handle_low|^airtight/, bolt: /^Hammer/ },
    muzzle: -0.18, sight: [0, 0.02, -0.175], optic: 'iron', eye: 0.44,
    drum: [0.0, -0.0095, -0.012], hammerPivot: [0.005, -0.0225, 0.04],
    magWell: [-0.027, -0.02, 0.01], port: [0.02, 0.0, -0.03],
    gripR: { pos: [0.0, -0.082, 0.075], rot: [-0.2, 0, 0] }, handR: pistolHandR,
    gripL: { pos: [0.0, -0.086, 0.075], rot: [-0.2, -Math.PI / 2, 0] }, handL: pistolHandL },
};

const REAL = {};          // id -> { parts: Map(part -> [{geo, mat}]), world: [{geo, mat}] }
export const realGuns = REAL;

/** float, non-indexed copy of a geometry (meshopt/quantised attributes are denormalised), position/normal/uv only */
function floatTris(src, matrix) {
  const g = src.index ? src.toNonIndexed() : src.clone();
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = g.attributes[name]; if (!a) continue;
    const n = a.count, s = a.itemSize, arr = new Float32Array(n * s);
    for (let i = 0; i < n; i++) { arr[i * s] = a.getX(i); if (s > 1) arr[i * s + 1] = a.getY(i); if (s > 2) arr[i * s + 2] = a.getZ(i); }
    out.setAttribute(name, new THREE.BufferAttribute(arr, s));
  }
  if (!out.attributes.normal) out.computeVertexNormals();
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  out.applyMatrix4(matrix);
  return out;
}
/** split a triangle soup by predicate on triangle centroid; returns [inside, outside] (either may be null) */
function splitTris(geo, pred) {
  const p = geo.attributes.position, n = p.count / 3, inT = [], outT = [];
  for (let t = 0; t < n; t++) {
    const i = t * 3;
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    (pred(cx, cy, cz) ? inT : outT).push(t);
  }
  const pick = (list) => {
    if (!list.length) return null;
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(geo.attributes)) {
      const s = a.itemSize, arr = new Float32Array(list.length * 3 * s);
      list.forEach((t, k) => arr.set(a.array.subarray(t * 3 * s, t * 3 * s + 3 * s), k * 3 * s));
      g.setAttribute(name, new THREE.BufferAttribute(arr, s));
    }
    return g;
  };
  return [pick(inT), pick(outT)];
}

function simplify(geo, ratio) {
  if (!MeshoptSimplifier.supported) return geo;
  const g = mergeVertices(geo, 1e-5);
  const idx = g.index.array, pos = g.attributes.position.array;
  const target = Math.max(60, Math.floor((idx.length * ratio) / 3) * 3);
  const [out] = MeshoptSimplifier.simplify(new Uint32Array(idx), new Float32Array(pos), 3, target, 0.02, ['LockBorder']);
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(out), 1));
  return g;
}

function processGun(id, gltf) {
  const cfg = REAL_CFG[id];
  const [ox, oy, oz] = cfg.o;
  // flipped frame -> gun space
  const toGun = new THREE.Matrix4().makeTranslation(-ox, -oy, -oz);
  if (cfg.roll) toGun.multiply(new THREE.Matrix4().makeRotationZ(cfg.roll));
  if (cfg.flip) toGun.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  const scene = gltf.scene; scene.updateMatrixWorld(true);
  const M = new THREE.Matrix4();
  const buckets = new Map(); // part|matUuid -> {part, mat, geos}
  const add = (part, mat, geo) => {
    if (!geo) return;
    const k = part + '|' + mat.uuid;
    if (!buckets.has(k)) buckets.set(k, { part, mat, geos: [] });
    buckets.get(k).geos.push(geo);
  };
  const rel = (pred) => (x, y, z) => pred(x + ox, y + oy, z + oz);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    M.multiplyMatrices(toGun, o.matrixWorld);
    let geo = floatTris(o.geometry, M);
    if (cfg.drop) geo = splitTris(geo, rel(cfg.drop))[1];
    if (!geo) return;
    let part = 'body';
    for (const [p, re] of Object.entries(cfg.nodes ?? {})) if (re.test(o.name)) part = p;
    if (part === 'body') for (const [p, pred] of Object.entries(cfg.split ?? {})) {
      const [a, b] = splitTris(geo, rel(pred)); add(p, mat, a); geo = b; if (!geo) break;
    }
    add(part, mat, geo);
  });
  const parts = new Map();
  for (const b of buckets.values()) {
    const geo = mergeGeometries(b.geos, false); geo.computeBoundingSphere();
    if (!parts.has(b.part)) parts.set(b.part, []);
    parts.get(b.part).push({ geo, mat: b.mat });
    mat0(b.mat);
  }
  // world LOD: everything merged per material, 2 heaviest materials, simplified
  const perMat = new Map();
  for (const list of parts.values()) for (const { geo, mat } of list) { if (!perMat.has(mat)) perMat.set(mat, []); perMat.get(mat).push(geo); }
  const world = [...perMat.entries()].map(([mat, geos]) => ({ mat, geo: mergeGeometries(geos, false) }))
    .sort((a, b) => b.geo.attributes.position.count - a.geo.attributes.position.count).slice(0, 2)
    .map(({ mat, geo }) => { const g = simplify(geo, 0.28); g.computeBoundingSphere(); g.computeBoundingBox(); return { mat, geo: g }; });
  REAL[id] = { parts, world, cfg };
}
function mat0(m) { m.envMapIntensity = m.envMapIntensity ?? 1; }

/** Load and process every real gun model (failures leave that gun procedural). */
export async function loadRealGuns(game, ids = Object.keys(REAL_CFG)) {
  if (game.params?.has?.('procguns')) return REAL;
  try { await MeshoptSimplifier.ready; } catch { /* simplifier optional */ }
  await Promise.all(ids.map(async (id) => {
    try { processGun(id, await game.assets.gltf(`models/${id}.glb`)); }
    catch (e) { console.warn(`[weapons] real model '${id}' unavailable, using procedural`, e?.message ?? e); }
  }));
  return REAL;
}

const meshOf = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; return m; };

/** World LOD (enemies / dropped guns): shared geometry + materials, ≤ 2 draw calls. */
export function buildRealWorld(id) {
  const R = REAL[id]; if (!R) return null;
  const g = new THREE.Group(); g.name = `weapon-world-${id}`;
  for (const { geo, mat } of R.world) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; g.add(m); }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, R.cfg.muzzle); g.add(muzzle);
  g.userData.muzzle = muzzle;
  return g;
}

/**
 * View model parts for models.js: returns { root, info } with body meshes added to root, and animated groups.
 * info mirrors the procedural builders (muzzle, magWell, port, grips, hands, optic, ...).
 */
export function buildRealView(id) {
  const R = REAL[id]; if (!R) return null;
  const c = R.cfg, root = new THREE.Group();
  const groupOf = (part, pivot) => {
    const grp = new THREE.Group();
    if (pivot) grp.position.set(...pivot);
    for (const { geo, mat } of R.parts.get(part) ?? []) {
      const m = meshOf(geo, mat);
      if (pivot) m.position.set(-pivot[0], -pivot[1], -pivot[2]);
      grp.add(m);
    }
    return grp;
  };
  root.add(groupOf('body'));
  let adsFade = null;
  if (R.parts.has('adsFade')) {
    adsFade = groupOf('adsFade');
    adsFade.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.renderOrder = 4; } });
    root.add(adsFade);
  }
  const mag = groupOf('mag', c.magWell);
  const hasMag = R.parts.has('mag');
  let bolt;
  if (R.parts.has('bolt')) bolt = groupOf('bolt', c.hammerPivot ?? null);
  else if (R.parts.has('pump')) bolt = groupOf('pump');
  else bolt = new THREE.Group();
  let cyl = null;
  if (R.parts.has('drum')) {
    const D = c.drum;
    cyl = new THREE.Group(); cyl.position.set(D[0] - 0.004, D[1] - 0.022, D[2]);
    const drum = groupOf('drum', D); drum.position.set(0.004, 0.022, 0); cyl.add(drum);
    cyl.userData.drum = drum;
  }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, c.muzzle);
  const opt = { type: c.optic, sight: new THREE.Vector3(...c.sight) };
  if (c.optic === 'holo') opt.reticle = 0.0115;
  return {
    root, mag, hasMag, bolt, cyl, adsFade,
    info: {
      muzzle, magWell: new THREE.Vector3(...c.magWell), port: new THREE.Vector3(...c.port),
      gripR: c.gripR, gripL: c.gripL, handR: c.handR, handL: c.handL,
      pouch: [-0.05, -0.3, 0.1], boltHand: [-0.024, -0.03, -0.075], boltShift: c.boltShift, optic: opt, eye: c.eye,
    },
  };
}
