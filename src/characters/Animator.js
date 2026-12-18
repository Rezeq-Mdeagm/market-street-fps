import * as THREE from 'three';
import { B, DIM, BONE_COUNT } from './rig.js';

// Procedural locomotion + upper-body aim animation. Produces bone positions/quaternions in ROOT space
// (feet at origin, facing −Z). Legs: distance-driven gait with planted stance feet (no sliding at constant
// velocity) + two-bone IK. Arms: two-bone IK onto the rifle's grips. Rifle: blend of low-ready / shouldered /
// port-arms (running) / reload poses. Additive hit-reaction springs.

const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const TAU = Math.PI * 2;

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _m = new THREE.Matrix4();
const _X = new THREE.Vector3(), _Y = new THREE.Vector3(), _Z = new THREE.Vector3();
const _pole = new THREE.Vector3(), _mid = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Child bone of a hinge: +Y from distal to proximal, X locked to the parent's hinge axis (keeps elbows/knees planar). */
function hingeQuat(out, parentQ, proximal, distal) {
  _Y.subVectors(proximal, distal).normalize();
  _X.set(1, 0, 0).applyQuaternion(parentQ);
  _Z.crossVectors(_X, _Y);
  if (_Z.lengthSq() < 1e-8) return out.copy(parentQ);
  _Z.normalize(); _X.crossVectors(_Y, _Z);
  _m.makeBasis(_X, _Y, _Z);
  return out.setFromRotationMatrix(_m);
}

function qEuler(out, x, y, z) { _e.set(x, y, z, 'YXZ'); return out.setFromEuler(_e); }

/** Two-bone IK. Writes mid joint into `mid`; returns the (possibly clamped) end position in `end`. */
function solveTwoBone(root, end, l1, l2, pole, mid) {
  const d = _v1.subVectors(end, root);
  let dist = d.length();
  const maxR = l1 + l2 - 0.002, minR = Math.abs(l1 - l2) + 0.01;
  if (dist < 1e-5) { d.set(0, -1, 0); dist = 1e-5; }
  d.divideScalar(dist);
  if (dist > maxR) { dist = maxR; end.copy(root).addScaledVector(d, dist); }
  if (dist < minR) { dist = minR; end.copy(root).addScaledVector(d, dist); }
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const perp = _v2.copy(pole).addScaledVector(d, -pole.dot(d));
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, -1).addScaledVector(d, -d.z);
  perp.normalize();
  mid.copy(root).addScaledVector(d, a).addScaledVector(perp, h);
  return mid;
}

/** Bone basis: +Y from `distal` to `proximal`; Z toward (+pole if zSign>0 else −pole). */
function boneQuat(out, proximal, distal, pole, zSign) {
  _Y.subVectors(proximal, distal).normalize();
  _Z.copy(pole).addScaledVector(_Y, -pole.dot(_Y));
  if (_Z.lengthSq() < 1e-8) _Z.set(0, 0, 1).addScaledVector(_Y, -_Y.z);
  _Z.normalize().multiplyScalar(zSign);
  _X.crossVectors(_Y, _Z).normalize();
  _Z.crossVectors(_X, _Y);
  _m.makeBasis(_X, _Y, _Z);
  return out.setFromRotationMatrix(_m);
}

class Spring {
  constructor(k = 140, c = 13) { this.x = 0; this.v = 0; this.k = k; this.c = c; }
  step(dt) { this.v += (-this.k * this.x - this.c * this.v) * dt; this.x += this.v * dt; if (Math.abs(this.x) > 1.2) this.x = Math.sign(this.x) * 1.2; }
}

