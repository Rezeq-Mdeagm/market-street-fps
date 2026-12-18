import * as THREE from 'three';
import { roundedShape, holePath, rectPts, side, along, rrect, cyl, rbox, box, Builder, rail } from './models.js';

// Additional procedural weapons (fictional): VESPER SMG-9, BRAMBLE 12 pump, MARROW .338 bolt-action, BRUTUS LMG-7,
// RAVEN .44 revolver. Gun space as in models.js: bore on y = 0, forward −Z, origin near the trigger.
// Each entry: { body(b, lod) -> info, mag(b), moving(b), optic }.

const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const RY = (a, x = 0, y = 0, z = 0) => new THREE.Matrix4().makeRotationY(a).setPosition(x, y, z);
const RX = (a, x = 0, y = 0, z = 0) => new THREE.Matrix4().makeRotationX(a).setPosition(x, y, z);
const circlePts = (cx, cy, r, n = 16) => Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * r]);
const AR_BASIS = [[-1, 0, 0], [0, 0, -1], [0, -1, 0]];

function merge(b, sub, m) { for (const [k, l] of sub.parts) for (const g of l) b.add(k, g, m); }

/** AR-style trigger group + raked pistol grip, offset (dz, dy). Returns right-hand anchor & hand params. */
function arGrip(b, dz, dy, cs, mat = 'stippleTan') {
  const s = new Builder();
  const tg = roundedShape([[0.056, -0.05], [0.05, -0.074], [0.034, -0.081], [-0.046, -0.081], [-0.05, -0.05]], 0.004);
  tg.holes.push(holePath([[0.047, -0.052], [0.043, -0.07], [0.031, -0.075], [-0.042, -0.075], [-0.044, -0.052]], 0.004));
  s.add('polymer', side(tg, 0.012, 0.0015, cs));
  s.add('bright', side(roundedShape([[0.002, -0.05], [0.007, -0.059], [0.005, -0.069], [-0.001, -0.073], [0.0, -0.064], [-0.002, -0.052]], 0.0015), 0.006, 0.0008, cs));
  s.add(mat, side(roundedShape([[0.046, -0.05], [0.052, -0.074], [0.058, -0.086], [0.056, -0.097], [0.064, -0.11], [0.062, -0.12], [0.071, -0.136], [0.078, -0.153],
    [0.084, -0.161], [0.123, -0.162], [0.127, -0.153], [0.114, -0.12], [0.099, -0.076], [0.089, -0.056], [0.086, -0.048]], [0.002, 0.004, 0.006, 0.006, 0.006, 0.006, 0.008, 0.006, 0.006, 0.006, 0.006, 0.02, 0.02, 0.006, 0.002]), 0.03, 0.006, cs, 3));
  merge(b, s, T(0, dy, dz));
  return {
    gripR: { pos: [0.0, -0.104 + dy, 0.09 + dz], rot: [-0.36, 0, 0] },
    handR: { rx: 0.015, rz: 0.024, fingers: [0.028, 0.008, -0.013], index: 'trigger',
      trigger: [[0.025, 0.05, -0.006], [0.021, 0.062, -0.034], [0.008, 0.071, -0.055], [0.001, 0.069, -0.066]],
      thumb: [[-0.0075, 0.05, 0.036], [-0.025, 0.056, 0.007], [-0.026, 0.056, -0.012], [-0.024, 0.053, -0.028]], wrist: [0.024, 0.0, 0.1] },
  };
}
/** left hand wrapped under a horizontal handguard of half-size (rx, rz) */
function guardHand(rx, rz) {
  return { rx, rz, fingers: [0.01, -0.01, -0.03], index: 'wrap', indexY: 0.03,
    thumb: [[-0.012, 0.03, rz + 0.012], [-rx - 0.01, 0.042, 0.01], [-rx - 0.011, 0.062, 0.0], [-rx - 0.009, 0.078, -0.004]], wrist: [0.024, -0.02, 0.107] };
}

/** Holographic sight (as on the AR), offset (dy, dz). */
function holo(b, dy, dz, cs) {
  const s = new Builder();
  s.add('receiver', rbox(0.03, 0.011, 0.09, 0.002, 0, 0.0415, -0.06, 1));
  s.add('steel', cyl(0.0042, 0.0042, 0.003, -0.003, 12), RY(Math.PI / 2, 0.017, 0.040, -0.035));
  s.add('steel', rbox(0.004, 0.006, 0.025, 0.0015, 0.017, 0.040, -0.047, 1));
  s.add('receiver', rbox(0.042, 0.014, 0.088, 0.003, 0, 0.0525, -0.062, 2));
  const hood = rrect(0.0465, 0.0425, 0.011, 0, 0.0775);
  hood.holes.push(holePath([[-0.0207, 0.059], [0.0207, 0.059], [0.0207, 0.096], [-0.0207, 0.096]], 0.0085));
  s.add('cerakote', along(hood, -0.032, -0.1, 0.0009, cs + 4));
  s.add('polymer', rbox(0.028, 0.006, 0.012, 0.002, 0, 0.0498, -0.02, 1));
  merge(b, s, T(0, dy, dz));
  return { type: 'holo', sight: new THREE.Vector3(0, 0.0765 + dy, -0.066 + dz), reticle: 0.0115,
    glass: [[0, 0.0765 + dy, -0.097 + dz, 0.042, 0.038], [0, 0.0765 + dy, -0.035 + dz, 0.042, 0.038]] };
}

