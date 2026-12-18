import * as THREE from 'three';

// Skeleton definition shared by geometry, animation, hitboxes and ragdoll.
// Root space: feet at y=0, character faces −Z, +X is the character's right.
// Bone frames: rest orientation is identity for every bone. Limb bones extend along −Y from their origin (proximal
// joint), spine/neck/head extend along +Y, feet extend along −Z from the ankle.

export const B = {
  pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4,
  uarmL: 5, farmL: 6, handL: 7, uarmR: 8, farmR: 9, handR: 10,
  thighL: 11, shinL: 12, footL: 13, thighR: 14, shinR: 15, footR: 16,
};
export const BONE_COUNT = 17;
export const BONE_NAMES = Object.keys(B);

export const DIM = {
  pelvisY: 0.98, spineOff: 0.07, spineLen: 0.20, chestLen: 0.27, neckLen: 0.07,
  hipX: 0.095, hipY: -0.05,
  shoulderX: 0.185, shoulderY: 0.20,
  uarm: 0.29, farm: 0.26, hand: 0.17,
  thigh: 0.43, shin: 0.42, ankle: 0.08,
};

/** Rest positions (root space) of every bone origin. */
export const REST = (() => {
  const d = DIM, r = [];
  const v = (x, y, z = 0) => new THREE.Vector3(x, y, z);
  const pel = d.pelvisY, sp = pel + d.spineOff, ch = sp + d.spineLen, nk = ch + d.chestLen, hd = nk + d.neckLen;
  const shY = ch + d.shoulderY, hipY = pel + d.hipY;
  r[B.pelvis] = v(0, pel); r[B.spine] = v(0, sp); r[B.chest] = v(0, ch); r[B.neck] = v(0, nk); r[B.head] = v(0, hd);
  for (const [s, ua, fa, ha] of [[-1, B.uarmL, B.farmL, B.handL], [1, B.uarmR, B.farmR, B.handR]]) {
    r[ua] = v(s * d.shoulderX, shY); r[fa] = v(s * d.shoulderX, shY - d.uarm); r[ha] = v(s * d.shoulderX, shY - d.uarm - d.farm);
  }
  for (const [s, th, sh, ft] of [[-1, B.thighL, B.shinL, B.footL], [1, B.thighR, B.shinR, B.footR]]) {
    r[th] = v(s * d.hipX, hipY); r[sh] = v(s * d.hipX, hipY - d.thigh); r[ft] = v(s * d.hipX, d.ankle);
  }
  return r;
})();

// Hitbox layout: [bone, part, shape, a, b, c, offsetY, offsetZ]
//   shape 'ball' (r), 'cap' (halfHeight, r), 'box' (hx, hy, hz)
export const HITBOXES = [
  { bone: B.head, part: 'head', shape: 'ball', r: 0.112, off: [0, 0.105, -0.005] },
  { bone: B.neck, part: 'neck', shape: 'cap', hh: 0.03, r: 0.06, off: [0, 0.035, 0] },
  { bone: B.chest, part: 'torso', shape: 'box', h: [0.185, 0.15, 0.135], off: [0, 0.13, -0.01] },
  { bone: B.spine, part: 'torso', shape: 'box', h: [0.16, 0.10, 0.125], off: [0, 0.10, 0] },
  { bone: B.pelvis, part: 'pelvis', shape: 'box', h: [0.165, 0.10, 0.125], off: [0, -0.03, 0] },
  { bone: B.uarmL, part: 'arm', shape: 'cap', hh: 0.10, r: 0.062, off: [0, -0.145, 0] },
  { bone: B.uarmR, part: 'arm', shape: 'cap', hh: 0.10, r: 0.062, off: [0, -0.145, 0] },
  { bone: B.farmL, part: 'arm', shape: 'cap', hh: 0.14, r: 0.052, off: [0, -0.18, 0] },
  { bone: B.farmR, part: 'arm', shape: 'cap', hh: 0.14, r: 0.052, off: [0, -0.18, 0] },
  { bone: B.thighL, part: 'leg', shape: 'cap', hh: 0.14, r: 0.088, off: [0, -0.215, 0] },
  { bone: B.thighR, part: 'leg', shape: 'cap', hh: 0.14, r: 0.088, off: [0, -0.215, 0] },
  { bone: B.shinL, part: 'leg', shape: 'cap', hh: 0.16, r: 0.062, off: [0, -0.21, 0], foot: true },
  { bone: B.shinR, part: 'leg', shape: 'cap', hh: 0.16, r: 0.062, off: [0, -0.21, 0], foot: true },
];

