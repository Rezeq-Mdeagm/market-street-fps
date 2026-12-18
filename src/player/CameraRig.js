import * as THREE from 'three';
import { G } from '../core/Physics.js';
import { PLAYER_TUNING as T } from './tuning.js';

// First-person camera: look, recoil (with partial auto-recovery & pull-down compensation), FOV smoothing,
// eye-height lerp (stand/crouch/slide), head bob synced to the footstep stride, landing dip spring, lean (collision
// checked), trauma-based shake, damage flinch, mantle/slide camera moves, death fall.

const _right = new THREE.Vector3(), _o = new THREE.Vector3(), _ld = new THREE.Vector3();
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const BASE_FOV = 72;

export class CameraRig {
  constructor(player) {
    this.p = player;
    this.reset();
  }
  reset() {
    this.eyeH = T.eyeStand; this.crouchAmount = 0;
    this.recoilP = 0; this.recoilY = 0; this.sinceRecoil = 1;
    this.kickP = 0; this.kickY = 0;
    this.fovS = 1; this.fovExtra = 1;
    this.bobAmp = 0;
    this.dip = 0; this.dipV = 0;
    this.leanAmount = 0;
    this.shakeI = 0; this.shakeT = 0; this.shakeDur = 1; this.shakeTime = 0;
    this.punchP = 0; this.punchY = 0; this.punchR = 0;
    this.roll = 0;
    this.deathT = -1;
    this.slideRoll = 0;
    this._lastFov = -1;
  }

  addRecoil(pitch, yaw) {
    const p = this.p;
    p.pitch += pitch * 0.82; p.yaw += yaw * 0.82;
    this.recoilP += pitch * 0.55; this.recoilY += yaw * 0.4;     // ~55% of vertical climb recovers by itself
    this.kickP += pitch * 0.35; this.kickY += yaw * 0.3;          // visual punch that springs back fully
    this.sinceRecoil = 0;
  }
  shake(intensity = 0.3, duration = 0.3) {
    // keep the strongest active shake; stack a little
    const cur = this.shakeT > 0 ? this.shakeI * (this.shakeT / this.shakeDur) : 0;
    if (intensity >= cur) { this.shakeI = Math.min(1.5, intensity + cur * 0.3); this.shakeDur = Math.max(0.05, duration); this.shakeT = this.shakeDur; }
  }
  flinch(fromDir, amount) {
    const p = this.p;
    const s = THREE.MathUtils.clamp(amount / 35, 0.25, 1.2);
    // hit from the side twists the view away from the source, frontal hits push the view up
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const side = fromDir.x * rx + fromDir.z * rz;
    this.punchP += 0.035 * s; this.punchY += -side * 0.03 * s; this.punchR += side * 0.04 * s;
    this.shake(0.22 * s, 0.22);
  }
  land(impact) {
    this.dipV -= Math.min(2.2, impact * 0.16);
  }
  slideKick() { this.dipV -= 0.4; this.shake(0.12, 0.25); }
  onDeath() { this.deathT = 0; this.deathRollDir = this.p.game.rng() < 0.5 ? -1 : 1; }