// =============================================================== SMG — VESPER SMG-9
function smgBody(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  b.add('receiver', side(roundedShape([[0.085, -0.02], [0.085, 0.026], [0.078, 0.032], [-0.17, 0.032], [-0.176, 0.026], [-0.176, -0.02]], 0.002), 0.032, 0.0022, cs));
  b.add('receiver', side(roundedShape([[0.072, -0.019], [0.072, -0.042], [0.06, -0.05], [-0.094, -0.05], [-0.098, -0.076], [-0.164, -0.076], [-0.168, -0.05], [-0.176, -0.04], [-0.176, -0.019]],
    [0.002, 0.004, 0.006, 0.004, 0.002, 0.002, 0.006, 0.006, 0.002]), 0.03, 0.002, cs));
  b.add('receiver', side(roundedShape([[-0.092, -0.071], [-0.17, -0.071], [-0.172, -0.082], [-0.09, -0.082]], 0.002), 0.034, 0.0015, cs)); // magwell lip
  const g = arGrip(b, -0.042, 0, cs, 'stipple');
  b.add('steel', rbox(0.004, 0.009, 0.009, 0.0015, 0.0165, -0.035, -0.085, 1)); // mag release
  b.add('steel', cyl(0.0055, 0.0055, 0.0015, -0.0015, 10), RY(Math.PI / 2, -0.0165, -0.033, 0.03)); // selector
  b.add('steel', rbox(0.003, 0.004, 0.016, 0.0012, -0.018, -0.033, 0.028, 1));
  b.add('dark', rbox(0.002, 0.015, 0.042, 0.0008, 0.0162, 0.008, 0.0, 1));       // ejection port
  b.add('steel', rbox(0.014, 0.008, 0.016, 0.003, -0.022, 0.012, -0.12, 1));      // charging knob
  rail(b, 'receiver', 0.08, -0.29, 0.032);
  const hg = roundedShape([[-0.174, -0.03], [-0.174, 0.032], [-0.292, 0.032], [-0.292, -0.03]], [0.004, 0.002, 0.002, 0.006]);
  if (lod !== 'world') for (let z = -0.19; z > -0.28; z -= 0.035) hg.holes.push(holePath(rectPts(z, -0.008, z - 0.024, 0.002), 0.0035));
  b.add('cerakote', side(hg, 0.043, 0.004, cs, 3));
  b.add('steel', cyl(0.0085, 0.0085, -0.17, -0.305, 14));
  const comp = roundedShape(rectPts(-0.3, -0.011, -0.342, 0.011), 0.004);
  if (lod !== 'world') for (const z of [-0.31, -0.324]) comp.holes.push(holePath(rectPts(z, -0.006, z - 0.008, 0.006), 0.002));
  b.add('steel', side(comp, 0.022, 0.003, cs));
  b.add('dark', cyl(0.004, 0.004, -0.342, -0.3445, 10));
  // folding wire stock + hinge + pad
  b.add('receiver', rbox(0.03, 0.03, 0.02, 0.004, 0, 0.004, 0.092, 1));
  for (const sx of [-1, 1]) for (const y of [0.012, -0.034]) b.add('steel', cyl(0.0042, 0.0042, 0.1, 0.285, 8), T(sx * 0.011, y, 0));
  b.add('rubber', side(roundedShape([[0.28, 0.026], [0.296, 0.028], [0.298, -0.062], [0.282, -0.06]], 0.004), 0.034, 0.004, cs));
  b.add('steel', rbox(0.006, 0.006, 0.02, 0.002, -0.0175, -0.01, 0.06, 1)); // sling loop
  // mini reflex sight
  b.add('receiver', rbox(0.024, 0.008, 0.042, 0.002, 0, 0.0445, -0.03, 1));
  b.add('receiver', rbox(0.026, 0.006, 0.03, 0.002, 0, 0.0505, -0.028, 1));
  const hood = rrect(0.031, 0.028, 0.008, 0, 0.0625);
  hood.holes.push(holePath([[-0.0118, 0.0525], [0.0118, 0.0525], [0.0118, 0.0725], [-0.0118, 0.0725]], 0.005));
  b.add('cerakote', along(hood, -0.012, -0.048, 0.0008, cs + 2));
  b.add('steel', cyl(0.0035, 0.0035, 0.002, -0.002, 10), RY(Math.PI / 2, 0.016, 0.06, -0.025));
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.345);
  return {
    muzzle, magWell: new THREE.Vector3(0, -0.055, -0.131), port: new THREE.Vector3(0.018, 0.008, 0.0), ...g,
    gripL: { pos: [0, 0.001, -0.235], basis: AR_BASIS }, handL: guardHand(0.0215, 0.031),
    pouch: [-0.05, -0.3, 0.08], boltHand: [-0.024, -0.03, -0.075],
    optic: { type: 'dot', sight: new THREE.Vector3(0, 0.0625, -0.03), reticle: 0.007, glass: [[0, 0.0625, -0.046, 0.024, 0.02]] },
  };
}
function smgMag(b) {
  b.add('polymer', side(roundedShape([[0.022, 0.012], [0.024, -0.15], [0.028, -0.165], [-0.024, -0.168], [-0.021, -0.152], [-0.021, 0.012]], 0.003), 0.02, 0.002, 4));
  b.add('polymer', side(roundedShape([[0.031, -0.162], [0.032, -0.178], [-0.028, -0.18], [-0.027, -0.165]], 0.003), 0.026, 0.003));
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) b.add('dark', rbox(0.0012, 0.006, 0.006, 0.001, sx * 0.0101, -0.04 - i * 0.025, 0.0, 1));
  b.add('bright', cyl(0.0045, 0.0045, 0.018, -0.016, 10), T(0, 0.014, 0));
}
function smgMoving(b) {
  b.add('bright', rbox(0.003, 0.012, 0.034, 0.0012, 0.0172, 0.008, 0.0, 1));
  b.add('dark', box(0.0035, 0.004, 0.01, 0.0176, 0.008, 0.004));
}

