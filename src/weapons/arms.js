import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { grainTextures, camoTextures, gloveTextures } from './textures.js';

// Procedural first-person arms: gloved hands posed around the gripped part, camo sleeves, two-bone IK.
// Hand frame ("grip frame"): gripped axis = +Y, palm on +X, fingers wrap via −Z (front) to −X, thumb via +Z.
// Left hands are mirrored (x -> −x) with winding fixed.

let MATS = null;
export function armMaterials() {
  if (MATS) return MATS;
  const stip = grainTextures('stipple'), poly = grainTextures('polymer');
  const camo = camoTextures();
  const rep = (t, x, y = x) => { const c = t.clone(); c.repeat.set(x, y); c.needsUpdate = true; return c; };
  MATS = {
    glove: new THREE.MeshStandardMaterial({ color: 0xffffff, map: rep(gloveTextures().map, 14), roughness: 0.8, metalness: 0, normalMap: rep(gloveTextures().normal, 14), normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: rep(poly.rough, 30) }),
    pad: new THREE.MeshStandardMaterial({ color: 0x3a3a38, roughness: 0.55, metalness: 0.05, normalMap: rep(stip.normal, 20), normalScale: new THREE.Vector2(0.4, 0.4) }),
    sleeve: new THREE.MeshPhysicalMaterial({ map: rep(camo.map, 3, 2), normalMap: rep(camo.normal, 14, 10), normalScale: new THREE.Vector2(1.4, 1.4), roughness: 1, metalness: 0, sheen: 0.35, sheenRoughness: 0.8, sheenColor: new THREE.Color(0.4, 0.37, 0.3) }),
  };
  return MATS;
}
export function setArmEnv(env) { const m = armMaterials(); for (const k in m) { m[k].envMap = env; m[k].envMapIntensity = 0.6; m[k].needsUpdate = true; } }

function prep(g) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}
function mirrorX(g) {
  g.scale(-1, 1, 1);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i += 3) for (const a of [p, n, uv]) {
    const s = a.itemSize;
    for (let k = 0; k < s; k++) { const t = a.array[(i + 1) * s + k]; a.array[(i + 1) * s + k] = a.array[(i + 2) * s + k]; a.array[(i + 2) * s + k] = t; }
  }
  return g;
}
function tube(points, r, rTip = r * 0.85, seg = 14) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  const g = new THREE.TubeGeometry(curve, seg, 1, 8, false);
  // taper radius along the length: rebuild positions around the curve centre
  const pos = g.attributes.position;
  const c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; const P = curve.getPointAt(t, c);
    const rr = THREE.MathUtils.lerp(r, rTip, t) * (1 + 0.08 * Math.sin(t * Math.PI * 3)); // knuckle bulges
    for (let j = 0; j <= 8; j++) {
      const idx = i * 9 + j;
      const x = pos.getX(idx), y = pos.getY(idx), z = pos.getZ(idx);
      pos.setXYZ(idx, P.x + (x - P.x) * rr, P.y + (y - P.y) * rr, P.z + (z - P.z) * rr);
    }
  }
  g.computeVertexNormals();
  const parts = [g];
  const tip = new THREE.SphereGeometry(rTip, 8, 6); tip.translate(...points[points.length - 1]); parts.push(tip);
  const base = new THREE.SphereGeometry(r * 1.05, 8, 6); base.translate(...points[0]); parts.push(base);
  return parts;
}
function rbox(w, h, d, r, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
  g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g;
}

/** finger as 3 tapered capsules (proximal/middle/distal) with knuckle joints, along a sampled path */
function phalanges(pts, r) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  const out = [], marks = [0, 0.44, 0.74, 1], radii = [r, r * 0.9, r * 0.8];
  for (let k = 0; k < 3; k++) {
    const a = curve.getPointAt(marks[k]), b = curve.getPointAt(marks[k + 1]);
    const len = a.distanceTo(b), rr = radii[k];
    const g = new THREE.CapsuleGeometry(rr, Math.max(0.001, len - rr * 0.4), 4, 10);
    g.scale(1, 1, 0.9);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    g.applyQuaternion(q); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    out.push(g);
    const j = new THREE.SphereGeometry(rr * 1.12, 10, 8); j.translate(a.x, a.y, a.z); out.push(j);
  }
  return out;
}

/**
 * Build a gripping hand in the "grip frame" (see top). The hand body is a smoothed convex hull around the gripped
 * section (the part inside the grip is never visible), fingers are tapered tubes wrapping the section, thumb and
 * trigger finger follow explicit paths. Left hands pass mirror:true.
 * opts: { rx, rz, fingers:[y..] (middle→pinky, or index→pinky when index:'wrap'), index:'trigger'|'wrap', indexY,
 *         trigger:[[x,y,z]...], thumb:[[x,y,z]...], wrist:[x,y,z], mirror }
 */