  update(dt) {
    const p = this.p, game = p.game, cam = game.camera, input = game.input, st = p.state;
    // ---- look
    const m = input.takeMouse();
    if (p.alive && !game.paused) {
      const sens = (input.sensitivity ?? 0.0022) * (p.aimState.sensScale ?? 1);
      const dYaw = -m.x * sens, dPitch = -m.y * sens;
      p.yaw += dYaw; p.pitch += dPitch;
      // pulling down against recoil pays the recovery debt instead of double-correcting
      if (dPitch < 0 && this.recoilP > 0) this.recoilP = Math.max(0, this.recoilP + dPitch);
      if (dYaw * this.recoilY < 0) this.recoilY = Math.abs(dYaw) > Math.abs(this.recoilY) ? 0 : this.recoilY + dYaw;
    }
    // ---- recoil recovery
    this.sinceRecoil += dt;
    if (this.sinceRecoil > 0.08) {
      const k = 1 - Math.exp(-6.5 * dt);
      const rp = this.recoilP * k, ry = this.recoilY * k;
      p.pitch -= rp; this.recoilP -= rp; p.yaw -= ry; this.recoilY -= ry;
    }
    p.pitch = THREE.MathUtils.clamp(p.pitch, -1.45, 1.45);
    if (p.yaw > Math.PI * 4 || p.yaw < -Math.PI * 4) p.yaw = Math.atan2(Math.sin(p.yaw), Math.cos(p.yaw));
    const kd = Math.exp(-16 * dt);
    this.kickP *= kd; this.kickY *= kd;
    const pd = Math.exp(-9 * dt);
    this.punchP *= pd; this.punchY *= pd; this.punchR *= pd;

    // ---- FOV
    this.fovS = damp(this.fovS, p.aimState.fovScale ?? 1, 16, dt);
    const extraT = st.sliding ? 1.07 : st.sprinting ? 1.045 : 1;
    this.fovExtra = damp(this.fovExtra, extraT, 6, dt);
    const fov = BASE_FOV * this.fovS * this.fovExtra;
    if (Math.abs(fov - this._lastFov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); this._lastFov = fov; }

    // ---- eye height
    let eyeT = st.sliding ? T.eyeSlide : st.crouching ? T.eyeCrouch : T.eyeStand;
    if (!p.alive) eyeT = 0.28;
    this.eyeH = damp(this.eyeH, eyeT, p.alive ? (st.sliding ? 14 : 11) : 4.5, dt);
    this.crouchAmount = THREE.MathUtils.clamp((T.eyeStand - this.eyeH) / (T.eyeStand - T.eyeCrouch), 0, 1.5);

    // ---- head bob (phase locked to the footstep stride so steps land on the dip)
    const moving = st.grounded && !st.sliding && !st.mantling && p.alive && !p._frozen;
    const ampT = moving ? THREE.MathUtils.clamp(st.speed / T.walk, 0, 1.6) * (st.ads ? 0.22 : 1) : 0;
    this.bobAmp = damp(this.bobAmp, ampT, 8, dt);
    const phase = (p._strideIdx + p._stride) * Math.PI;
    const sprintK = st.sprinting ? 1.35 : 1;
    const bobY = (Math.abs(Math.sin(phase)) - 0.6) * 0.03 * this.bobAmp * sprintK;
    const bobX = Math.sin(phase) * 0.018 * this.bobAmp * sprintK;
    const bobRoll = Math.sin(phase) * 0.0045 * this.bobAmp * sprintK;
    const bobPitch = (Math.abs(Math.cos(phase)) - 0.5) * 0.004 * this.bobAmp;

    // ---- landing dip spring
    const kS = 70, cS = 13;
    this.dipV += (-kS * this.dip - cS * this.dipV) * dt;
    this.dip += this.dipV * dt;
    this.dip = THREE.MathUtils.clamp(this.dip, -0.3, 0.1);

    // ---- lean (Q/E hold), collision checked
    _right.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
    let leanT = 0;
    if (p.alive && !game.paused && !st.sprinting && !st.sliding && !st.mantling)
      leanT = (input.isDown('KeyE') ? 1 : 0) - (input.isDown('KeyQ') ? 1 : 0);
    if (leanT !== 0) {
      _o.set(p.position.x, p.position.y + this.eyeH, p.position.z);
      const dir = _ld.copy(_right).multiplyScalar(Math.sign(leanT));
      const hit = game.physics.raycast(_o, dir, 0.6, { mask: G.WORLD, includeSensors: false });
      if (hit) leanT *= THREE.MathUtils.clamp((hit.toi - 0.18) / 0.36, 0, 1);
    }
    this.leanAmount = damp(this.leanAmount, leanT, 9, dt);

    // ---- shake (trauma^2 noise)
    this.shakeTime += dt;
    let sP = 0, sY = 0, sR = 0, sX = 0;
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const tr = Math.max(0, this.shakeT / this.shakeDur);
      const a = this.shakeI * tr * tr;
      const t = this.shakeTime;
      sP = a * 0.03 * (Math.sin(t * 41.3) * 0.6 + Math.sin(t * 73.1 + 1.3) * 0.4);
      sY = a * 0.03 * (Math.sin(t * 37.7 + 2.1) * 0.6 + Math.sin(t * 67.9 + 0.4) * 0.4);
      sR = a * 0.04 * Math.sin(t * 29.3 + 0.7);
      sX = a * 0.02 * Math.sin(t * 53.3 + 1.9);
    }

    // ---- traversal moves
    let mP = 0, mR = 0, mY = 0;
    if (p.mantle.active) {
      const t = p.mantle.progress;
      const s = Math.sin(Math.PI * t);
      if (p.mantle.type === 'vault') { mP = -0.10 * s; mR = 0.05 * s; mY = -0.03 * s; }
      else { mP = -0.2 * Math.sin(Math.PI * Math.min(1, t * 1.25)); mR = -0.05 * s; mY = -0.06 * s; }
    }
    this.slideRoll = damp(this.slideRoll, st.sliding ? 0.075 : 0, 8, dt);
    const strafeRoll = 0;

    // ---- death
    let dRoll = 0, dPitch = 0;
    if (!p.alive) {
      this.deathT += dt;
      const k = THREE.MathUtils.smoothstep(this.deathT, 0, 1.1);
      dRoll = this.deathRollDir * 1.15 * k; dPitch = -0.35 * k - p.pitch * k * 0.6;
    }

    // ---- compose
    const lean = this.leanAmount;
    cam.position.set(p.position.x, p.position.y + this.eyeH + bobY + this.dip + mY, p.position.z)
      .addScaledVector(_right, lean * 0.34 + bobX + sX);
    if (!p.alive) cam.position.y = Math.max(cam.position.y, p.position.y + 0.2);
    cam.rotation.set(
      p.pitch + this.kickP + this.punchP + sP + mP + bobPitch + dPitch,
      p.yaw + this.kickY + this.punchY + sY,
      -lean * 0.16 + bobRoll + sR + mR + this.slideRoll + this.punchR + strafeRoll + dRoll,
    );
    cam.updateMatrixWorld();
    p.eye.copy(cam.position);
  }
}