// =============================================================== SHOTGUN — BRAMBLE 12 pump
function sgBody(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  b.add('receiver', side(roundedShape([[0.062, -0.032], [0.062, 0.03], [0.052, 0.037], [-0.165, 0.037], [-0.172, 0.03], [-0.172, -0.032]], 0.003), 0.036, 0.0025, cs));
  b.add('dark', rbox(0.02, 0.002, 0.07, 0.001, 0, -0.0328, -0.085, 1));            // loading port
  b.add('dark', rbox(0.002, 0.019, 0.05, 0.0008, 0.0182, 0.01, -0.035, 1));         // ejection port
  b.add('receiver', rbox(0.024, 0.004, 0.2, 0.002, 0, 0.038, -0.06, 1));            // top serrated strip
  if (lod !== 'world') for (let z = 0.04; z > -0.16; z -= 0.008) b.add('dark', box(0.022, 0.0012, 0.0016, 0, 0.0402, z));
  const g = arGrip(b, -0.01, 0.018, cs, 'stipple');
  b.add('steel', cyl(0.0115, 0.0115, -0.17, -0.62, 18));
  b.add('dark', cyl(0.0085, 0.0085, -0.62, -0.6215, 12));
  b.add('steel', cyl(0.0115, 0.0115, -0.17, -0.56, 16), T(0, -0.0255, 0));        // magazine tube
  b.add('steel', cyl(0.0128, 0.0128, -0.56, -0.578, 16), T(0, -0.0255, 0));       // cap
  b.add('receiver', side(roundedShape([[-0.52, -0.035], [-0.52, 0.008], [-0.54, 0.008], [-0.54, -0.035]], 0.003), 0.026, 0.003, cs)); // barrel clamp
  // sights: ghost ring rear, post + orange bead front
  const ring = roundedShape(circlePts(0, 0.049, 0.0105, 20), 0.001);
  ring.holes.push(holePath(circlePts(0, 0.049, 0.0048, 16).reverse(), 0.0005));
  b.add('steel', along(ring, 0.041, 0.035, 0.0006, cs));
  for (const sx of [-1, 1]) b.add('steel', rbox(0.004, 0.022, 0.012, 0.0015, sx * 0.0135, 0.048, 0.038, 1));
  b.add('steel', rbox(0.032, 0.008, 0.02, 0.002, 0, 0.0405, 0.038, 1));
  b.add('steel', side(roundedShape([[-0.588, 0.009], [-0.603, 0.009], [-0.602, 0.0455], [-0.597, 0.047], [-0.592, 0.0455]], 0.0015), 0.0055, 0.001, cs));
  b.add('glowOrange', new THREE.SphereGeometry(0.0021, 8, 6), T(0, 0.0472, -0.5975));
  // stock
  const st = roundedShape([[0.06, 0.03], [0.335, 0.024], [0.345, -0.108], [0.322, -0.113], [0.245, -0.064], [0.14, -0.045], [0.06, -0.034]], [0.006, 0.008, 0.008, 0.01, 0.03, 0.02, 0.006]);
  if (lod !== 'world') st.holes.push(holePath([[0.235, 0.008], [0.305, 0.006], [0.31, -0.066], [0.296, -0.072], [0.245, -0.04]], 0.008));
  b.add('polymer', side(st, 0.036, 0.005, cs, 3));
  b.add('rubber', side(roundedShape([[0.34, 0.026], [0.358, 0.028], [0.36, -0.115], [0.344, -0.112]], 0.004), 0.04, 0.004, cs));
  // side saddle with 4 shells (left)
  b.add('polymer', rbox(0.006, 0.034, 0.094, 0.002, -0.0212, 0.0, -0.06, 1));
  if (lod !== 'world') for (let i = 0; i < 4; i++) {
    const z = -0.025 - i * 0.023;
    const hull = new THREE.CylinderGeometry(0.0095, 0.0095, 0.05, 12); b.add('shellRed', hull, T(-0.033, -0.004, z));
    const base = new THREE.CylinderGeometry(0.0098, 0.0098, 0.012, 12); b.add('brass', base, T(-0.033, 0.026, z));
  }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.625);
  return {
    muzzle, magWell: new THREE.Vector3(0, -0.05, -0.09), port: new THREE.Vector3(0.02, 0.01, -0.035), ...g,
    gripL: { pos: [0, -0.027, -0.29], basis: AR_BASIS, parent: 'pump' }, handL: guardHand(0.026, 0.027),
    pouch: [-0.05, -0.3, 0.08], boltHand: [-0.024, -0.03, -0.075],
    optic: { type: 'iron', sight: new THREE.Vector3(0, 0.049, -0.5975) },
  };
}
function sgShell(b) { // single shell held by the left hand (reload), axis along −Z
  b.add('shellRed', cyl(0.0095, 0.0095, 0.03, -0.022, 12));
  b.add('brass', cyl(0.0099, 0.0099, 0.042, 0.03, 12));
}
function sgPump(b) {
  b.add('polymer', side(roundedShape(rectPts(-0.2, -0.053, -0.38, -0.002), 0.01), 0.05, 0.007, 6, 3));
  for (let z = -0.215; z > -0.37; z -= 0.017) for (const sx of [-1, 1]) b.add('dark', rbox(0.0016, 0.032, 0.006, 0.0008, sx * 0.0249, -0.028, z, 1));
  for (const sx of [-1, 1]) b.add('steel', rbox(0.003, 0.008, 0.14, 0.001, sx * 0.0145, -0.022, -0.14, 1)); // action bars
}

