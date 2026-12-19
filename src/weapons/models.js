import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { grainTextures, reticleTexture, flashTextures, finishAlbedo } from './textures.js';
import { GUNS } from './guns.js';
import { buildRealWorld, buildRealView } from './real.js';

// Procedural weapon models. Gun space: metres, bore axis on y = 0, forward = −Z, x = right, origin near the trigger.
// createWeaponModel(game, id, { lod: 'view' | 'world' }) -> Group with userData:
//   muzzle (Object3D at barrel tip), and for 'view': mag, bolt, slide, sight (Vector3 aim point), gripR, gripL,
//   port (ejection port), flash (muzzle flash group), magWell, boltAnchor.
// 'world' LOD is a single merged mesh (vertex coloured, one draw call), geometry cached per weapon id.

// ------------------------------------------------------------------ shape helpers
/** Polygon [[z,y],...] with rounded corners -> THREE.Shape (shape x = gun z, shape y = gun y) */
export function roundedShape(pts, r = 0.002, shape = new THREE.Shape()) {
  const n = pts.length;
  const radius = Array.isArray(r) ? r : pts.map(() => r);
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const rr = Math.min(radius[i], da * 0.45, db * 0.45);
    const p1 = [p[0] + (a[0] - p[0]) / da * rr, p[1] + (a[1] - p[1]) / da * rr];
    const p2 = [p[0] + (b[0] - p[0]) / db * rr, p[1] + (b[1] - p[1]) / db * rr];
    if (i === 0) shape.moveTo(p1[0], p1[1]); else shape.lineTo(p1[0], p1[1]);
    shape.quadraticCurveTo(p[0], p[1], p2[0], p2[1]);
  }
  shape.closePath();
  return shape;
}
export function holePath(pts, r = 0.0015) { return roundedShape(pts, r, new THREE.Path()); }
export function rectPts(z0, y0, z1, y1) { return [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]; }

/** Extrude a side profile (z,y) across X, centred, total width w, bevelled. */
export function side(shape, w, bevel = 0.0015, curveSegments = 6, bevelSegments = 2) {
  const bt = Math.min(bevel, w * 0.3);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0001, w - 2 * bt), bevelEnabled: bevel > 0, bevelThickness: bt, bevelSize: bt, bevelOffset: -bt,
    bevelSegments, curveSegments,
  });
  g.translate(0, 0, -(w - 2 * bt) / 2);
  g.rotateY(-Math.PI / 2); // shape x -> gun z, extrusion -> gun x
  // after rotateY(-90): x' = -z, z' = x  => shape x maps to z' ✓, extrusion z maps to -x (symmetric, centred)
  return g;
}
/** Extrude an XY cross-section along −Z from z0 to z1 (z0 > z1). */
export function along(shape, z0, z1, bevel = 0.001, curveSegments = 6) {
  const L = z0 - z1, bt = Math.min(bevel, L * 0.3);
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.0001, L - 2 * bt), bevelEnabled: bevel > 0, bevelThickness: bt, bevelSize: bt, bevelOffset: -bt, bevelSegments: 2, curveSegments });
  g.translate(0, 0, z1 + bt);
  return g;
}
export function rrect(w, h, r, cx = 0, cy = 0) {
  return roundedShape([[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]], r);
}
export function cyl(r0, r1, z0, z1, seg = 16, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, Math.abs(z0 - z1), seg, 1, open);
  g.rotateX(-Math.PI / 2); // +Y -> −Z
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}
export function rbox(w, h, d, r, x = 0, y = 0, z = 0, seg = 2) {
  const g = new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
  g.translate(x, y, z); return g;
}
export function box(w, h, d, x = 0, y = 0, z = 0) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }

/** Collects geometries per material key, merges to one mesh each. */
export class Builder {
  constructor() { this.parts = new Map(); }
  add(key, geo, matrix) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (matrix) g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(g);
    return this;
  }
  merged(key) { const l = this.parts.get(key); return l ? mergeGeometries(l, false) : null; }
  build(mats, { castShadow = false } = {}) {
    const group = new THREE.Group();
    for (const [key, list] of this.parts) {
      const geo = mergeGeometries(list, false);
      geo.computeBoundingSphere();
      edgeWear(geo, key === 'tan' || key === 'stippleTan' ? 1.35 : 1.9);
      const m = new THREE.Mesh(geo, mats[key]); m.name = key; m.castShadow = castShadow; m.receiveShadow = true;
      group.add(m);
    }
    return group;
  }
  /** flatten into a single vertex-coloured geometry */
  flatten(colors) {
    const out = [];
    for (const [key, list] of this.parts) {
      const c = new THREE.Color(colors[key] ?? 0x333333);
      for (const g of list) {
        const n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        out.push(g);
      }
    }
    return mergeGeometries(out, false);
  }
}