export function buildHand(opts) {
  const { rx, rz, mirror = false } = opts;
  const fingers = opts.index === 'wrap' ? [opts.indexY, ...opts.fingers] : opts.fingers;
  const E = (phi, extra, y) => [(rx + extra) * Math.cos(phi), y, (rz + extra) * Math.sin(phi)];
  const glove = [], pad = [];
  const fr = opts.index === 'wrap' ? [0.0082, 0.0084, 0.0079, 0.007] : [0.0084, 0.0079, 0.007];
  const knuckle = -0.22;
  fingers.forEach((y, i) => {
    const r = fr[i] ?? 0.008, pts = [];
    const a1 = -2.75 + i * 0.12;
    const N = 7;
    for (let k = 0; k <= N; k++) {
      const t = k / N, a = knuckle + (a1 - knuckle) * t;
      const out = r + 0.0012 + 0.006 * Math.pow(1 - t, 2);
      pts.push(E(a, out, y - 0.005 * t));
    }
    glove.push(...phalanges(pts, r));
  });
  if (opts.index === 'trigger') glove.push(...phalanges(opts.trigger, fr[0]));
  const ys = opts.index === 'trigger' ? [...fingers, opts.trigger[0][1]] : fingers;
  const yTop = Math.max(...ys) + 0.011, yBot = Math.min(...ys) - 0.013;
  const ymid = (yTop + yBot) / 2;
  const W = opts.wrist;
  // ---- hull points
  const P = [];
  for (const phi of [-0.25, 0.25, 0.8, 1.35, 1.9, 2.45]) {
    for (const [y, ex] of [[yBot - 0.004, 0.012], [yBot, 0.022], [ymid, 0.026], [yTop, 0.022], [yTop + 0.004, 0.012]]) P.push(E(phi, ex, y));
    P.push(E(phi, 0.0, yBot), E(phi, 0.0, yTop));
  }
  for (const y of fingers) P.push(E(knuckle, 0.019, y)); // knuckle bumps
  // thenar (thumb base) mass on the far-back side
  const tb = opts.thumb[0];
  for (const [dx, dy, dz] of [[0.012, 0, 0], [-0.012, 0, 0], [0, 0.012, 0], [0, -0.014, 0], [0, 0, 0.012], [0, 0, -0.008]]) P.push([tb[0] + dx, tb[1] + dy, tb[2] + dz]);
  // wrist ring, perpendicular to the palm->wrist axis
  const C = new THREE.Vector3(rx * 0.6, ymid, rz + 0.02), Wv = new THREE.Vector3(...W);
  const ax = Wv.clone().sub(C).normalize();
  const u = new THREE.Vector3(0, 1, 0).cross(ax).normalize(), v = ax.clone().cross(u).normalize();
  for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; const q = Wv.clone().addScaledVector(u, Math.cos(a) * 0.033).addScaledVector(v, Math.sin(a) * 0.027); P.push(q.toArray()); }
  const hull = new ConvexGeometry(P.map((p) => new THREE.Vector3(...p)));
  hull.deleteAttribute('normal'); hull.deleteAttribute('uv');
  const body = mergeVertices(hull, 1e-5); body.computeVertexNormals();
  const bodyNI = body.toNonIndexed();
  // planar-ish uvs (for grain)
  const bp = bodyNI.attributes.position, buv = new Float32Array(bp.count * 2);
  for (let i = 0; i < bp.count; i++) { buv[i * 2] = bp.getZ(i) + bp.getX(i); buv[i * 2 + 1] = bp.getY(i); }
  bodyNI.setAttribute('uv', new THREE.BufferAttribute(buv, 2));
  glove.push(bodyNI);
  // thumb
  glove.push(...tube(opts.thumb, 0.0112, 0.0094, 14));
  // armour: knuckle guard strip + back-of-hand plate following the outside of the hand
  const kp = [];
  for (const y of fingers) kp.push(E(knuckle + 0.05, 0.03, y));
  pad.push(...tube([E(knuckle + 0.08, 0.03, yTop - 0.004), ...kp, E(knuckle + 0.08, 0.03, yBot + 0.004)].map((p) => p), 0.0062, 0.0062, 16));
  pad.push(rbox(0.008, (yTop - yBot) * 0.62, 0.028, 0.0035, rx + 0.027, ymid, 0.028, 0, -0.55, 0));
  // cuff strap at the wrist
  let gG = mergeGeometries(glove.map(prep), false), pG = mergeGeometries(pad.map(prep), false);
  if (mirror) { mirrorX(gG); mirrorX(pG); }
  const mats = armMaterials();
  const grp = new THREE.Group();
  const gm = new THREE.Mesh(gG, mats.glove), pm = new THREE.Mesh(pG, mats.pad);
  for (const m of [gm, pm]) { m.frustumCulled = false; grp.add(m); }
  grp.userData.wrist = new THREE.Vector3(mirror ? -W[0] : W[0], W[1], W[2]);
  return grp;
}