// =============================================================== SNIPER — MARROW .338 LR
function snBody(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  b.add('receiver', cyl(0.0175, 0.0175, 0.11, -0.135, 20));
  b.add('receiver', cyl(0.019, 0.019, -0.125, -0.14, 20));
  b.add('dark', rbox(0.002, 0.016, 0.065, 0.001, 0.0172, 0.004, 0.035, 1)); // ejection port
  const ch = roundedShape([[0.12, -0.01], [0.12, -0.036], [0.055, -0.042], [-0.022, -0.042], [-0.026, -0.064], [-0.096, -0.064], [-0.1, -0.042], [-0.45, -0.038], [-0.458, -0.026], [-0.455, -0.008], [-0.14, -0.006]],
    [0.004, 0.006, 0.006, 0.004, 0.003, 0.003, 0.006, 0.008, 0.008, 0.006, 0.004]);
  if (lod !== 'world') for (let z = -0.17; z > -0.43; z -= 0.045) ch.holes.push(holePath(rectPts(z, -0.03, z - 0.03, -0.016), 0.005));
  b.add('cerakote', side(ch, 0.048, 0.004, cs, 3));
  rail(b, 'receiver', 0.1, -0.13, 0.0175);
  const g = arGrip(b, 0.0, 0.01, cs, 'stippleTan');
  b.add('steel', cyl(0.013, 0.0098, -0.14, -0.72, 18));
  const mb = roundedShape(rectPts(-0.715, -0.016, -0.79, 0.016), 0.005);
  if (lod !== 'world') for (const z of [-0.728, -0.748, -0.768]) mb.holes.push(holePath(rectPts(z, -0.009, z - 0.011, 0.009), 0.0025));
  b.add('steel', side(mb, 0.034, 0.004, cs));
  b.add('dark', cyl(0.005, 0.005, -0.79, -0.793, 10));
  // stock (skeletonised chassis stock, adjustable cheek riser, spike)
  const st = roundedShape([[0.12, 0.012], [0.385, 0.002], [0.395, -0.122], [0.37, -0.128], [0.28, -0.078], [0.2, -0.072], [0.13, -0.044]], [0.006, 0.008, 0.008, 0.01, 0.03, 0.02, 0.006]);
  if (lod !== 'world') st.holes.push(holePath([[0.235, -0.006], [0.35, -0.012], [0.355, -0.08], [0.338, -0.086], [0.25, -0.05]], 0.009));
  b.add('cerakote', side(st, 0.034, 0.005, cs, 3));
  b.add('tan', rbox(0.03, 0.014, 0.13, 0.005, 0, 0.022, 0.25, 2));
  for (const z of [0.21, 0.29]) b.add('steel', cyl(0.004, 0.004, 0.005, -0.005, 8), RX(Math.PI / 2, 0, 0.01, z));
  b.add('rubber', side(roundedShape([[0.39, 0.006], [0.408, 0.008], [0.41, -0.13], [0.394, -0.126]], 0.004), 0.04, 0.004, cs));
  // folded bipod
  b.add('receiver', rbox(0.03, 0.014, 0.026, 0.004, 0, -0.047, -0.43, 1));
  for (const sx of [-1, 1]) b.add('steel', cyl(0.0048, 0.0042, -0.43, -0.64, 10), T(sx * 0.011, -0.05, 0));
  // 6x scope
  const sy = 0.071;
  for (const z of [0.045, -0.085]) {
    b.add('receiver', rbox(0.024, 0.032, 0.016, 0.003, 0, 0.042, z, 1));
    b.add('receiver', cyl(0.0158, 0.0158, z + 0.008, z - 0.008, 20), T(0, sy, 0));
  }
  b.add('receiver', cyl(0.0127, 0.0127, 0.075, -0.12, 20), T(0, sy, 0));
  b.add('receiver', cyl(0.0127, 0.0235, -0.12, -0.165, 22), T(0, sy, 0));
  b.add('receiver', cyl(0.0235, 0.0235, -0.165, -0.222, 22), T(0, sy, 0));
  b.add('rubber', cyl(0.0245, 0.0245, -0.2, -0.212, 22), T(0, sy, 0));
  b.add('receiver', cyl(0.0127, 0.019, 0.075, 0.1, 20), T(0, sy, 0));
  b.add('receiver', cyl(0.019, 0.019, 0.1, 0.152, 20), T(0, sy, 0));
  b.add('rubber', cyl(0.02, 0.0205, 0.138, 0.158, 20), T(0, sy, 0));
  b.add('steel', new THREE.CylinderGeometry(0.0115, 0.0115, 0.026, 18), T(0, sy + 0.022, -0.02));            // elevation turret
  b.add('steel', new THREE.CylinderGeometry(0.0115, 0.0115, 0.026, 18), RX(0, 0, 0, 0).makeRotationZ(-Math.PI / 2).setPosition(0.022, sy, -0.02)); // windage
  b.add('steel', new THREE.CylinderGeometry(0.009, 0.009, 0.022, 14), new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(-0.02, sy, -0.02)); // parallax
  if (lod !== 'world') for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; b.add('dark', box(0.0012, 0.022, 0.003, 0, 0, 0), new THREE.Matrix4().makeRotationY(a).setPosition(Math.cos(a) * 0.0116, sy + 0.022, -0.02 - Math.sin(a) * 0.0116)); }
  b.add('dark', cyl(0.021, 0.021, -0.2205, -0.2215, 22), T(0, sy, 0));
  b.add('dark', cyl(0.0175, 0.0175, 0.1505, 0.1495, 20), T(0, sy, 0));
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.795);
  return {
    muzzle, magWell: new THREE.Vector3(0, -0.045, -0.061), port: new THREE.Vector3(0.02, 0.006, 0.035), ...g,
    gripL: { pos: [0, -0.022, -0.32], basis: AR_BASIS }, handL: guardHand(0.0245, 0.02),
    pouch: [-0.05, -0.3, 0.08], boltHand: [-0.024, -0.03, -0.075],
    boltShift: [0.035, 0.105, -0.04], // right hand up to the bolt knob
    optic: { type: 'scope', sight: new THREE.Vector3(0, sy, 0.152), glass: [[0, sy, -0.2225, 0.04, 0.04, 'circle'], [0, sy, 0.153, 0.034, 0.034, 'circle']] },
  };
}
function snMag(b) {
  b.add('steel', side(roundedShape(rectPts(0.03, 0.004, -0.03, -0.07), 0.003), 0.028, 0.0025));
  b.add('polymer', side(roundedShape(rectPts(0.034, -0.066, -0.034, -0.08), 0.004), 0.032, 0.003));
  b.add('bright', cyl(0.0055, 0.0055, 0.026, -0.03, 10), T(0, 0.006, 0));
}
function snBolt(b) { // pivot on the bore axis at z 0.06; handle points right
  b.add('bright', cyl(0.0125, 0.0125, 0.062, 0.0, 16));
  b.add('receiver', cyl(0.014, 0.014, 0.075, 0.062, 16));
  b.add('steel', rbox(0.036, 0.007, 0.009, 0.003, 0.03, -0.004, 0.0, 1), new THREE.Matrix4().makeRotationZ(-0.35));
  b.add('polymer', new THREE.SphereGeometry(0.0095, 14, 10), T(0.046, -0.02, 0.0));
}