/** vertex-colour edge wear: bevel/fillet normals (between principal axes) brighten -> reads as worn edges */
function edgeWear(geo, k) {
  const n = geo.attributes.normal, p = geo.attributes.position, c = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const m = Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i)));
    const e = Math.min(1, Math.max(0, (0.97 - m) / 0.2));
    const h = Math.sin(p.getX(i) * 913 + p.getY(i) * 517 + p.getZ(i) * 731) * 0.5 + 0.5; // break up wear
    const v = 1 + (k - 1) * e * (0.55 + 0.45 * h);
    c[i * 3] = v; c[i * 3 + 1] = v * 0.99; c[i * 3 + 2] = v * 0.97;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

// ------------------------------------------------------------------ materials (weapon-owned, shared)
let MATS = null;
export function weaponMaterials() {
  if (MATS) return MATS;
  const metal = grainTextures('metal'), poly = grainTextures('polymer'), stip = grainTextures('stipple');
  const rep = (t, r) => { const c = t.clone(); c.repeat.set(r, r); c.needsUpdate = true; return c; };
  const std = (o) => new THREE.MeshStandardMaterial(o);
  MATS = {
    receiver: std({ color: 0x505050, map: rep(finishAlbedo('anodized'), 9), metalness: 0.25, roughness: 0.8, envMapIntensity: 0.8, vertexColors: true, roughnessMap: rep(metal.rough, 14), normalMap: rep(metal.normal, 14), normalScale: new THREE.Vector2(0.25, 0.25) }),
    cerakote: std({ color: 0x5a5a56, map: rep(finishAlbedo('cerakote'), 8), metalness: 0.15, roughness: 1, vertexColors: true, roughnessMap: rep(poly.rough, 10), normalMap: rep(metal.normal, 10), normalScale: new THREE.Vector2(0.3, 0.3) }),
    steel: std({ color: 0x474747, envMapIntensity: 0.8, map: rep(finishAlbedo('anodized'), 14), metalness: 0.75, roughness: 0.7, vertexColors: true, roughnessMap: rep(metal.rough, 20), normalMap: rep(metal.normal, 20), normalScale: new THREE.Vector2(0.2, 0.2) }),
    bright: std({ color: 0x8c8a86, metalness: 1, roughness: 0.32 }),
    polymer: std({ color: 0x343537, map: rep(finishAlbedo('poly'), 10), metalness: 0.0, roughness: 0.8, vertexColors: true, roughnessMap: rep(poly.rough, 12), normalMap: rep(poly.normal, 12), normalScale: new THREE.Vector2(0.3, 0.3) }),
    tan: std({ color: 0xa48b66, map: rep(finishAlbedo('cerakote'), 8), metalness: 0.0, roughness: 0.85, vertexColors: true, roughnessMap: rep(poly.rough, 10), normalMap: rep(poly.normal, 10), normalScale: new THREE.Vector2(0.3, 0.3) }),
    stipple: std({ color: 0x343537, metalness: 0, roughness: 1, roughnessMap: rep(stip.rough, 18), normalMap: rep(stip.normal, 18), normalScale: new THREE.Vector2(0.9, 0.9) }),
    stippleTan: std({ color: 0x9c8461, metalness: 0, roughness: 1, roughnessMap: rep(stip.rough, 18), normalMap: rep(stip.normal, 18), normalScale: new THREE.Vector2(0.9, 0.9) }),
    dark: std({ color: 0x070707, metalness: 0.2, roughness: 0.8 }),
    rubber: std({ color: 0x141414, metalness: 0, roughness: 0.95, normalMap: rep(stip.normal, 10), normalScale: new THREE.Vector2(0.5, 0.5) }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xb8f0e4, metalness: 0.0, roughness: 0.02, transparent: true, opacity: 0.045, depthWrite: false, envMapIntensity: 2.5, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.05 }),
    wood: std({ color: 0x5a3a22, map: rep(finishAlbedo('cerakote'), 6), metalness: 0, roughness: 0.6, vertexColors: true, roughnessMap: rep(poly.rough, 8), normalMap: rep(stip.normal, 6), normalScale: new THREE.Vector2(0.25, 0.25) }),
    brass: std({ color: 0xb48a46, metalness: 0.85, roughness: 0.35 }),
    shellRed: std({ color: 0x8a1c16, metalness: 0.0, roughness: 0.55 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 2.4, 0.6), toneMapped: true }),
    glowOrange: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.0, 0.2), toneMapped: true }),
  };
  MATS.glass.renderOrder = 3;
  return MATS;
}
export function setWeaponEnv(env) {
  const m = weaponMaterials();
  for (const k in m) if (m[k].isMeshStandardMaterial) { m[k].envMap = env; m[k].needsUpdate = true; }
}