// Ragdoll bodies: bone -> collider. Bones without a body (neck, hands, feet) are driven from neighbours.
export const RAGDOLL_BODIES = [
  { bone: B.pelvis, shape: 'box', h: [0.15, 0.09, 0.11], off: [0, -0.02, 0] },
  { bone: B.spine, shape: 'box', h: [0.135, 0.095, 0.10], off: [0, 0.10, 0] },
  { bone: B.chest, shape: 'box', h: [0.165, 0.135, 0.12], off: [0, 0.135, -0.005] },
  { bone: B.head, shape: 'ball', r: 0.115, off: [0, 0.10, 0] },
  { bone: B.uarmL, shape: 'cap', hh: 0.095, r: 0.05, off: [0, -0.145, 0] },
  { bone: B.uarmR, shape: 'cap', hh: 0.095, r: 0.05, off: [0, -0.145, 0] },
  { bone: B.farmL, shape: 'cap', hh: 0.13, r: 0.045, off: [0, -0.18, 0] },
  { bone: B.farmR, shape: 'cap', hh: 0.13, r: 0.045, off: [0, -0.18, 0] },
  { bone: B.thighL, shape: 'cap', hh: 0.145, r: 0.072, off: [0, -0.215, 0] },
  { bone: B.thighR, shape: 'cap', hh: 0.145, r: 0.072, off: [0, -0.215, 0] },
  { bone: B.shinL, shape: 'cap', hh: 0.155, r: 0.052, off: [0, -0.205, 0], foot: true },
  { bone: B.shinR, shape: 'cap', hh: 0.155, r: 0.052, off: [0, -0.205, 0], foot: true },
];

// Joints: [parentBone, childBone, type, params]
//   spherical: motor stiffness/damping (soft "muscle tone" toward rest), revolute: hinge about bone X with limits.
export const RAGDOLL_JOINTS = [
  { a: B.pelvis, b: B.spine, type: 'sph', k: 70, c: 10 },
  { a: B.spine, b: B.chest, type: 'sph', k: 70, c: 10 },
  { a: B.chest, b: B.head, type: 'sph', k: 14, c: 3, anchorBone: B.neck },
  { a: B.chest, b: B.uarmL, type: 'sph', k: 8, c: 1.8 },
  { a: B.chest, b: B.uarmR, type: 'sph', k: 8, c: 1.8 },
  { a: B.uarmL, b: B.farmL, type: 'rev', lo: 0.05, hi: 2.6, rest: 0.6, k: 6, c: 1.2 },
  { a: B.uarmR, b: B.farmR, type: 'rev', lo: 0.05, hi: 2.6, rest: 0.6, k: 6, c: 1.2 },
  { a: B.pelvis, b: B.thighL, type: 'sph', k: 22, c: 4, rx: 0.3 },
  { a: B.pelvis, b: B.thighR, type: 'sph', k: 22, c: 4, rx: 0.3 },
  { a: B.thighL, b: B.shinL, type: 'rev', lo: -2.5, hi: -0.08, rest: -0.35, k: 22, c: 3 },
  { a: B.thighR, b: B.shinR, type: 'rev', lo: -2.5, hi: -0.08, rest: -0.35, k: 22, c: 3 },
];