// =============================================================== LMG — BRUTUS LMG-7
function lmgBody(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  b.add('receiver', side(roundedShape([[0.125, -0.036], [0.125, 0.036], [0.112, 0.046], [-0.2, 0.046], [-0.21, 0.036], [-0.21, -0.036]], 0.003), 0.052, 0.003, cs));
  b.add('cerakote', side(roundedShape([[0.104, 0.046], [0.1, 0.053], [-0.16, 0.053], [-0.17, 0.046]], 0.002), 0.048, 0.0015, cs)); // top cover
  b.add('steel', cyl(0.005, 0.005, 0.024, -0.024, 10), RY(Math.PI / 2, 0, 0.049, -0.165));
  rail(b, 'receiver', 0.08, -0.15, 0.053);
  b.add('steel', rbox(0.004, 0.06, 0.12, 0.002, -0.0272, 0.0, -0.05, 1)); // feed tray side plate
  b.add('dark', rbox(0.002, 0.018, 0.06, 0.001, 0.0272, 0.004, 0.02, 1)); // ejection port
  const g = arGrip(b, 0.02, 0.014, cs, 'stipple');
  // belt of rounds from the box up into the feed tray (left side)
  if (lod !== 'world') for (let i = 0; i < 6; i++) {
    const t = i / 5, x = -0.031 - t * 0.012, y = 0.012 - t * 0.062 - t * t * 0.01;
    b.add('brass', cyl(0.0052, 0.0044, 0.0, -0.05, 10), T(x, y, -0.035));
    b.add('steel', box(0.003, 0.012, 0.03, x + 0.002, y, -0.022));
  }
  // perforated barrel shroud
  const sh = roundedShape(rectPts(-0.208, -0.026, -0.52, 0.032), 0.005);
  if (lod !== 'world') for (let z = -0.225; z > -0.5; z -= 0.024) for (const y of [0.014, -0.008]) sh.holes.push(holePath(circlePts(z, y, 0.0052, 10).reverse(), 0.001));
  b.add('steel', side(sh, 0.046, 0.004, cs, 3));
  b.add('dark', cyl(0.0125, 0.0125, -0.21, -0.52, 14), T(0, 0.003, 0));
  b.add('steel', cyl(0.0125, 0.0125, -0.52, -0.7, 16));
  b.add('steel', cyl(0.0145, 0.0145, -0.695, -0.755, 16));
  if (lod !== 'world') for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; b.add('dark', box(0.003, 0.003, 0.038, Math.cos(a) * 0.0135, Math.sin(a) * 0.0135, -0.735)); }
  b.add('dark', cyl(0.007, 0.007, -0.755, -0.7565, 10));
  // carry handle + bipod
  b.add('polymer', rbox(0.014, 0.016, 0.1, 0.006, 0, 0.068, -0.34, 2));
  for (const z of [-0.3, -0.38]) b.add('steel', rbox(0.01, 0.03, 0.01, 0.002, 0, 0.048, z, 1));
  b.add('receiver', rbox(0.03, 0.014, 0.026, 0.004, 0, -0.033, -0.54, 1));
  for (const sx of [-1, 1]) b.add('steel', cyl(0.005, 0.0045, -0.54, -0.72, 10), T(sx * 0.012, -0.034, 0));
  // vertical foregrip
  b.add('receiver', rbox(0.024, 0.012, 0.05, 0.003, 0, -0.03, -0.31, 1));
  b.add('stipple', side(roundedShape([[-0.293, -0.032], [-0.329, -0.032], [-0.332, -0.112], [-0.322, -0.124], [-0.298, -0.124], [-0.29, -0.112]], 0.006), 0.03, 0.006, cs, 3));
  // stock
  const st = roundedShape([[0.125, 0.034], [0.385, 0.028], [0.396, -0.118], [0.366, -0.124], [0.26, -0.076], [0.125, -0.05]], [0.006, 0.008, 0.008, 0.01, 0.03, 0.006]);
  if (lod !== 'world') st.holes.push(holePath([[0.24, 0.01], [0.35, 0.006], [0.355, -0.07], [0.335, -0.078], [0.252, -0.04]], 0.01));
  b.add('tan', side(st, 0.04, 0.006, cs, 3));
  b.add('rubber', side(roundedShape([[0.39, 0.03], [0.408, 0.032], [0.41, -0.124], [0.394, -0.122]], 0.004), 0.044, 0.004, cs));
  const op = holo(b, 0.0215, -0.005, cs);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.76);
  return {
    muzzle, magWell: new THREE.Vector3(-0.012, -0.036, -0.05), port: new THREE.Vector3(0.028, 0.004, 0.02), ...g,
    gripL: { pos: [0, -0.074, -0.311], rot: [0.05, 0, 0] },
    handL: { rx: 0.0145, rz: 0.0175, fingers: [0.012, -0.008, -0.028], index: 'wrap', indexY: 0.032,
      thumb: [[-0.0075, 0.046, 0.03], [-0.022, 0.05, 0.006], [-0.022, 0.05, -0.01], [-0.02, 0.047, -0.024]], wrist: [0.024, -0.01, 0.1] },
    pouch: [-0.05, -0.34, 0.08], boltHand: [-0.024, -0.03, -0.075],
    optic: op,
  };
}
function lmgMag(b) { // 100-rd box, pivot at the feed opening
  b.add('tan', rbox(0.058, 0.105, 0.115, 0.008, -0.004, -0.058, 0, 2));
  for (const y of [-0.03, -0.07]) b.add('tan', rbox(0.06, 0.006, 0.117, 0.003, -0.004, y, 0, 1));
  b.add('steel', rbox(0.012, 0.02, 0.008, 0.002, -0.004, -0.012, 0.06, 1));
  b.add('polymer', rbox(0.04, 0.004, 0.09, 0.002, -0.004, -0.112, 0, 1));
}
function lmgMoving(b) { b.add('steel', rbox(0.012, 0.01, 0.018, 0.003, 0.032, 0.01, -0.12, 1)); }