// ------------------------------------------------------------------ rail (picatinny)
export function rail(b, key, z0, z1, y, w = 0.021) {
  b.add(key, rbox(w, 0.0055, z0 - z1, 0.0012, 0, y + 0.00275, (z0 + z1) / 2, 1));
  for (let z = z0 - 0.005; z > z1 + 0.003; z -= 0.01) b.add(key, box(w + 0.0016, 0.0032, 0.0052, 0, y + 0.0055 + 0.0016, z - 0.0026));
}

// ------------------------------------------------------------------ AR: "Kestrel AR-9"
function buildAR(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  // upper receiver
  b.add('receiver', side(roundedShape([[0.108, -0.018], [0.108, 0.026], [0.1, 0.031], [-0.165, 0.031], [-0.17, 0.025], [-0.17, -0.018]], 0.002), 0.034, 0.0022, cs));
  // receiver side flats / forward assist bump (right)
  b.add('receiver', rbox(0.012, 0.016, 0.03, 0.004, 0.019, 0.012, 0.06, 2));
  // brass deflector
  b.add('receiver', side(roundedShape([[0.05, 0.0], [0.05, 0.022], [0.035, 0.026], [0.03, 0.006]], 0.003), 0.008, 0.0015), new THREE.Matrix4().makeTranslation(0.017, 0, 0));
  // lower receiver with flared magwell
  b.add('receiver', side(roundedShape([[0.09, -0.017], [0.09, -0.04], [0.078, -0.05], [-0.052, -0.05], [-0.056, -0.083], [-0.134, -0.083], [-0.137, -0.05], [-0.145, -0.034], [-0.145, -0.017]], [0.002, 0.004, 0.006, 0.003, 0.002, 0.002, 0.006, 0.006, 0.002]), 0.032, 0.002, cs));
  b.add('receiver', side(roundedShape([[-0.05, -0.078], [-0.138, -0.078], [-0.14, -0.088], [-0.048, -0.088]], 0.002), 0.037, 0.0015, cs)); // magwell lip
  // mag release button & bolt catch (left)
  b.add('steel', rbox(0.004, 0.009, 0.009, 0.0015, 0.0175, -0.035, -0.045, 1));
  b.add('steel', rbox(0.004, 0.012, 0.016, 0.0015, -0.0175, -0.03, -0.035, 1));
  // fire selector (left)
  b.add('steel', cyl(0.006, 0.006, 0.0015, -0.0015, 10), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-0.0175, -0.033, 0.045));
  b.add('steel', rbox(0.003, 0.004, 0.018, 0.0012, -0.019, -0.033, 0.042, 1));
  // trigger guard + trigger
  const tg = roundedShape([[0.056, -0.05], [0.05, -0.074], [0.034, -0.081], [-0.046, -0.081], [-0.05, -0.05]], 0.004);
  tg.holes.push(holePath([[0.047, -0.052], [0.043, -0.07], [0.031, -0.075], [-0.042, -0.075], [-0.044, -0.052]], 0.004));
  b.add('polymer', side(tg, 0.012, 0.0015, cs));
  b.add('bright', side(roundedShape([[0.002, -0.05], [0.007, -0.059], [0.005, -0.069], [-0.001, -0.073], [0.0, -0.064], [-0.002, -0.052]], 0.0015), 0.006, 0.0008, cs));
  // pistol grip (raked, finger groove, stippled)
  b.add('stippleTan', side(roundedShape([[0.046, -0.05], [0.052, -0.074], [0.058, -0.086], [0.056, -0.097], [0.064, -0.11], [0.062, -0.12], [0.071, -0.136], [0.078, -0.153],
    [0.084, -0.161], [0.123, -0.162], [0.127, -0.153], [0.114, -0.12], [0.099, -0.076], [0.089, -0.056], [0.086, -0.048]], [0.002, 0.004, 0.006, 0.006, 0.006, 0.006, 0.008, 0.006, 0.006, 0.006, 0.006, 0.02, 0.02, 0.006, 0.002]), 0.03, 0.006, cs, 3));
  if (lod !== 'world') { // skeletonised grip window + palm swell panel
    b.add('dark', side(roundedShape([[0.08, -0.07], [0.096, -0.072], [0.106, -0.118], [0.095, -0.13], [0.084, -0.12]], 0.006), 0.031, 0.001, cs));
    b.add('tan', side(roundedShape([[0.068, -0.135], [0.1, -0.14], [0.108, -0.152], [0.074, -0.152]], 0.004), 0.033, 0.002, cs));
  }
  // charging handle (rear, T)
  b.add('receiver', rbox(0.04, 0.008, 0.012, 0.002, 0, 0.022, 0.112, 1));
  // ejection port recess (right) — dark, bolt carrier sits on top of it (animated)
  b.add('dark', rbox(0.002, 0.018, 0.058, 0.0008, 0.0172, 0.007, 0.012, 1));
  // top rail across receiver + handguard
  rail(b, 'receiver', 0.1, -0.415, 0.031);
  // handguard: side profile with M-LOK slots through
  const hg = roundedShape([[-0.165, -0.033], [-0.165, 0.031], [-0.418, 0.031], [-0.418, -0.033]], [0.004, 0.002, 0.002, 0.006]);
  if (lod !== 'world') {
    for (let z = -0.188; z > -0.4; z -= 0.044) hg.holes.push(holePath(rectPts(z, -0.0075, z - 0.032, 0.0005), 0.0035));
    for (let z = -0.21; z > -0.4; z -= 0.088) hg.holes.push(holePath(rectPts(z, -0.026, z - 0.032, -0.019), 0.003));
  }
  b.add('cerakote', side(hg, 0.047, 0.004, cs, 3));
  // side picatinny sections (3 & 9 o'clock) + QD sling swivel
  if (lod !== 'world') for (const sx of [-1, 1]) {
    const g = new Builder(); rail(g, 'receiver', -0.33, -0.405, 0, 0.016);
    for (const geo of g.parts.get('receiver')) b.add('receiver', geo, new THREE.Matrix4().makeRotationZ(-sx * Math.PI / 2).setPosition(sx * 0.0235, -0.002, 0));
  }
  b.add('steel', rbox(0.008, 0.012, 0.014, 0.003, -0.026, -0.018, -0.25, 1));
  // handguard end cap & barrel nut ring
  b.add('steel', cyl(0.019, 0.019, -0.163, -0.172, 20));
  // barrel (visible through slots), gas block
  b.add('steel', cyl(0.0095, 0.0095, -0.17, -0.505, 16));
  b.add('steel', cyl(0.0115, 0.0115, -0.36, -0.385, 16));
  // muzzle brake: square body with through ports, crowned tip
  const mb = roundedShape(rectPts(-0.503, -0.0125, -0.568, 0.0125), 0.004);
  if (lod !== 'world') for (const z of [-0.516, -0.532, -0.548]) mb.holes.push(holePath(rectPts(z, -0.007, z - 0.009, 0.007), 0.002));
  b.add('steel', side(mb, 0.025, 0.003, cs));
  b.add('steel', cyl(0.0075, 0.0075, -0.51, -0.566, 14));
  b.add('dark', cyl(0.0042, 0.0042, -0.566, -0.5695, 10));
  // handstop (angled) under the handguard
  b.add('polymer', side(roundedShape([[-0.31, -0.033], [-0.345, -0.033], [-0.35, -0.052], [-0.335, -0.055]], 0.003), 0.024, 0.003, cs));
  // stock: buffer tube + skeletonised stock + rubber pad + cheek riser
  b.add('receiver', cyl(0.0145, 0.0145, 0.108, 0.28, 16));
  b.add('receiver', rbox(0.024, 0.01, 0.17, 0.003, 0, -0.016, 0.19, 1)); // tube rail
  const st = roundedShape([[0.165, 0.022], [0.335, 0.03], [0.34, -0.112], [0.318, -0.118], [0.255, -0.06], [0.2, -0.034], [0.165, -0.028]], [0.006, 0.008, 0.008, 0.01, 0.03, 0.02, 0.006]);
  if (lod !== 'world') st.holes.push(holePath([[0.245, 0.006], [0.312, 0.01], [0.314, -0.066], [0.3, -0.07], [0.252, -0.034]], [0.006, 0.006, 0.006, 0.01, 0.01]));
  b.add('tan', side(st, 0.034, 0.005, cs, 3));
  b.add('rubber', side(roundedShape([[0.338, 0.032], [0.354, 0.034], [0.356, -0.117], [0.34, -0.115]], 0.004), 0.038, 0.004, cs));
  b.add('tan', side(roundedShape([[0.17, 0.022], [0.3, 0.03], [0.3, 0.047], [0.2, 0.042], [0.17, 0.034]], 0.006), 0.03, 0.005, cs)); // cheek riser
  // sling QD cup
  b.add('steel', cyl(0.007, 0.007, 0.002, -0.002, 10), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-0.0185, -0.01, -0.15));
  // ---- holo sight
  b.add('receiver', rbox(0.03, 0.011, 0.09, 0.002, 0, 0.0415, -0.06, 1));        // mount base
  b.add('steel', cyl(0.0042, 0.0042, 0.003, -0.003, 12), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0.017, 0.040, -0.035)); // throw lever knob
  b.add('steel', rbox(0.004, 0.006, 0.025, 0.0015, 0.017, 0.040, -0.047, 1));
  b.add('receiver', rbox(0.042, 0.014, 0.088, 0.003, 0, 0.0525, -0.062, 2));      // battery/body
  const hood = rrect(0.0465, 0.0425, 0.011, 0, 0.0775);
  hood.holes.push(holePath([[-0.0207, 0.059], [0.0207, 0.059], [0.0207, 0.096], [-0.0207, 0.096]], 0.0085));
  b.add('cerakote', along(hood, -0.032, -0.1, 0.0009, cs + 4));
  b.add('polymer', rbox(0.028, 0.006, 0.012, 0.002, 0, 0.0498, -0.02, 1)); // rear buttons
  b.add('steel', cyl(0.0055, 0.0055, -0.098, -0.104, 10), new THREE.Matrix4().makeTranslation(0.028, 0.055, 0)); // side adj
  // muzzle
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.57);
  return {
    muzzle, sight: new THREE.Vector3(0, 0.0765, -0.066),
    magWell: new THREE.Vector3(0, -0.06, -0.094),
    port: new THREE.Vector3(0.02, 0.008, 0.012),
    gripR: { pos: [0.0, -0.104, 0.09], rot: [-0.36, 0, 0] },
    gripL: { pos: [0.0, -0.001, -0.29], basis: [[-1, 0, 0], [0, 0, -1], [0, -1, 0]] },
    handR: { rx: 0.015, rz: 0.024, fingers: [0.028, 0.008, -0.013], index: 'trigger',
      trigger: [[0.025, 0.05, -0.006], [0.021, 0.062, -0.034], [0.008, 0.071, -0.055], [0.001, 0.069, -0.066]],
      thumb: [[-0.0075, 0.05, 0.036], [-0.025, 0.056, 0.007], [-0.026, 0.056, -0.012], [-0.024, 0.053, -0.028]], wrist: [0.024, 0.0, 0.1] },
    handL: { rx: 0.0235, rz: 0.032, fingers: [0.01, -0.01, -0.03], index: 'wrap', indexY: 0.03,
      thumb: [[-0.012, 0.03, 0.044], [-0.033, 0.042, 0.01], [-0.034, 0.062, 0.0], [-0.032, 0.078, -0.004]], wrist: [0.024, -0.02, 0.107] },
    pouch: [-0.05, -0.32, 0.1],
    boltHand: [-0.024, -0.03, -0.035],
  };
}
function buildARMag(b) {
  // curved 30-rnd polymer mag; pivot at magwell top centre. Profile in (z,y) relative to pivot.
  const pts = [];
  const N = 10;
  for (let i = 0; i <= N; i++) { const t = i / N; pts.push([-0.03 - 0.05 * t * t - 0.012 * t, 0.012 - 0.19 * t]); }
  for (let i = N; i >= 0; i--) { const t = i / N; pts.push([0.032 - 0.048 * t * t - 0.012 * t, 0.012 - 0.2 * t]); }
  b.add('tan', side(roundedShape(pts, 0.003), 0.024, 0.0025, 4));
  // ribs
  for (let i = 0; i < 5; i++) {
    const t = 0.2 + i * 0.13, z = 0.001 - 0.049 * t * t - 0.012 * t, y = 0.012 - 0.195 * t;
    const slope = Math.atan2(0.098 * t + 0.012, 0.195); // forward lean of the curve at t
    const m = new THREE.Matrix4().compose(new THREE.Vector3(0, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), slope), new THREE.Vector3(1, 1, 1));
    b.add('tan', rbox(0.0262, 0.004, 0.052, 0.0016, 0, 0, 0, 1), m);
  }
  // base plate
  b.add('polymer', side(roundedShape([[-0.098, -0.18], [-0.028, -0.195], [-0.025, -0.21], [-0.1, -0.197]], 0.004), 0.03, 0.003));
  // visible top round
  b.add('bright', cyl(0.0048, 0.0048, 0.025, -0.02, 10), new THREE.Matrix4().makeTranslation(0, 0.016, 0));
}