/** sleeve/forearm geometry along +Y from 0 (wrist) to len (elbow) */
function sleeveGeo(len, r0, r1, seed = 1) {
  const pts = [];
  const N = 22;
  for (let i = 0; i <= N; i++) {
    const t = i / N, y = t * len;
    let r = THREE.MathUtils.lerp(r0, r1, Math.pow(t, 0.8));
    if (t < 0.18) r += 0.006 * Math.sin((t / 0.18) * Math.PI);     // rolled cuff band
    r += 0.0025 * Math.sin(t * 37 + seed) * (t > 0.2 ? 1 : 0);     // folds
    pts.push(new THREE.Vector2(r, y));
  }
  pts.unshift(new THREE.Vector2(0.001, 0));
  const g = new THREE.LatheGeometry(pts, 18);
  // asymmetric cloth folds
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.07 * Math.sin(a * 3 + y * 40 + seed) * Math.min(1, y / (len * 0.3)) + 0.04 * Math.sin(a * 5 - y * 25);
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}
function cuffGeo() {
  const pts = [[0.001, -0.004], [0.031, -0.004], [0.034, 0.0], [0.035, 0.03], [0.038, 0.034], [0.039, 0.055], [0.036, 0.06], [0.001, 0.06]].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 16);
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** One arm: hand slot (group, transform set externally), forearm (wrist->elbow), upper arm (elbow->shoulder). */
export class Arm {
  constructor(parent, side, { L1 = 0.31, L2 = 0.29 } = {}) {
    this.side = side; this.L1 = L1; this.L2 = L2;
    const mats = armMaterials();
    this.hand = new THREE.Group(); parent.add(this.hand);
    this.forearm = new THREE.Group(); parent.add(this.forearm);
    const sl = new THREE.Mesh(sleeveGeo(L2 + 0.03, 0.041, 0.05, side === 'R' ? 1 : 4), mats.sleeve); sl.position.y = 0.035;
    const cuff = new THREE.Mesh(cuffGeo(), mats.glove);
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.0395, 0.0395, 0.014, 16, 1, true), mats.pad); strap.position.y = 0.022;
    this.forearm.add(sl, cuff, strap);
    this.upper = new THREE.Group(); parent.add(this.upper);
    const up = new THREE.Mesh(sleeveGeo(L1 + 0.04, 0.05, 0.062, side === 'R' ? 7 : 9), mats.sleeve); up.position.y = -0.03;
    this.upper.add(up);
    for (const g of [this.forearm, this.upper]) g.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = true; } });
    this.shoulder = new THREE.Vector3(side === 'R' ? 0.2 : -0.2, -0.24, 0.16);
    this.pole = new THREE.Vector3(side === 'R' ? 0.7 : -0.7, -1, 0.35).normalize();
    this.wrist = new THREE.Vector3();
    this.elbow = new THREE.Vector3();
  }
  /** wrist: target in parent space */
  solve(wrist) {
    const S = _a.copy(this.shoulder), T = wrist;
    const L1 = this.L1, L2 = this.L2;
    _n.subVectors(T, S); let d = _n.length();
    if (d > L1 + L2 - 1e-3) { // out of reach: slide the (off-screen) shoulder toward the hand
      _n.divideScalar(d); S.copy(T).addScaledVector(_n, -(L1 + L2 - 1e-3)); d = L1 + L2 - 1e-3;
    } else _n.divideScalar(d);
    d = Math.max(d, Math.abs(L1 - L2) + 1e-3);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    _p.copy(this.pole).addScaledVector(_n, -this.pole.dot(_n)).normalize();
    _e.copy(S).addScaledVector(_n, a).addScaledVector(_p, h);
    this.elbow.copy(_e);
    // forearm: from wrist toward elbow
    this.forearm.position.copy(T);
    _b.subVectors(_e, T).normalize();
    this.forearm.quaternion.setFromUnitVectors(Y, _b);
    // upper arm: from elbow toward shoulder
    this.upper.position.copy(_e);
    _b.subVectors(S, _e).normalize();
    this.upper.quaternion.setFromUnitVectors(Y, _b);
  }
}