// =============================================================== REVOLVER — RAVEN .44
function rvBody(b, lod) {
  const cs = lod === 'world' ? 2 : 6;
  const fr = roundedShape([[0.072, -0.006], [0.068, 0.022], [0.05, 0.03], [-0.082, 0.03], [-0.088, 0.02], [-0.088, -0.034], [-0.062, -0.04], [-0.012, -0.04], [0.012, -0.03], [0.04, -0.022], [0.062, -0.014]],
    [0.002, 0.006, 0.004, 0.003, 0.004, 0.004, 0.006, 0.004, 0.006, 0.006, 0.004]);
  fr.holes.push(holePath([[-0.003, -0.037], [-0.072, -0.037], [-0.072, 0.009], [-0.003, 0.009]], 0.004));
  b.add('receiver', side(fr, 0.026, 0.0025, cs));
  const tg = roundedShape([[0.01, -0.036], [0.006, -0.062], [-0.01, -0.071], [-0.048, -0.07], [-0.056, -0.06], [-0.052, -0.036]], 0.004);
  tg.holes.push(holePath([[0.003, -0.04], [0.0, -0.058], [-0.012, -0.065], [-0.043, -0.064], [-0.049, -0.056], [-0.046, -0.04]], 0.004));
  b.add('receiver', side(tg, 0.012, 0.0015, cs));
  b.add('bright', side(roundedShape([[-0.016, -0.038], [-0.012, -0.05], [-0.016, -0.06], [-0.022, -0.062], [-0.021, -0.05], [-0.022, -0.038]], 0.0015), 0.006, 0.0008, cs));
  // wooden grip (same geometry family as the pistol grip so the hands match)
  b.add('wood', side(roundedShape([[0.012, -0.03], [0.02, -0.07], [0.03, -0.1], [0.036, -0.122], [0.04, -0.127], [0.078, -0.12], [0.08, -0.112],
    [0.068, -0.06], [0.064, -0.02], [0.074, -0.008], [0.064, -0.004], [0.04, -0.016]], [0.004, 0.01, 0.01, 0.004, 0.004, 0.006, 0.006, 0.02, 0.01, 0.006, 0.004, 0.004]), 0.032, 0.007, cs, 3));
  for (const sx of [-1, 1]) b.add('steel', cyl(0.005, 0.005, 0.001, -0.001, 12), RY(Math.PI / 2, sx * 0.0165, -0.07, 0.05));
  // barrel, vent rib, full underlug, sights
  b.add('steel', cyl(0.0095, 0.0095, -0.08, -0.205, 18));
  b.add('receiver', rbox(0.017, 0.017, 0.122, 0.004, 0, -0.012, -0.144, 2));
  b.add('receiver', rbox(0.011, 0.008, 0.124, 0.002, 0, 0.011, -0.144, 1));
  if (lod !== 'world') for (let z = -0.098; z > -0.19; z -= 0.012) b.add('dark', box(0.0114, 0.004, 0.005, 0, 0.012, z));
  b.add('dark', cyl(0.0058, 0.0058, -0.205, -0.2065, 12));
  b.add('steel', side(roundedShape([[-0.188, 0.014], [-0.2, 0.014], [-0.2, 0.0305], [-0.192, 0.0305]], 0.0012), 0.0042, 0.0008, cs));
  b.add('glowOrange', box(0.0044, 0.004, 0.0012, 0, 0.026, -0.1885));
  for (const sx of [-1, 1]) b.add('steel', rbox(0.004, 0.006, 0.01, 0.001, sx * 0.0048, 0.0325, 0.03, 1));
  b.add('steel', cyl(0.004, 0.004, 0.001, -0.001, 10), RY(Math.PI / 2, -0.0135, -0.014, 0.012)); // cylinder release
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.208);
  return {
    muzzle, magWell: new THREE.Vector3(-0.027, -0.03, 0.006), port: new THREE.Vector3(0.02, 0.0, -0.03),
    gripR: { pos: [0.0, -0.07, 0.046], rot: [-0.26, 0, 0] },
    gripL: { pos: [0.0, -0.074, 0.046], rot: [-0.26, -Math.PI / 2, 0] },
    handR: { rx: 0.015, rz: 0.0225, fingers: [0.018, -0.002, -0.022], index: 'trigger',
      trigger: [[0.025, 0.036, -0.006], [0.021, 0.046, -0.03], [0.007, 0.052, -0.05], [0.001, 0.05, -0.058]],
      thumb: [[-0.0075, 0.04, 0.0345], [-0.025, 0.046, 0.007], [-0.026, 0.047, -0.011], [-0.024, 0.045, -0.032]], wrist: [0.024, -0.01, 0.097] },
    handL: { rx: 0.03, rz: 0.036, fingers: [-0.008, -0.028, -0.046], index: 'wrap', indexY: 0.012,
      thumb: [[-0.015, 0.02, 0.048], [-0.04, 0.032, 0.007], [-0.034, 0.045, -0.01]], wrist: [0.024, -0.03, 0.106] },
    pouch: [-0.06, -0.3, 0.12], boltHand: [-0.02, 0.03, -0.04],
    optic: { type: 'iron', sight: new THREE.Vector3(0, 0.0305, -0.194) },
  };
}
function rvSpeedloader(b) { // 6 rounds around the axis, knob behind; pivot at the round tips' base
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.add('brass', cyl(0.0052, 0.0045, 0.0, -0.032, 10), T(Math.cos(a) * 0.0142, Math.sin(a) * 0.0142, 0)); }
  b.add('polymer', cyl(0.019, 0.019, 0.016, 0.0, 18));
  b.add('steel', cyl(0.007, 0.007, 0.03, 0.016, 12));
}
/** cylinder (drum) assembly; returned group exposes userData.pivot (swing-out crane) and .drum (rotation) */
function rvCylinder(mats, Bld, lod) {
  const pivot = new THREE.Group(); pivot.position.set(-0.004, -0.036, -0.037);
  const drum = new THREE.Group(); drum.position.set(0.004, 0.022, 0); pivot.add(drum);
  const b = new Bld();
  b.add('receiver', cyl(0.0212, 0.0212, 0.032, -0.032, 24));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    b.add('dark', rbox(0.003, 0.0065, 0.036, 0.0012, 0, 0, 0, 1), new THREE.Matrix4().makeRotationZ(a).setPosition(Math.cos(a) * 0.0206, Math.sin(a) * 0.0206, -0.002));
    const c = (i / 6) * Math.PI * 2 + Math.PI / 2;
    b.add('dark', cyl(0.0058, 0.0058, -0.0315, -0.0325, 10), T(Math.cos(c) * 0.014, Math.sin(c) * 0.014, 0));
    b.add('brass', cyl(0.0062, 0.0062, 0.0325, 0.0318, 10), T(Math.cos(c) * 0.014, Math.sin(c) * 0.014, 0));
  }
  b.add('steel', cyl(0.004, 0.004, -0.032, -0.05, 10)); // ejector rod
  const mesh = b.build(mats); drum.add(mesh);
  pivot.userData.drum = drum;
  return pivot;
}
function rvHammer(b) {
  b.add('steel', side(roundedShape([[-0.004, -0.006], [0.008, 0.024], [0.02, 0.034], [0.024, 0.028], [0.01, -0.006]], 0.002), 0.008, 0.0012));
}

export const GUNS = {
  smg: { body: smgBody, mag: smgMag, moving: smgMoving, flash: 0.75, eject: 0.42 },
  shotgun: { body: sgBody, mag: sgShell, moving: sgPump, flash: 1.3, magHidden: true },
  sniper: { body: snBody, mag: snMag, moving: snBolt, movingPos: [0, 0, 0.06], flash: 1.2 },
  lmg: { body: lmgBody, mag: lmgMag, moving: lmgMoving, flash: 1.1 },
  revolver: { body: rvBody, mag: rvSpeedloader, moving: rvHammer, movingPos: [0, -0.012, 0.058], flash: 0.95, magHidden: true, cylinder: rvCylinder },
};