// ------------------------------------------------------------------ Pistol: "Warden P-12"
function buildPistol(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  // frame with integrated trigger guard + dust cover rail
  const fr = roundedShape([[0.045, -0.003], [-0.147, -0.003], [-0.15, -0.019], [-0.058, -0.021], [-0.057, -0.032], [-0.05, -0.052], [-0.04, -0.056], [0.006, -0.056], [0.014, -0.046], [0.03, -0.03], [0.05, -0.018], [0.058, -0.008]],
    [0.002, 0.003, 0.003, 0.003, 0.006, 0.008, 0.006, 0.006, 0.004, 0.006, 0.006, 0.003]);
  fr.holes.push(holePath([[-0.046, -0.024], [-0.044, -0.047], [-0.004, -0.048], [0.006, -0.034], [0.004, -0.023]], 0.004));
  b.add('polymer', side(fr, 0.024, 0.002, cs));
  for (let z = -0.1; z > -0.145; z -= 0.012) b.add('polymer', box(0.026, 0.004, 0.006, 0, -0.019, z));
  // grip (stippled), with beavertail
  b.add('stipple', side(roundedShape([[0.012, -0.04], [0.02, -0.07], [0.03, -0.1], [0.036, -0.122], [0.04, -0.127], [0.078, -0.12], [0.08, -0.112],
    [0.068, -0.06], [0.062, -0.025], [0.075, -0.012], [0.07, -0.004], [0.05, -0.006]], [0.004, 0.01, 0.01, 0.004, 0.004, 0.006, 0.006, 0.02, 0.01, 0.006, 0.004, 0.004]), 0.03, 0.006, cs, 3));
  // trigger
  b.add('polymer', side(roundedShape([[-0.018, -0.022], [-0.016, -0.032], [-0.02, -0.042], [-0.026, -0.045], [-0.024, -0.034], [-0.025, -0.022]], 0.0015), 0.0065, 0.001, cs));
  // takedown / slide stop (left)
  b.add('steel', rbox(0.003, 0.006, 0.03, 0.0012, -0.0128, -0.008, -0.03, 1));
  b.add('steel', rbox(0.003, 0.005, 0.007, 0.0012, -0.0128, -0.012, -0.065, 1));
  b.add('polymer', rbox(0.004, 0.008, 0.008, 0.0015, -0.0122, -0.028, 0.0, 1)); // mag release
  // barrel tip
  b.add('steel', cyl(0.0068, 0.0068, -0.13, -0.157, 14));
  b.add('dark', cyl(0.0045, 0.0045, -0.157, -0.1585, 10));
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.0, -0.16);
  return {
    muzzle, sight: new THREE.Vector3(0, 0.0282, -0.142),
    magWell: new THREE.Vector3(0, -0.02, 0.035),
    port: new THREE.Vector3(0.016, 0.018, -0.02),
    gripR: { pos: [0.0, -0.07, 0.046], rot: [-0.26, 0, 0] },
    gripL: { pos: [0.0, -0.074, 0.046], rot: [-0.26, -Math.PI / 2, 0] },
    handR: { rx: 0.015, rz: 0.0225, fingers: [0.018, -0.002, -0.022], index: 'trigger',
      trigger: [[0.025, 0.036, -0.006], [0.021, 0.046, -0.03], [0.007, 0.052, -0.05], [0.001, 0.05, -0.058]],
      thumb: [[-0.0075, 0.04, 0.0345], [-0.025, 0.046, 0.007], [-0.026, 0.047, -0.011], [-0.024, 0.045, -0.032]], wrist: [0.024, -0.01, 0.097] },
    handL: { rx: 0.03, rz: 0.036, fingers: [-0.008, -0.028, -0.046], index: 'wrap', indexY: 0.012,
      thumb: [[-0.015, 0.02, 0.048], [-0.04, 0.032, 0.007], [-0.034, 0.045, -0.01]], wrist: [0.024, -0.03, 0.106] },
    pouch: [-0.06, -0.3, 0.12],
    boltHand: [-0.02, 0.03, -0.04],
    boltShift: [0, 0.035, -0.02], // pistol: thumb up to the slide stop
  };
}
function buildPistolSlide(b) {
  const sl = roundedShape([[0.047, -0.002], [0.047, 0.019], [0.042, 0.024], [-0.148, 0.024], [-0.156, 0.016], [-0.156, -0.002]], [0.002, 0.004, 0.003, 0.003, 0.004, 0.002]);
  b.add('receiver', side(sl, 0.0255, 0.0025, 6));
  // rear + front cocking serrations (raised ribs)
  for (let i = 0; i < 7; i++) for (const sx of [-1, 1]) b.add('receiver', box(0.0012, 0.017, 0.0022, sx * 0.0128, 0.009, 0.04 - i * 0.0042));
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) b.add('receiver', box(0.0012, 0.013, 0.0022, sx * 0.0128, 0.008, -0.118 - i * 0.0042));
  // ejection port with chamber hood visible
  b.add('dark', box(0.006, 0.006, 0.034, 0.008, 0.022, -0.02));
  b.add('bright', rbox(0.011, 0.005, 0.03, 0.0015, 0.0005, 0.0225, -0.02, 1));
  // lightening cut on top
  b.add('dark', box(0.008, 0.0012, 0.04, 0, 0.0242, -0.09));
  // sights: rear notch (two ears), front post, tritium
  b.add('steel', rbox(0.007, 0.0062, 0.008, 0.001, -0.0062, 0.0275, 0.034, 1));
  b.add('steel', rbox(0.007, 0.0062, 0.008, 0.001, 0.0062, 0.0275, 0.034, 1));
  b.add('steel', rbox(0.02, 0.0025, 0.009, 0.0008, 0, 0.0252, 0.034, 1));
  b.add('steel', rbox(0.0034, 0.0046, 0.006, 0.0008, 0, 0.0262, -0.142, 1));
  b.add('glow', cyl(0.0011, 0.0011, -0.1449, -0.1452, 8), new THREE.Matrix4().makeTranslation(0, 0.0265, 0));
  b.add('glow', cyl(0.0009, 0.0009, 0.0299, 0.0296, 8), new THREE.Matrix4().makeTranslation(-0.0062, 0.0265, 0));
  b.add('glow', cyl(0.0009, 0.0009, 0.0299, 0.0296, 8), new THREE.Matrix4().makeTranslation(0.0062, 0.0265, 0));
}
function buildPistolMag(b) {
  // straight mag, raked with the grip; mostly hidden in the grip, extended base plate visible
  const m = new THREE.Matrix4().makeRotationX(-0.26);
  b.add('steel', side(roundedShape(rectPts(0.012, 0.0, -0.016, -0.105), 0.003), 0.019, 0.0015), m);
  b.add('polymer', side(roundedShape([[0.018, -0.103], [-0.02, -0.103], [-0.022, -0.115], [0.02, -0.115]], 0.003), 0.03, 0.003), m);
  b.add('bright', cyl(0.0045, 0.0045, 0.008, -0.014, 10), new THREE.Matrix4().makeTranslation(0, 0.002, 0));
}