export class Animator {
  constructor(seed = 0) {
    this.pos = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this.quat = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());
    this.phase = seed % 1; this.gaitW = 0; this.speed = 0; this.runK = 0;
    this.mdx = 0; this.mdz = -1;
    this.aimW = 0; this.runW = 0; this.reloadW = 0; this.crouch = 0; this.lean = 0;
    this.kick = new Spring(260, 18); this.fireT = 0;
    this.t = seed * 13.7;
    this.reloadT = 0;
    this.rifleQ = new THREE.Quaternion(); this.rifleP = new THREE.Vector3();
    // hit-react springs
    this.hHeadX = new Spring(150, 12); this.hHeadY = new Spring(150, 12); this.hHeadZ = new Spring(150, 12);
    this.hChestX = new Spring(110, 11); this.hChestY = new Spring(110, 11); this.hChestZ = new Spring(110, 11);
    this.hPelvis = new Spring(90, 10); this.hLegL = new Spring(90, 10); this.hLegR = new Spring(90, 10);
    this.hArm = new Spring(160, 14);
    this.gun = { gripR: new THREE.Vector3(0.0, -0.1, 0.09), gripL: new THREE.Vector3(0, -0.04, -0.3), stockZ: 0.3,
      eye: new THREE.Vector3(0, 0.07, 0.2), magWell: new THREE.Vector3(0, -0.1, -0.09) };
    this._pelQ = new THREE.Quaternion(); this._spQ = new THREE.Quaternion(); this._chQ = new THREE.Quaternion();
    this._nkQ = new THREE.Quaternion(); this._hdQ = new THREE.Quaternion();
    this._hipL = new THREE.Vector3(); this._hipR = new THREE.Vector3();
    this._shL = new THREE.Vector3(); this._shR = new THREE.Vector3();
    this._footL = new THREE.Vector3(); this._footR = new THREE.Vector3();
    this.eyeLocal = new THREE.Vector3();
    this.muzzleLocal = new THREE.Vector3(0, 0, -0.57);
  }

  hit(part, dirLocal, pointLocal, force) {
    const s = clamp(force / 35, 0.4, 1.6);
    const dx = dirLocal.x, dz = dirLocal.z;
    switch (part) {
      case 'head': case 'neck':
        this.hHeadX.v += dz * 9 * s; this.hHeadY.v += -dx * 6 * s; this.hHeadZ.v += -dx * 7 * s;
        this.hChestX.v += dz * 2 * s;
        break;
      case 'arm': this.hArm.v += 6 * s; this.hChestY.v += (pointLocal.x > 0 ? -1 : 1) * dz * 4 * s; break;
      case 'leg': {
        const left = pointLocal.x < 0;
        (left ? this.hLegL : this.hLegR).v += 5 * s; this.hPelvis.v += 2.5 * s; this.hChestX.v -= 2 * s; break;
      }
      default: { // torso / pelvis: torque from offset hit
        const rx = pointLocal.x, ry = pointLocal.y - 1.25;
        this.hChestY.v += (-rx * dz) * 40 * s;
        this.hChestX.v += (ry * dz + 0.15 * dz) * 18 * s;
        this.hChestZ.v += -dx * 4 * s;
        this.hPelvis.v += 1.2 * s;
        this.hArm.v += 2 * s;
      }
    }
  }

  /**
   * st: { vx, vz (root-local velocity), aimYaw (relative to body), aimPitch, crouch, aiming, firing, lean, reloading }
   */
  update(dt, st) {
    const P = this.pos, Q = this.quat;
    this.t += dt;
    // ------------------------------------------------ locomotion parameters
    const sp = Math.hypot(st.vx, st.vz);
    this.speed = damp(this.speed, sp, 10, dt);
    const speed = this.speed;
    if (sp > 0.05) { const k = 1 - Math.exp(-12 * dt); this.mdx += (st.vx / sp - this.mdx) * k; this.mdz += (st.vz / sp - this.mdz) * k; }
    const ml = Math.hypot(this.mdx, this.mdz) || 1; const mdx = this.mdx / ml, mdz = this.mdz / ml;
    this.runK = damp(this.runK, smooth(speed, 2.4, 4.2), 6, dt);
    const runK = this.runK;
    this.gaitW = damp(this.gaitW, smooth(sp, 0.06, 0.5), 8, dt);
    const gw = this.gaitW;
    const D = clamp(0.75 + 0.3 * speed, 0.9, 2.3);
    this.phase = (this.phase + speed * dt / D) % 1;
    const duty = lerp(0.6, 0.34, runK);
    const Lst = duty * D;
    this.crouch = damp(this.crouch, clamp(st.crouch ?? 0, 0, 1), 7, dt);
    const c = this.crouch;
    this.lean = damp(this.lean, clamp(st.lean ?? 0, -1, 1), 8, dt);
    this.aimW = damp(this.aimW, st.aiming ? 1 : 0, 7, dt);
    this.runW = damp(this.runW, smooth(speed, 2.8, 4.3) * (st.aiming ? 0.25 : 1), 6, dt);
    if (st.reloading) this.reloadT += dt; else this.reloadT = 0;
    this.reloadW = damp(this.reloadW, st.reloading ? 1 : 0, 8, dt);
    // firing kick
    if (st.firing) { this.fireT -= dt; if (this.fireT <= 0) { this.kick.v += 9; this.fireT = 0.085 + Math.random() * 0.02; } }
    else this.fireT = 0;
    for (const s of [this.kick, this.hHeadX, this.hHeadY, this.hHeadZ, this.hChestX, this.hChestY, this.hChestZ, this.hPelvis, this.hLegL, this.hLegR, this.hArm]) s.step(dt);

    const dy = clamp(st.aimYaw ?? 0, -1.35, 1.35);
    const ap = clamp(st.aimPitch ?? 0, -1.1, 1.1);
    const breath = Math.sin(this.t * 1.7) * 0.012 * (1 - runK);

    // ------------------------------------------------ pelvis
    const ph = this.phase * TAU;
    const bobAmp = (0.018 + 0.03 * runK) * gw;
    const pelY = 0.93 - 0.075 * runK * gw - c * 0.40 - bobAmp * (0.5 + 0.5 * Math.cos(2 * ph)) - this.hPelvis.x * 0.06
      - Math.max(this.hLegL.x, this.hLegR.x) * 0.05 + Math.sin(this.t * 1.7) * 0.003;
    const sway = Math.sin(ph) * 0.018 * gw * (1 - runK);
    P[B.pelvis].set(sway - this.lean * 0.05, pelY, c * 0.06);
    const pelTwist = Math.sin(ph) * (0.1 + 0.06 * runK) * gw;
    const fwdTilt = -(0.06 + 0.14 * runK * gw) - c * 0.32;
    qEuler(this._pelQ, fwdTilt, dy * 0.18 + pelTwist, -Math.sin(ph) * 0.035 * gw);
    Q[B.pelvis].copy(this._pelQ);

    // ------------------------------------------------ legs (gait + IK)
    const knee = (side) => (side < 0 ? this.hLegL.x : this.hLegR.x);
    for (const side of [-1, 1]) {
      const u = (this.phase + (side > 0 ? 0.5 : 0)) % 1;
      let off, lift = 0, pitch = 0;
      if (u < duty) { const k = u / duty; off = (0.5 - k) * Lst; if (k > 0.75) pitch = -(k - 0.75) * 1.4 * gw; }
      else {
        const v = (u - duty) / (1 - duty);
        off = -0.5 * Math.cos(Math.PI * v) * Lst;
        lift = Math.sin(Math.PI * v) * (0.085 + 0.13 * runK) * (v < 0.5 ? 1 : 0.85);
        pitch = (-0.45 * Math.sin(Math.PI * Math.min(1, v * 1.6)) * (1 - v) + 0.3 * Math.sin(Math.PI * v) * v) * gw;
      }
      // rest foot placement (crouch: staggered stance, left foot forward)
      const restZ = c * (side < 0 ? -0.2 : 0.22);
      const restX = side * (0.12 + c * 0.05);
      const foot = side < 0 ? this._footL : this._footR;
      foot.set(restX + mdx * off * gw, DIM.ankle + lift * gw, restZ + mdz * off * gw);
      // leg buckle from hit: knee drops forward
      const kb = knee(side);
      foot.z -= kb * 0.12;
      const hip = side < 0 ? this._hipL : this._hipR;
      hip.set(side * DIM.hipX, DIM.hipY, 0).applyQuaternion(this._pelQ).add(P[B.pelvis]);
      // knee pole: forward and a touch outward, following the pelvis yaw
      _pole.set(side * 0.18, 0, -1).applyQuaternion(this._pelQ);
      _pole.y = 0; _pole.normalize();
      const end = _v3.copy(foot);
      solveTwoBone(hip, end, DIM.thigh, DIM.shin, _pole, _mid);
      const TH = side < 0 ? B.thighL : B.thighR, SH = side < 0 ? B.shinL : B.shinR, FT = side < 0 ? B.footL : B.footR;
      P[TH].copy(hip); boneQuat(Q[TH], hip, _mid, _pole, -1);
      P[SH].copy(_mid); hingeQuat(Q[SH], Q[TH], _mid, end);
      P[FT].copy(end);
      const footYaw = side * 0.1 + dy * 0.08 + c * side * 0.25;
      qEuler(Q[FT], pitch - c * 0.15 * (side < 0 ? 0 : 1), footYaw, 0);
    }

    // ------------------------------------------------ spine / chest / head
    const aimBlade = this.aimW * 0.32;
    const leanR = -this.lean * 0.2;
    qEuler(_q1, -0.04 * runK * gw + ap * 0.12 - c * 0.06 + this.hChestX.x * 0.3, dy * 0.3 - pelTwist * 0.8 + aimBlade * 0.4, leanR + this.hChestZ.x * 0.15);
    this._spQ.multiplyQuaternions(this._pelQ, _q1);
    qEuler(_q1, ap * 0.38 + breath + this.hChestX.x * 0.5 - this.kick.x * 0.03 + 0.05 * c,
      dy * 0.42 - pelTwist * 0.3 + aimBlade * 0.6 + this.hChestY.x * 0.6, leanR + this.hChestZ.x * 0.3);
    this._chQ.multiplyQuaternions(this._spQ, _q1);
    P[B.spine].set(0, DIM.spineOff, 0).applyQuaternion(this._pelQ).add(P[B.pelvis]);
    Q[B.spine].copy(this._spQ);
    P[B.chest].set(0, DIM.spineLen, 0).applyQuaternion(this._spQ).add(P[B.spine]);
    Q[B.chest].copy(this._chQ);
    P[B.neck].set(0, DIM.chestLen, 0).applyQuaternion(this._chQ).add(P[B.chest]);
    // head: looks along the aim, with a cheek-weld cant when shouldered
    qEuler(_q2, ap * 0.85 - 0.12 * this.aimW + this.hHeadX.x * 0.8, dy + this.hHeadY.x * 0.6,
      -0.14 * this.aimW + leanR * 0.6 + this.hHeadZ.x * 0.5);
    // neck takes ~half of the chest->head difference
    _q3.copy(this._chQ).invert().multiply(_q2);
    _q1.identity().slerp(_q3, 0.45);
    this._nkQ.multiplyQuaternions(this._chQ, _q1);
    Q[B.neck].copy(this._nkQ);
    P[B.head].set(0, DIM.neckLen, 0).applyQuaternion(this._nkQ).add(P[B.neck]);
    // lean the head forward toward the stock when aiming
    P[B.head].addScaledVector(_v4.set(0, -0.025, -0.045).applyQuaternion(this._chQ), this.aimW);
    this._hdQ.copy(_q2); Q[B.head].copy(_q2);
    this.eyeLocal.set(0.033, 0.12, -0.085).applyQuaternion(this._hdQ).add(P[B.head]);

    // ------------------------------------------------ rifle
    this._shL.set(-DIM.shoulderX, DIM.shoulderY, 0).applyQuaternion(this._chQ).add(P[B.chest]);
    this._shR.set(DIM.shoulderX, DIM.shoulderY + 0.02 * this.aimW, 0).applyQuaternion(this._chQ).add(P[B.chest]);
    const G = this.gun;
    // shouldered: sight line just under the right eye
    const aimQ = qEuler(_q1, ap, dy, 0);
    const shP = _v3.copy(G.eye).applyQuaternion(aimQ).negate().add(this.eyeLocal);
    const shQ = _q2.copy(aimQ);
    // low ready: muzzle down and across the body
    const lowQ = qEuler(_q3, ap * 0.35 - 0.42, dy * 0.75 + 0.7, 0.3);
    const lowP = _v4.set(0.08, -0.02, -0.26).applyQuaternion(this._chQ).add(P[B.chest]);
    this.rifleQ.slerpQuaternions(lowQ, shQ, this.aimW);
    this.rifleP.lerpVectors(lowP, shP, this.aimW);
    // running: port arms, muzzle up-left
    if (this.runW > 0.001) {
      qEuler(_q3, -0.2, 0.9, 0.7);
      _q3.premultiply(_q2.setFromAxisAngle(UP, dy * 0.5 + pelTwist * 0.3));
      this.rifleQ.slerp(_q3, this.runW);
      _v4.set(0.04, 0.07, -0.25).applyQuaternion(this._chQ).add(P[B.chest]);
      this.rifleP.lerp(_v4, this.runW);
    }
    if (this.reloadW > 0.001) {
      qEuler(_q3, ap * 0.3 - 0.25, dy * 0.6 + 0.3, 0.75);
      this.rifleQ.slerp(_q3, this.reloadW);
      _v4.set(0.04, 0.0, -0.3).applyQuaternion(this._chQ).add(P[B.chest]);
      this.rifleP.lerp(_v4, this.reloadW);
    }
    // recoil kick: back along the bore + muzzle climb; hit flinch jolts the gun
    const kickK = this.kick.x + this.hArm.x * 0.6;
    _v4.set(0, 0, 1).applyQuaternion(this.rifleQ);
    this.rifleP.addScaledVector(_v4, 0.04 * kickK);
    _q3.setFromAxisAngle(_v4.set(1, 0, 0), 0.07 * kickK);
    this.rifleQ.multiply(_q3);

    // keep the weapon inside arm reach so both hands are always on it (right-hand grip is authoritative)
    this._fitGrip(G.gripL, this._shL, 0.5);
    this._fitGrip(G.gripR, this._shR, 0.5);
    this._fitGrip(G.gripR, this._shR, 0.5);

    // ------------------------------------------------ arms (IK to grips)
    // right hand on the pistol grip
    _q3.copy(this.rifleQ);
    this._handOnGun(B.handR, G.gripR, _q3, 1);
    let leftGrip = G.gripL;
    if (this.reloadW > 0.3) {
      // left hand cycles between mag well and chest pouch
      const k = 0.5 - 0.5 * Math.cos(this.reloadT * 4.2);
      _v4.lerpVectors(G.magWell, _v1.set(-0.02, -0.2, -0.02), k);
      leftGrip = _v4;
    }
    this._handOnGun(B.handL, leftGrip, _q3, -1);
    this._arm(-1); this._arm(1);
  }

  _fitGrip(gripLocal, shoulder, reach) {
    _v1.copy(gripLocal).applyQuaternion(this.rifleQ).add(this.rifleP).sub(shoulder);
    const L = _v1.length();
    if (L > reach) this.rifleP.addScaledVector(_v1, -(1 - reach / L));
    else if (L < 0.22 && L > 1e-4) this.rifleP.addScaledVector(_v1, 0.22 / L - 1);
  }

  _handOnGun(bone, gripLocal, rq, side) {
    const P = this.pos, Q = this.quat;
    // hand frame in gun space
    if (side > 0) { _Y.set(0.12, 0.42, 0.9); _X.set(1, 0, 0); }
    else { _Y.set(-0.55, -0.6, 0.45); _X.set(0.45, 0.88, 0.0); }
    _Y.normalize(); _X.addScaledVector(_Y, -_X.dot(_Y)).normalize();
    _Z.crossVectors(_X, _Y);
    _m.makeBasis(_X, _Y, _Z);
    Q[bone].setFromRotationMatrix(_m).premultiply(rq);
    // wrist = grip − hand-space palm offset
    _v1.copy(gripLocal).applyQuaternion(rq).add(this.rifleP);
    _v2.set(side * 0.022, -0.065, 0).applyQuaternion(Q[bone]);
    P[bone].subVectors(_v1, _v2);
  }

  _arm(side) {
    const P = this.pos, Q = this.quat;
    const UA = side < 0 ? B.uarmL : B.uarmR, FA = side < 0 ? B.farmL : B.farmR, HA = side < 0 ? B.handL : B.handR;
    const sh = side < 0 ? this._shL : this._shR;
    const wrist = _v3.copy(P[HA]);
    if (side > 0) _pole.set(0.75, -0.55, 0.35); else _pole.set(-0.45, -0.85, 0.1);
    _pole.applyQuaternion(this._chQ);
    solveTwoBone(sh, wrist, DIM.uarm, DIM.farm, _pole, _mid);
    P[UA].copy(sh); boneQuat(Q[UA], sh, _mid, _pole, 1);
    P[FA].copy(_mid); hingeQuat(Q[FA], Q[UA], _mid, wrist);
    // if the hand couldn't reach, pull it to the forearm end
    P[HA].copy(wrist);
  }
}