// ------------------------------------------------------------------ muzzle flash (view)
let FLASH_MATS = null;
function flashMats() {
  if (FLASH_MATS) return FLASH_MATS;
  const { star, petal } = flashTextures();
  const mk = (map, c) => new THREE.MeshBasicMaterial({ map, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  FLASH_MATS = { star: mk(star, new THREE.Color(3.2, 2.2, 1.4)), petal: mk(petal, new THREE.Color(3.0, 1.8, 1.0)) };
  return FLASH_MATS;
}
function buildFlash(scale = 1) {
  const g = new THREE.Group(); g.name = 'muzzleflash';
  const m = flashMats();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.11 * scale, 0.11 * scale), m.star); front.renderOrder = 20;
  g.add(front);
  for (let i = 0; i < 3; i++) { // 3-prong star: petals fanning out of the muzzle
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.045 * scale, 0.075 * scale), m.petal);
    p.geometry.rotateX(-Math.PI / 2); p.geometry.translate(0, 0, -0.034 * scale);
    const pv = new THREE.Group(); pv.rotation.z = (i / 3) * Math.PI * 2; pv.add(p); p.rotation.x = 0.32; p.rotation.z = Math.PI / 2;
    p.renderOrder = 20; g.add(pv);
  }
  for (const sx of [-1, 1]) { // brake side-port jets
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.025 * scale, 0.05 * scale), m.petal);
    p.geometry.rotateZ(-sx * Math.PI / 2); p.geometry.translate(sx * 0.025 * scale, 0, 0.03);
    p.rotation.x = -Math.PI / 2; p.renderOrder = 20; g.add(p);
    const q = p.clone(); q.rotation.x = 0; g.add(q);
  }
  g.visible = false;
  g.userData.front = front;
  return g;
}

// ------------------------------------------------------------------ public factory
const WORLD_COLORS = { wood: 0x4a2f1c, brass: 0xa07a3a, shellRed: 0x7a1a14, cerakote: 0x3a3a38, receiver: 0x2a2b2d, steel: 0x1d1e20, bright: 0x777570, polymer: 0x1c1d1e, tan: 0x4a4034, stipple: 0x1e1f20, stippleTan: 0x3e3529, dark: 0x080808, rubber: 0x141414, glow: 0x55ff77, glowOrange: 0xff8800 };
const worldCache = new Map();
let worldMat = null;

function arBolt(b) {
  b.add('bright', rbox(0.003, 0.014, 0.04, 0.0012, 0.0182, 0.008, 0.016, 1));
  b.add('dark', box(0.0035, 0.004, 0.012, 0.0186, 0.008, 0.02));
}
const LEGACY = {
  ar: { body: buildAR, mag: buildARMag, moving: arBolt, flash: 1.0 },
  pistol: { body: buildPistol, mag: buildPistolMag, moving: buildPistolSlide, flash: 0.75 },
};
const specOf = (id) => GUNS[id] ?? LEGACY[id] ?? LEGACY.ar;
function opticOf(id, info) {
  if (info.optic) return info.optic;
  if (id === 'pistol') return { type: 'iron', sight: info.sight };
  return { type: 'holo', sight: info.sight, reticle: 0.0115, glass: [[0, 0.0765, -0.097, 0.042, 0.038], [0, 0.0765, -0.035, 0.042, 0.038]] };
}

export function createWeaponModel(game, id = 'ar', { lod = 'world' } = {}) {
  const spec = specOf(id);
  if (lod === 'world') {
    const real = buildRealWorld(id);
    if (real) return real;
    let entry = worldCache.get(id);
    if (!entry) {
      const b = new Builder();
      const info = spec.body(b, 'world');
      if (!spec.magHidden) { const mb = new Builder(); spec.mag(mb); for (const [k, l] of mb.parts) for (const g of l) b.add(k, g, new THREE.Matrix4().makeTranslation(info.magWell.x, info.magWell.y, info.magWell.z)); }
      { const mb = new Builder(); spec.moving(mb); const mp = spec.movingPos ?? [0, 0, 0]; for (const [k, l] of mb.parts) for (const g of l) b.add(k, g, new THREE.Matrix4().makeTranslation(...mp)); }
      if (spec.cylinder) b.add('receiver', cyl(0.021, 0.021, -0.005, -0.069, 12), new THREE.Matrix4().makeTranslation(0, -0.014, 0));
      const geo = b.flatten(WORLD_COLORS);
      geo.computeBoundingSphere();
      entry = { geo, muzzleZ: info.muzzle.position.z };
      worldCache.set(id, entry);
    }
    worldMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.55 });
    const g = new THREE.Group(); g.name = `weapon-world-${id}`;
    const mesh = new THREE.Mesh(entry.geo, worldMat); mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, entry.muzzleZ); g.add(muzzle);
    g.userData.muzzle = muzzle;
    return g;
  }

  // ----- view model
  const mats = weaponMaterials();
  const root = new THREE.Group(); root.name = `weapon-view-${id}`;
  const real = buildRealView(id);
  let info, mag, moving, cylPivot;
  if (real) {
    info = real.info; root.add(real.root);
    mag = real.mag;
    if (!real.hasMag) { const mb = new Builder(); spec.mag(mb); mag.add(mb.build(mats)); }
    moving = real.bolt; cylPivot = real.cyl;
    root.userData.real = true; root.userData.adsFade = real.adsFade;
  } else {
    const b = new Builder();
    info = spec.body(b, 'view');
    root.add(b.build(mats));
    mag = new THREE.Group();
    const mb = new Builder(); spec.mag(mb);
    mag.add(mb.build(mats));
    mag.position.copy(info.magWell);
    const mvb = new Builder(); spec.moving(mvb);
    moving = new THREE.Group(); moving.add(mvb.build(mats)); moving.position.set(...(spec.movingPos ?? [0, 0, 0]));
    cylPivot = spec.cylinder ? spec.cylinder(mats, Builder) : null;
  }
  const optic = opticOf(id, info);
  // magazine / shell / speedloader (animated)
  mag.name = 'mag';
  mag.visible = !spec.magHidden;
  root.add(mag);
  // moving part: bolt carrier / slide / pump / bolt handle / hammer
  moving.userData.base = moving.position.clone();
  root.add(moving);
  if (cylPivot) root.add(cylPivot);
  // optics
  if (optic.type === 'holo' || optic.type === 'dot') {
    const ret = new THREE.Mesh(new THREE.PlaneGeometry(optic.reticle, optic.reticle), new THREE.MeshBasicMaterial({
      map: reticleTexture(), color: new THREE.Color(2.2, 0.55, 0.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    ret.position.copy(optic.sight); ret.renderOrder = 21; ret.name = 'reticle';
    root.add(ret); root.userData.reticle = ret;
  }
  for (const [x, y, z, w, h, shape] of optic.glass ?? []) {
    const geo = shape === 'circle' ? new THREE.CircleGeometry(w / 2, 24) : new THREE.PlaneGeometry(w, h);
    const gm = new THREE.Mesh(geo, mats.glass); gm.position.set(x, y, z); gm.renderOrder = 19; root.add(gm);
  }
  const muzzle = info.muzzle; root.add(muzzle);
  const flash = buildFlash(spec.flash ?? 1); flash.position.copy(muzzle.position); root.add(flash);
  const port = new THREE.Object3D(); port.position.copy(info.port); root.add(port);
  const mkAnchor = (a) => {
    const o = new THREE.Object3D(); o.position.set(...a.pos);
    if (a.basis) o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(...a.basis.map((v) => new THREE.Vector3(...v))));
    else o.rotation.set(...a.rot);
    if (a.parent === 'pump') { o.position.sub(moving.position); moving.add(o); } else root.add(o);
    return o;
  };
  root.userData = {
    ...root.userData, id, muzzle, mag, bolt: moving, slide: id === 'pistol' ? moving : null, cyl: cylPivot, flash, port, optic,
    sight: optic.sight.clone(), magWell: info.magWell.clone(), eye: info.eye,
    gripR: mkAnchor(info.gripR), gripL: mkAnchor(info.gripL), handR: info.handR, handL: info.handL, pouch: new THREE.Vector3(...info.pouch), boltHand: new THREE.Vector3(...info.boltHand), boltShift: new THREE.Vector3(...(info.boltShift ?? [0, 0.02, -0.08])),
  };
  root.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
  return root;
}
