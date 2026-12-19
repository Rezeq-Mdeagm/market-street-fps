import * as THREE from 'three';
import { WEAPONS, ALL_WEAPONS, PRIMARIES, SECONDARIES } from './defs.js';
import { loadLoadout, saveLoadout } from './loadout.js';
import { loadRealGuns } from './real.js';
import { createWeaponModel, setWeaponEnv, weaponMaterials } from './models.js';
import { Arm, buildHand, setArmEnv, armMaterials } from './arms.js';

// Player weapons: viewmodel (procedural, spring-animated), firing, recoil, spread, ADS, reload state machine,
// weapon switching, shells & muzzle flash. Reads game.player (contract) defensively.
//
// Viewmodel trick: the whole rig is built at real scale (metres) but parented to the camera scaled by VM_SCALE.
// A uniformly scaled model placed at a uniformly scaled distance projects identically, so it looks full size
// while physically living within ~0.25 m of the eye — it never clips into walls (player radius 0.35 m).

const VM_SCALE = 0.36;
const VM_FOV = 46, VM_FOV_ADS = 50; // vertical degrees the viewmodel is drawn with (hip / ADS)
const D2R = Math.PI / 180;

const POSE = {
  ar: {
    hip: { p: [0.13, -0.15, -0.35], r: [0.0, 0.17, -0.12] }, vmFov: 57,
    eye: 0.165,                       // reticle distance from the eye in ADS (sets the holo window size)
    sprint: { p: [0.07, -0.135, -0.3], r: [-0.32, 0.55, 0.38] },
    lower: { p: [0.02, -0.28, -0.22], r: [-0.9, 0.2, 0.3] },
  },
  smg: {
    hip: { p: [0.115, -0.14, -0.3], r: [0.0, 0.17, -0.12] }, vmFov: 57, eye: 0.2,
    sprint: { p: [0.07, -0.13, -0.27], r: [-0.32, 0.55, 0.38] }, lower: { p: [0.02, -0.28, -0.22], r: [-0.9, 0.2, 0.3] },
  },
  shotgun: {
    hip: { p: [0.122, -0.124, -0.27], r: [0.0, 0.15, -0.12] }, vmFov: 57, eye: 0.86,
    sprint: { p: [0.07, -0.135, -0.28], r: [-0.34, 0.55, 0.38] }, lower: { p: [0.02, -0.28, -0.22], r: [-0.9, 0.2, 0.3] },
  },
  sniper: {
    hip: { p: [0.13, -0.155, -0.38], r: [0.0, 0.14, -0.1] }, vmFov: 57, eye: 0.16,
    sprint: { p: [0.07, -0.135, -0.29], r: [-0.34, 0.55, 0.38] }, lower: { p: [0.02, -0.3, -0.22], r: [-0.9, 0.2, 0.3] },
  },
  lmg: {
    hip: { p: [0.13, -0.158, -0.36], r: [0.0, 0.15, -0.1] }, vmFov: 57, eye: 0.21,
    sprint: { p: [0.07, -0.15, -0.3], r: [-0.3, 0.5, 0.34] }, lower: { p: [0.02, -0.3, -0.22], r: [-0.9, 0.2, 0.3] },
  },
  revolver: {
    hip: { p: [0.075, -0.08, -0.3], r: [0.03, 0.12, -0.05] }, vmFov: 60, eye: 0.44,
    sprint: { p: [0.06, -0.12, -0.26], r: [-0.6, 0.3, 0.2] }, lower: { p: [0.03, -0.3, -0.25], r: [-1.0, 0.15, 0.2] },
  },
  pistol: {
    hip: { p: [0.075, -0.078, -0.3], r: [0.03, 0.12, -0.05] }, vmFov: 60,
    eye: 0.4,
    sprint: { p: [0.06, -0.12, -0.26], r: [-0.6, 0.3, 0.2] },
    lower: { p: [0.03, -0.3, -0.25], r: [-1.0, 0.15, 0.2] },
  },
};

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const ease5 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
const clamp = THREE.MathUtils.clamp;
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));

/** 6-channel damped spring (pos xyz + rot xyz) */
class Spring6 {
  constructor(k = 180, c = 16) { this.k = k; this.c = c; this.x = new Float32Array(6); this.v = new Float32Array(6); }
  kick(i, dv) { this.v[i] += dv; }
  update(dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
    for (let s = 0; s < n; s++) for (let i = 0; i < 6; i++) { this.v[i] += (-this.k * this.x[i] - this.c * this.v[i]) * h; this.x[i] += this.v[i] * h; }
  }
  reset() { this.x.fill(0); this.v.fill(0); }
}

/** keyframe track: keys [[t, px,py,pz, rx,ry,rz], ...] sorted; eased segments; out = Float32Array(6) */
function sampleKeys(keys, t, out) {
  if (t <= keys[0][0]) { for (let i = 0; i < 6; i++) out[i] = keys[0][i + 1]; return out; }
  for (let k = 1; k < keys.length; k++) {
    const b = keys[k];
    if (t <= b[0]) {
      const a = keys[k - 1], u = ease5((t - a[0]) / Math.max(1e-4, b[0] - a[0]));
      for (let i = 0; i < 6; i++) out[i] = a[i + 1] + (b[i + 1] - a[i + 1]) * u;
      return out;
    }
  }
  const l = keys[keys.length - 1]; for (let i = 0; i < 6; i++) out[i] = l[i + 1];
  return out;
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3(), _up = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _s = new THREE.Vector3();
const _k6 = new Float32Array(6);
const GRAB = { ar: [0, -0.085, -0.018], smg: [0, -0.08, -0.004], lmg: [-0.03, -0.055, 0.0], sniper: [0, -0.045, 0], pistol: [0, -0.085, -0.018], shotgun: [0, -0.002, 0.03], revolver: [0, 0, 0.035] };

export class WeaponSystem {
  constructor(game) {
    this.game = game;
    this.VM_SCALE = VM_SCALE;
    this.vmFov = VM_FOV;
    this.poses = POSE; // exposed for tuning/tests
    this._THREE = THREE;
    this.inventory = {};
    for (const id of ALL_WEAPONS) this.inventory[id] = { ammo: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    this.loadout = loadLoadout();     // [primary, secondary]
    this.pendingLoadout = null;
    this.index = 0;
    this.currentId = this.loadout[0];
    this.cycleT = 9;                  // pump / bolt-action cycle timer
    this.scoped = false; this.scopeSway = new THREE.Vector2(); this.breath = 1; this._breathLock = 0; this.holdingBreath = false;
    this.state = 'raise';           // idle | reload | lower | raise
    this.stateT = 0;
    this.reload = null;             // { kind, t, timings, stages:Set, committed }
    this.ads = 0;                   // eased 0..1
    this._adsT = 0;                 // linear
    this.sprint = 0;
    this.bloom = 0;
    this.spreadDeg = 0;
    this.shotIndex = 0;
    this.shotsTotal = 0;
    this._nextFire = 0;
    this._lastShotT = -1;
    this._triggerWasDown = false;
    this._aim = { fovScale: 1, sensScale: 1, moveScale: 1 };
    this._lastAim = -1;
    this.enabled = true;

    // ---- rig
    const cam = game.camera;
    this.root = new THREE.Group(); this.root.name = 'viewmodel'; this.root.scale.setScalar(VM_SCALE);
    cam.add(this.root);
    this.swayG = new THREE.Group(); this.root.add(this.swayG);
    this.gunPivot = new THREE.Group(); this.swayG.add(this.gunPivot);
    this.models = {};
    this.hands = {};
    this.armR = new Arm(this.swayG, 'R');
    this.armL = new Arm(this.swayG, 'L');
    for (const id of this.loadout) this._ensure(id);

    // springs
    this.kick = new Spring6(420, 30);       // fire kick
    this.motion = new Spring6(90, 13);      // jump/land/look impulses
    this.swayRot = new THREE.Vector2();     // look-sway lag
    this.swayPos = new THREE.Vector2();
    this.bobPhase = 0; this.bobAmp = 0;
    this._lastYaw = null; this._lastPitch = 0;
    this._lastPos = new THREE.Vector3(); this._hasLastPos = false;
    this.speed = 0;
    this.flashT = 0;
    this.boltT = 1;
    this.dryT = 1;
    this._grabOff = new THREE.Vector3(0, -0.085, -0.018);

    // fallback environment for metal reflections if the lighting system doesn't provide one
    this._fallbackEnv = null; this._envApplied = undefined;

    this._equip(this.currentId, true);
    const ev = game.events;
    ev.on('player:jump', () => { this.motion.kick(1, 0.12); this.motion.kick(3, 0.45); });
    ev.on('player:land', (e) => { const k = clamp(e?.impact ?? 0.5, 0.2, 1.5); this.motion.kick(1, -0.25 * k); this.motion.kick(3, -0.7 * k); });
    ev.on('player:respawn', () => this.resetLoadout());
    ev.on('player:mantle', () => { this.motion.kick(1, -0.2); this.motion.kick(5, 0.8); });
  }

  // ------------------------------------------------------------------ public API
  get def() { return WEAPONS[this.currentId]; }
  get ammo() { return this.inventory[this.currentId].ammo; }
  get reserve() { return this.inventory[this.currentId].reserve; }
  get reloading() { return this.state === 'reload'; }
  get weaponName() { return this.def.name; }
  /** load the real gun models, then rebuild any procedural viewmodels already created */
  async preload() {
    await loadRealGuns(this.game);
    for (const id of Object.keys(this.models)) {
      this.gunPivot.remove(this.models[id]);
      this.armR.hand.remove(this.hands[id].R); this.armL.hand.remove(this.hands[id].L);
    }
    this.models = {}; this.hands = {}; this._popMats = null;
    for (const id of this.loadout) this._ensure(id);
    this._equip(this.currentId, true);
  }
  /** build viewmodel + hands for a weapon id on first use */
  _ensure(id) {
    if (this.models[id]) return this.models[id];
    const m = createWeaponModel(this.game, id, { lod: 'view' });
    m.visible = false; this.gunPivot.add(m); this.models[id] = m;
    const ud = m.userData;
    const R = buildHand(ud.handR), L = buildHand({ ...ud.handL, mirror: true });
    R.visible = L.visible = false;
    this.armR.hand.add(R); this.armL.hand.add(L);
    this.hands[id] = { R, L };
    for (const o of [m, R, L]) o.traverse((x) => { if (x.isMesh) { x.castShadow = false; x.receiveShadow = true; x.frustumCulled = false; } });
    return m;
  }
  /**
   * Choose a loadout. immediate=true swaps now (refilled), otherwise it applies on the next respawn.
   * Persisted to localStorage. Returns the active-or-pending loadout.
   */
  setLoadout(primary, secondary, { immediate = false } = {}) {
    if (!PRIMARIES.includes(primary) || !SECONDARIES.includes(secondary)) return null;
    const l = [primary, secondary];
    saveLoadout(l);
    if (immediate) { this.pendingLoadout = null; this.loadout = l; this.resetLoadout(); }
    else this.pendingLoadout = l;
    return l;
  }
  resetLoadout() {
    if (this.pendingLoadout) { this.loadout = this.pendingLoadout; this.pendingLoadout = null; }
    for (const id of ALL_WEAPONS) this.inventory[id] = { ammo: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    this.reload = null; this.state = 'raise'; this.stateT = 0; this._adsT = 0; this.ads = 0; this.bloom = 0; this.cycleT = 9;
    for (const id of this.loadout) this._ensure(id);
    this.index = 0; this._equip(this.loadout[0], true);
  }
  giveAmmo(id = this.currentId, n = WEAPONS[id].mag * 2) { this.inventory[id].reserve += n; }
  switchTo(idOrIndex) {
    const i = typeof idOrIndex === 'number' ? idOrIndex : this.loadout.indexOf(idOrIndex);
    if (i < 0 || i >= this.loadout.length) return false;
    if (this.loadout[i] === this.currentId && this.state !== 'lower') return false;
    if (this.state === 'reload') this._cancelReload();
    this._pending = i;
    if (this.state !== 'lower') { this.state = 'lower'; this.stateT = 0; }
    return true;
  }
  startReload() {
    const inv = this.inventory[this.currentId], d = this.def;
    if (this.state !== 'idle' || inv.ammo >= d.mag || inv.reserve <= 0) return false;
    const kind = inv.ammo === 0 ? 'empty' : 'tactical';
    this.reload = { kind, t: 0, tm: d.reload[kind], stages: new Set(), committed: false, style: d.style, phase: 'start', shellT: 0, endT: 0 };
    this.state = 'reload'; this.stateT = 0;
    this.cycleT = 9;
    if (d.style !== 'shell') this._buildReloadKeys();
    this.game.events.emit('weapon:reload', { stage: 'start', weaponId: this.currentId, ownerTag: 'player', kind });
    return true;
  }

  // ------------------------------------------------------------------ internals
  _equip(id, instant = false) {
    this._ensure(id);
    this.currentId = id; this.index = this.loadout.indexOf(id);
    for (const k in this.models) this.models[k].visible = k === id;
    for (const k in this.hands) { this.hands[k].R.visible = this.hands[k].L.visible = k === id; }
    const m = this.models[id];
    this._resetMag(m);
    this._grabOff.set(...(GRAB[id] ?? GRAB.ar));
    this.cycleT = 9;
    this.state = 'raise'; this.stateT = instant ? 0 : 0;
    this.shotIndex = 0; this.bloom = 0;
    this._nextFire = this.game.time;
  }

  _cancelReload() {
    if (!this.reload) return;
    this.game.events.emit('weapon:reload', { stage: 'cancel', weaponId: this.currentId, ownerTag: 'player' });
    this.reload = null; this.state = 'idle';
    this._resetMag(this.models[this.currentId]);
  }
  _resetMag(m) {
    const ud = m.userData;
    ud.mag.position.copy(ud.magWell); ud.mag.rotation.set(0, 0, 0);
    ud.mag.visible = !(this.currentIdOf(m) === 'shotgun' || this.currentIdOf(m) === 'revolver');
    if (ud.cyl) ud.cyl.rotation.z = 0;
  }
  currentIdOf(m) { return m.userData.id; }

  _buildReloadKeys() {
    const r = this.reload, tm = r.tm, isAR = this.def.slot === 0, D = tm.duration, M1 = tm.magout, M2 = tm.magin, id = this.currentId;
    const B = tm.bolt ?? M2;
    // gun offset keys [t, px,py,pz, rx,ry,rz] — raise + tilt the magwell into view (roll <= 25 deg)
    const roll = isAR ? -0.3 : -0.22, tilt = isAR ? 0.2 : 0.26, lx = isAR ? -0.07 : -0.05, ly = isAR ? 0.095 : 0.07;
    const keys = [
      [0, 0, 0, 0, 0, 0, 0],
      [M1 * 0.85, lx, ly, 0.01, tilt, 0.1, roll],
      [M1 + 0.06, lx + 0.004, ly + 0.012, 0.01, tilt + 0.06, 0.1, roll - 0.04],   // tug as the mag leaves
      [M1 + 0.3, lx, ly, 0.012, tilt, 0.08, roll * 0.95],
      [M2 - 0.14, lx - 0.004, ly - 0.004, 0.01, tilt - 0.02, 0.12, roll],
      [M2, lx, ly + 0.016, 0.012, tilt + 0.09, 0.1, roll - 0.06],                 // seat push
      [M2 + 0.14, lx, ly, 0.012, tilt - 0.02, 0.1, roll],                         // settle
    ];
    if (r.kind === 'empty') keys.push(
      [B - 0.16, lx * 0.6, ly * 0.6, 0.01, tilt * 0.4, 0.14, roll * 0.5],
      [B, lx * 0.6, ly * 0.5, 0.022, tilt * 0.2, 0.15, roll * 0.45],              // bolt release snap
      [B + 0.1, lx * 0.5, ly * 0.5, 0.012, tilt * 0.35, 0.14, roll * 0.45]);
    keys.push([D - 0.02, 0, 0, 0, 0, 0, 0], [D + 1, 0, 0, 0, 0, 0, 0]);
    keys.sort((a, b) => a[0] - b[0]);
    r.keys = keys;
    // mag path (gun space offsets from magwell)
    r.magKeys = [
      [0, 0, 0, 0, 0, 0, 0],
      [M1 - 0.03, 0, 0, 0, 0, 0, 0],
      [M1 + 0.1, 0.0, -0.085, -0.01, -0.12, 0, 0.04],        // pulled straight out, still in view
      [M1 + 0.34, -0.06, -0.34, 0.1, -0.7, 0.3, 0.45],        // swept down out of frame
      [M2 - 0.36, -0.06, -0.34, 0.1, -0.7, 0.3, 0.45],        // (fresh mag from pouch)
      [M2 - 0.17, -0.004, -0.1, -0.012, -0.16, 0, 0.06],      // fresh mag comes up into view
      [M2 - 0.06, 0, -0.022, -0.002, -0.04, 0, 0.01],         // lined up under the magwell
      [M2, 0, 0, 0, 0, 0, 0],                                  // seated
      [D + 1, 0, 0, 0, 0, 0, 0],
    ];
    if (id === 'lmg') { // box swap: heavier, slower, box drops low
      for (const k of r.magKeys) { k[1] *= 1.4; k[2] *= 1.1; }
    }
    if (id === 'revolver') { // cylinder out, tip muzzle up, speedloader in, flick closed
      r.keys = [[0, 0, 0, 0, 0, 0, 0], [0.4, -0.04, 0.03, -0.06, 0.35, 0.2, 0.3], [M1 + 0.08, -0.04, 0.04, -0.06, 0.5, 0.2, 0.25],
        [M1 + 0.3, -0.04, 0.03, -0.06, 0.08, 0.25, 0.3], [M2 + 0.1, -0.04, 0.035, -0.06, 0.1, 0.25, 0.25], [M2 + 0.3, -0.03, 0.04, 0, 0.05, 0.15, -0.1], [D - 0.02, 0, 0, 0, 0, 0, 0], [D + 1, 0, 0, 0, 0, 0, 0]];
      r.magKeys = [[0, -0.05, -0.25, 0.1, -0.5, 0, 0], [M1 + 0.1, -0.05, -0.25, 0.1, -0.5, 0, 0], [M2 - 0.3, -0.004, -0.004, 0.06, 0, 0, 0],
        [M2 - 0.05, 0, 0, 0.012, 0, 0, 0], [M2, 0, 0, 0, 0, 0, 0], [D + 1, 0, 0, 0, 0, 0, 0]];
      r.swing = [[0, 0], [0.28, 0], [0.45, 1.25], [M2 + 0.15, 1.25], [M2 + 0.3, 0], [D + 1, 0]];
    }
    // left hand: 0 = guard, 1 = on mag (it carries the mag out of frame and back)
    r.handKeys = [[0, 0], [M1 - 0.18, 1], [M2 + 0.1, 1], [Math.min(D - 0.04, M2 + 0.45), 0]];
    // right hand: bolt-release tap on empty reloads (0 = grip, 1 = thumb on bolt catch)
    r.rKeys = r.kind === 'empty' ? [[0, 0], [B - 0.2, 0], [B - 0.04, 1], [B + 0.08, 1], [B + 0.3, 0]] : [[0, 0]];
  }

  _shellReload(dt, sprinting, alive, firePressed) {
    const r = this.reload, d = this.def, RL = d.reload, inv = this.inventory[this.currentId], ev = this.game.events, id = this.currentId;
    r.t += dt;
    if (!alive || sprinting) { this._cancelReload(); return; }
    if (firePressed && inv.ammo > 0 && (r.phase === 'load' || r.phase === 'start')) { // interrupt by firing
      if (r.kind === 'empty' && !r.pumped) { r.phase = 'pump'; r.pumpT = 0; } else { r.phase = 'end'; r.endT = 0; r.endDur = 0.1; }
      this._queuedShot = true;
    }
    if (r.phase === 'start' && r.t >= RL.start) { r.phase = 'load'; r.shellT = 0; r.inserted = false; }
    if (r.phase === 'load') {
      r.shellT += dt;
      if (!r.inserted && r.shellT >= RL.insertAt) {
        inv.ammo++; inv.reserve--; r.inserted = true; r.loaded = (r.loaded ?? 0) + 1;
        this.kick.kick(1, 0.12); this.kick.kick(3, 0.3);
        ev.emit('weapon:reload', { stage: 'magin', weaponId: id, ownerTag: 'player', shell: true });
      }
      if (r.shellT >= RL.perShell) {
        r.shellT = 0; r.inserted = false;
        if (inv.ammo >= d.mag || inv.reserve <= 0) {
          if (r.kind === 'empty') { r.phase = 'pump'; r.pumpT = 0; } else { r.phase = 'end'; r.endT = 0; r.endDur = 0.28; }
        }
      }
    }
    if (r.phase === 'pump') {
      if (!r.pumped) { r.pumped = true; ev.emit('weapon:reload', { stage: 'bolt', weaponId: id, ownerTag: 'player' }); ev.emit('weapon:pump', { weaponId: id, ownerTag: 'player' }); }
      r.pumpT += dt;
      if (r.pumpT >= RL.pump) { r.phase = 'end'; r.endT = 0; r.endDur = this._queuedShot ? 0.05 : 0.25; }
    }
    if (r.phase === 'end') {
      r.endT += dt;
      if (r.endT >= r.endDur) {
        ev.emit('weapon:reload', { stage: 'end', weaponId: id, ownerTag: 'player' });
        this.reload = null; this.state = 'idle'; this._resetMag(this.models[id]);
      }
    }
  }

  _scope(dt, input, alive) {
    const d = this.def, t = this.game.time;
    this.scoped = !!d.scope && this.ads > 0.86 && alive && this.state !== 'lower';
    const shift = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    if (this.scoped && shift && this.breath > 0 && this._breathLock <= 0) {
      this.holdingBreath = true; this.breath -= dt / 4;
      if (this.breath <= 0) { this.breath = 0; this._breathLock = 1.6; }
    } else {
      this.holdingBreath = false; this._breathLock -= dt;
      this.breath = Math.min(1, this.breath + dt / 3);
    }
    const amp = (this.holdingBreath ? 0.1 : this._breathLock > 0 ? 2.2 : 1) * 0.0042 * (1 + Math.min(1, this.speed / 3));
    this.scopeSway.x = damp(this.scopeSway.x, Math.sin(t * 0.83) * amp + Math.sin(t * 2.1) * amp * 0.15, 6, dt);
    this.scopeSway.y = damp(this.scopeSway.y, Math.sin(t * 1.31 + 1) * amp * 0.7, 6, dt);
  }

  _handBlend(t, k = this.reload.handKeys) {
    if (t <= k[0][0]) return [k[0][1], k[0][1], 0];
    for (let i = 1; i < k.length; i++) if (t <= k[i][0]) return [k[i - 1][1], k[i][1], ease5((t - k[i - 1][0]) / Math.max(1e-4, k[i][0] - k[i - 1][0]))];
    const l = k[k.length - 1][1]; return [l, l, 0];
  }

  _stage(name) {
    const r = this.reload;
    if (r.stages.has(name)) return;
    r.stages.add(name);
    if (name === 'magin' && !r.committed) {
      const inv = this.inventory[this.currentId], need = this.def.mag - inv.ammo, take = Math.min(need, inv.reserve);
      inv.ammo += take; inv.reserve -= take; r.committed = true;
    }
    if (name === 'magout') { this.kick.kick(1, -0.12); this.kick.kick(3, -0.25); }
    if (name === 'magin') { this.kick.kick(1, 0.22); this.kick.kick(3, 0.45); this.kick.kick(5, -0.3); }
    if (name === 'bolt') { this.kick.kick(2, 0.5); this.kick.kick(3, 0.5); if (this.def.action === 'boltAction') this.cycleT = 0.12; }
    if (name === 'magout' && this.currentId === 'revolver') { // dump six empties from the swung-out cylinder
      const fx = this.game.ballistics?.fx, ud = this.models.revolver.userData;
      if (fx) for (let i = 0; i < 6; i++) {
        const pos = this._realScale(ud.cyl.userData.drum, _v2.set(0, 0, 0));
        _v.set((Math.random() - 0.5) * 0.6, -1.5 - Math.random(), (Math.random() - 0.5) * 0.6).add(this._playerVel);
        fx.ejectShell(pos, _v, 0.5);
      }
    }
    this.game.events.emit('weapon:reload', { stage: name, weaponId: this.currentId, ownerTag: 'player' });
  }

  _ensureEnv() {
    const env = this.game.scene.environment;
    if (env) { if (this._envApplied !== env) { setWeaponEnv(env); setArmEnv(env); this._envApplied = env; } return; }
    if (!this._fallbackEnv) this._fallbackEnv = makeFallbackEnv(this.game.renderer);
    if (this._envApplied !== this._fallbackEnv) { setWeaponEnv(this._fallbackEnv); setArmEnv(this._fallbackEnv); this._envApplied = this._fallbackEnv; }
  }

  _fire(now) {
    const game = this.game, d = this.def, inv = this.inventory[this.currentId], cam = game.camera;
    inv.ammo--;
    this.shotsTotal++;
    const i = this.shotIndex++;
    // direction with spread cone
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    _rt.set(e[0], e[1], e[2]); _up.set(e[4], e[5], e[6]); _fw.set(-e[8], -e[9], -e[10]);
    const eye = _v2.setFromMatrixPosition(cam.matrixWorld);
    const model = this.models[this.currentId];
    const muzzleW = this._realScale(model.userData.muzzle, _v3);
    const pellets = d.pellets ?? 1;
    const sx = this.scoped ? this.scopeSway.x : 0, sy = this.scoped ? this.scopeSway.y : 0;
    this.lastPellets = pellets;
    for (let p = 0; p < pellets; p++) {
      // pellets: uniform disc with a denser core (CoD-like fixed-ish pattern)
      const half = (pellets > 1 ? THREE.MathUtils.lerp(d.pelletSpread, d.pelletSpreadAds, this.ads) * (p === 0 ? 0.15 : 1) : this.spreadDeg) * D2R;
      const rr = half * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      const dir = _v.copy(_fw).addScaledVector(_rt, Math.tan(rr * Math.cos(a) + sx)).addScaledVector(_up, Math.tan(rr * Math.sin(a) + sy)).normalize();
      const tracer = d.tracerEvery > 0 && this.shotsTotal % d.tracerEvery === 0 && p === 0;
      game.ballistics?.fire({
        origin: eye, dir, speed: d.speed, damage: d.damage, falloff: d.falloff, gravityScale: d.gravityScale,
        owner: game.player, ownerTag: 'player', weaponId: d.id, excludeCollider: game.player?.collider, tracer, visualOrigin: muzzleW,
      });
    }
    // recoil (camera) — fixed pattern + small noise; ADS reduces
    const pat = d.recoil[Math.min(i, d.recoil.length - 1)];
    const mult = THREE.MathUtils.lerp(d.hipRecoilMult, d.adsRecoilMult, this.ads) * (i === 0 ? d.firstShotMult : 1) * (game.player?.state?.crouching ? 0.85 : 1);
    game.player?.addRecoil?.(pat[0] * mult, pat[1] * mult + (Math.random() - 0.5) * 0.0015 * mult);
    // visual kick
    const k = d.kick, km = THREE.MathUtils.lerp(1, k.adsMult, this.ads);
    const I = 41; // impulse -> peak displacement factor for the kick spring
    this.kick.kick(2, k.z * I * km);                                    // back
    this.kick.kick(1, k.z * 0.2 * I * km);                              // up
    this.kick.kick(3, k.rotX * I * km);                                 // muzzle climb
    this.kick.kick(4, (Math.random() - 0.5) * k.rotRand * I * km);      // yaw jitter
    this.kick.kick(5, (Math.random() - 0.5) * k.rotRand * 1.6 * I * km); // roll jitter
    this.bloom = Math.min(d.hipSpreadMax, this.bloom + d.bloomPerShot);
    game.player?.shake?.({ ar: 0.05, smg: 0.035, lmg: 0.06, shotgun: 0.16, sniper: 0.14, revolver: 0.12 }[d.id] ?? 0.08, 0.07);
    // flash
    this.flashT = 0.034;
    const fl = model.userData.flash;
    fl.visible = true; fl.rotation.z = Math.random() * Math.PI * 2;
    const fs = (0.85 + Math.random() * 0.3) * (1 - this.ads * 0.35);
    fl.scale.set(fs, fs, 0.8 + Math.random() * 0.35);
    fl.userData.front.scale.setScalar(0.7 + Math.random() * 0.6);
    this.boltT = 0;
    // shell (pump / bolt-action eject during their cycle; revolvers keep their brass)
    if (d.action === 'bolt' || d.action === 'slide') this._eject();
    if (d.action === 'pump' || d.action === 'boltAction') this.cycleT = 0;
    if (d.action === 'revolver') this._drumTarget = (this._drumTarget ?? 0) + Math.PI / 3;
    game.events.emit('weapon:fire', { pos: muzzleW.clone().addScaledVector(_fw, 0.6), muzzle: muzzleW.clone(), dir: _fw.clone(), weaponId: d.id, ownerTag: 'player', owner: game.player, suppressed: false });
    this._lastShotT = now;
    this.heat = Math.min(1, (this.heat ?? 0) + 0.08);
    this._smokeAcc = 0;
  }

  _eject(n = 1) {
    const d = this.def, model = this.models[this.currentId], game = this.game;
    if (!d.eject) return;
    const e = game.camera.matrixWorld.elements;
    _rt.set(e[0], e[1], e[2]); _up.set(e[4], e[5], e[6]); _fw.set(-e[8], -e[9], -e[10]);
    for (let i = 0; i < n; i++) {
      const port = this._realScale(model.userData.port, _v2.set(0, 0, 0));
      port.addScaledVector(_rt, 0.05).addScaledVector(_fw, 0.05);
      _v.copy(_rt).multiplyScalar(3.2 + Math.random() * 1.3).addScaledVector(_up, 1.2 + Math.random() * 0.8).addScaledVector(_fw, 0.5 + Math.random() * 0.6).add(this._playerVel);
      game.ballistics?.fx?.ejectShell(port, _v, d.eject);
    }
  }

  /** muzzle flash light pop on viewmodel (emissive, no extra lights) + lingering barrel smoke wisps */
  _muzzleFx(dt) {
    const k = Math.max(0, this.flashT / 0.034);
    if (k !== this._popK) {
      this._popK = k;
      this._popMats ??= [...Object.values(weaponMaterials()), armMaterials().glove, armMaterials().pad].filter((m) => m.emissive && !m.isMeshBasicMaterial);
      for (const m of this._popMats) { m.emissive.setRGB(1, 0.55, 0.22); m.emissiveIntensity = k * 0.07; }
    }
    this.heat = Math.max(0, (this.heat ?? 0) - dt * 0.18);
    const fx = this.game.ballistics?.fx;
    if (!fx || this.heat < 0.05) return;
    this._smokeAcc = (this._smokeAcc ?? 0) + dt;
    const rate = this.game.time - this._lastShotT < 0.15 ? 0.09 : 0.16;
    if (this._smokeAcc < rate) return;
    this._smokeAcc = 0;
    const m = this._realScale(this.models[this.currentId].userData.muzzle, _v3);
    const pv = this._playerVel ?? _v.set(0, 0, 0);
    const R = Math.random, h = this.heat;
    fx.alpha.spawn(m.x, m.y, m.z, pv.x * 0.6 + (R() - 0.5) * 0.08, 0.18 + R() * 0.12, pv.z * 0.6 + (R() - 0.5) * 0.08,
      1.4 + R() * 0.8, 0.03, 0.22 + h * 0.15, 0.78, 0.77, 0.75, 0.1 + h * 0.18, 0, -0.15, 1.2, 0, (R() - 0.5) * 0.8);
  }

  /** world position of a viewmodel-space object, mapped back to real (unscaled) distance from the eye */
  _realScale(obj, out) {
    obj.getWorldPosition(out);
    _s.setFromMatrixPosition(this.game.camera.matrixWorld);
    return out.sub(_s).divideScalar(VM_SCALE).add(_s);
  }

  update(dt) {
    const game = this.game, input = game.input, player = game.player, d = this.def, inv = this.inventory[this.currentId];
    if (!this.enabled) return;
    this._ensureEnv();
    const now = game.time;
    const alive = player?.alive ?? true;
    this.root.visible = alive && !this.scoped;

    // ---- player kinematics (own estimate, robust to stubs/teleports)
    const pos = player?.position;
    this._playerVel ??= new THREE.Vector3();
    if (player?.velocity) this._playerVel.copy(player.velocity);
    else if (pos && this._hasLastPos && dt > 0) this._playerVel.subVectors(pos, this._lastPos).divideScalar(dt);
    if (this._playerVel.lengthSq() > 400) this._playerVel.set(0, 0, 0);
    if (pos) { this._lastPos.copy(pos); this._hasLastPos = true; }
    const hs = Math.hypot(this._playerVel.x, this._playerVel.z);
    this.speed = damp(this.speed, hs, 10, dt);
    const st = player?.state ?? {};
    const grounded = st.grounded ?? true;
    const sprinting = !!st.sprinting && alive;

    // ---- input: switching
    if (alive) {
      const wheel = input.takeWheel?.() ?? 0;
      if (input.wasPressed('Digit1')) this.switchTo(0);
      if (input.wasPressed('Digit2')) this.switchTo(1);
      if (wheel) this.switchTo((this.index + 1) % this.loadout.length);
      if (input.wasPressed('KeyR')) this.startReload();
    }

    // ---- state machine
    this.stateT += dt;
    if (this.state === 'lower' && this.stateT >= d.lowerTime) {
      const next = this.loadout[this._pending ?? ((this.index + 1) % this.loadout.length)];
      this._pending = null;
      this._equip(next);
      this.state = 'raise'; this.stateT = 0;
      game.events.emit('weapon:switch', { weaponId: next });
    } else if (this.state === 'raise' && this.stateT >= this.def.raiseTime) { this.state = 'idle'; this.stateT = 0; }
    if (this.state === 'reload' && this.reload.style === 'shell') this._shellReload(dt, sprinting, alive, input.mousePressed(0) || (input.mouse(0) && !this._triggerWasDown));
    else if (this.state === 'reload') {
      const r = this.reload; r.t += dt;
      if (sprinting || !alive) this._cancelReload();
      else {
        if (r.t >= r.tm.magout) this._stage('magout');
        if (r.t >= r.tm.magin) this._stage('magin');
        if (r.tm.bolt && r.t >= r.tm.bolt) this._stage('bolt');
        if (r.t >= r.tm.duration) { this._stage('end'); this.reload = null; this.state = 'idle'; }
      }
    }

    // ---- ADS & sprint blend
    const def = this.def;
    const adsWanted = alive && input.mouse(2) && !sprinting && this.state !== 'lower' && (this.state !== 'raise' || this.stateT > def.raiseTime * 0.4);
    const prevAdsOn = this._adsOn;
    this._adsT = clamp(this._adsT + (adsWanted ? 1 : -1) * dt / def.adsTime, 0, 1);
    this.ads = ease(this._adsT);
    this._adsOn = adsWanted;
    if (prevAdsOn !== undefined && prevAdsOn !== adsWanted) game.events.emit('weapon:ads', { weaponId: def.id, on: adsWanted });
    this.sprint = clamp(this.sprint + (sprinting ? 1 : -1) * dt / (sprinting ? 0.2 : def.sprintOutTime), 0, 1);
    const aimMove = THREE.MathUtils.lerp(1, def.adsMove, this.ads);
    const aimF = THREE.MathUtils.lerp(1, def.adsFov, this.ads), aimS = THREE.MathUtils.lerp(1, def.adsSens, this.ads);
    if (Math.abs(aimF - this._lastAim) > 1e-4) {
      this._aim.fovScale = aimF; this._aim.sensScale = aimS; this._aim.moveScale = aimMove;
      player?.setAimState?.(this._aim);
      this._lastAim = aimF;
    }

    // ---- spread
    this.bloom = Math.max(0, this.bloom - d.bloomDecay * dt * (this.bloom > 0 ? 1 : 0));
    let hip = d.hipSpread + this.bloom + d.moveSpread * clamp(this.speed / 5, 0, 1.2) + (grounded ? 0 : d.airSpread);
    if (st.crouching) hip *= d.crouchMult;
    hip = Math.min(hip, d.hipSpreadMax + (grounded ? 0 : d.airSpread));
    this.spreadDeg = THREE.MathUtils.lerp(hip, d.adsSpread + (grounded ? 0 : d.airSpread * 0.3), this.ads);

    // ---- firing
    // pump / bolt-action cycle
    const cyc = d.cycle ?? 0;
    if (cyc && this.cycleT < cyc) {
      const prev = this.cycleT; this.cycleT += dt;
      const ev = d.action === 'pump' ? 'weapon:pump' : 'weapon:bolt';
      const tEv = d.action === 'pump' ? 0.1 : 0.22, tEj = d.action === 'pump' ? 0.27 : 0.5;
      if (prev < tEv && this.cycleT >= tEv) game.events.emit(ev, { weaponId: d.id, ownerTag: 'player' });
      if (prev < tEj && this.cycleT >= tEj) this._eject();
    }
    this._scope(dt, input, alive);
    const canFire = alive && (player?.canFire?.() ?? true) && this.state === 'idle' && this.sprint < 0.35 && (!cyc || this.cycleT >= cyc);
    const trig = alive && input.mouse(0);
    const pressed = trig && !this._triggerWasDown;
    this._triggerWasDown = trig;
    const interval = 60 / d.rpm;
    if (!trig && now - this._lastShotT > 0.22) this.shotIndex = 0;
    if (canFire && trig) {
      if (this._nextFire < now - interval) this._nextFire = now - 1e-6; // don't bank shots while idle
      if (inv.ammo <= 0) {
        if (!pressed && inv.reserve > 0 && now - this._lastShotT > 0.12) this.startReload();
        else if (pressed) {
          game.events.emit('weapon:dryfire', { weaponId: d.id });
          this.dryT = 0; this.kick.kick(2, 0.12); this.kick.kick(3, -0.1);
          if (inv.reserve > 0) this.startReload();
        }
      } else if (d.auto) {
        let guard = 0;
        while (this._nextFire <= now && inv.ammo > 0 && guard++ < 4) { this._fire(now); this._nextFire += interval; }
      } else if ((pressed || this._queuedShot) && this._nextFire <= now) {
        this._fire(now); this._nextFire = now + interval; this._queuedShot = false;
      }
    } else if (pressed && this.state === 'idle' && inv.ammo <= 0 && alive) {
      game.events.emit('weapon:dryfire', { weaponId: d.id });
    }

    this._animate(dt, sprinting, grounded);
    this._muzzleFx(dt);
  }

  _animate(dt, sprinting, grounded) {
    const game = this.game, player = game.player, id = this.currentId, P = POSE[id], model = this.models[id], ud = model.userData;
    const t = game.time;
    // look sway from yaw/pitch deltas
    const yaw = player?.yaw ?? 0, pitch = player?.pitch ?? 0;
    if (this._lastYaw === null) { this._lastYaw = yaw; this._lastPitch = pitch; }
    let dy = yaw - this._lastYaw; if (dy > Math.PI) dy -= Math.PI * 2; if (dy < -Math.PI) dy += Math.PI * 2;
    const dp = pitch - this._lastPitch;
    this._lastYaw = yaw; this._lastPitch = pitch;
    const adsK = 1 - this.ads * 0.82;
    const lim = 0.09;
    const tyaw = clamp(dy * 2.2, -lim, lim) * adsK, tp = clamp(dp * 2.2, -lim, lim) * adsK;
    this.swayRot.x = damp(this.swayRot.x, tp, 14, dt);
    this.swayRot.y = damp(this.swayRot.y, tyaw, 14, dt);
    this.swayPos.x = damp(this.swayPos.x, -tyaw * 0.12, 9, dt);
    this.swayPos.y = damp(this.swayPos.y, -tp * 0.12, 9, dt);
    // springs
    this.kick.update(dt); this.motion.update(dt);
    // bob
    const moving = grounded ? clamp(this.speed / 4.5, 0, 1.6) : 0;
    this.bobAmp = damp(this.bobAmp, moving, 8, dt);
    this.bobPhase += dt * (5.2 + this.speed * 1.15) * (grounded ? 1 : 0.2);
    const bobK = this.bobAmp * (1 - this.ads * 0.88) * (1 + this.sprint * 1.2);
    const bx = Math.sin(this.bobPhase) * 0.0085 * bobK, by = -Math.abs(Math.cos(this.bobPhase)) * 0.009 * bobK + 0.0045 * bobK;
    const broll = Math.sin(this.bobPhase) * 0.035 * bobK;
    // breathing
    const br = (1 - this.ads * 0.6) * (1 - this.bobAmp * 0.6);
    const bry = Math.sin(t * 1.7) * 0.0013 * br, brx = Math.sin(t * 0.9) * 0.0008 * br, brr = Math.sin(t * 1.1) * 0.006 * br;

    // base pose: hip <-> ads, then sprint, then lower/raise
    const a = this.ads;
    const sight = ud.sight;
    const ax = -sight.x, ay = -sight.y, az = -(ud.eye ?? P.eye) - sight.z;
    let px = THREE.MathUtils.lerp(P.hip.p[0], ax, a), py = THREE.MathUtils.lerp(P.hip.p[1], ay, a), pz = THREE.MathUtils.lerp(P.hip.p[2], az, a);
    let rx = P.hip.r[0] * (1 - a), ry = P.hip.r[1] * (1 - a), rz = P.hip.r[2] * (1 - a);
    // crouch: slight cant
    const crouch = player?.state?.crouching ? 1 : 0;
    this._crouch = damp(this._crouch ?? 0, crouch, 8, dt);
    rz += 0.06 * this._crouch * (1 - a); py -= 0.006 * this._crouch * (1 - a);
    const s = ease(this.sprint);
    px += (P.sprint.p[0] - px) * s; py += (P.sprint.p[1] - py) * s; pz += (P.sprint.p[2] - pz) * s;
    rx += (P.sprint.r[0] - rx) * s; ry += (P.sprint.r[1] - ry) * s; rz += (P.sprint.r[2] - rz) * s;
    let low = 0;
    if (this.state === 'lower') low = ease(this.stateT / this.def.lowerTime);
    else if (this.state === 'raise') low = 1 - ease5(this.stateT / this.def.raiseTime);
    px += (P.lower.p[0] - px) * low; py += (P.lower.p[1] - py) * low; pz += (P.lower.p[2] - pz) * low;
    rx += (P.lower.r[0] - rx) * low; ry += (P.lower.r[1] - ry) * low; rz += (P.lower.r[2] - rz) * low;
    // reload offsets
    if (this.state === 'reload' && this.reload && this.reload.style === 'shell') {
      const r = this.reload, RL = this.def.reload;
      const bl = r.phase === 'start' ? ease(r.t / RL.start) : r.phase === 'end' ? 1 - ease(r.endT / r.endDur) : 1;
      const rk = (1 - a * 0.5) * bl;
      px += -0.045 * rk; py += 0.075 * rk; rx += 0.16 * rk; ry += 0.12 * rk; rz += -0.38 * rk;
    } else if (this.state === 'reload' && this.reload) {
      sampleKeys(this.reload.keys, this.reload.t, _k6);
      const rk = 1 - a * 0.5;
      px += _k6[0] * rk * 0.7; py += _k6[1] * rk * 1.2; pz += _k6[2] * rk; _k6[5] = Math.max(_k6[5], -0.44); rx += _k6[3] * rk; ry += _k6[4] * rk; rz += _k6[5] * rk;
    }
    // dry fire twitch
    if (this.dryT < 1) { this.dryT += dt * 6; }
    // compose sway group (sway/bob/breath/motion), gun pivot (pose + kick)
    const K = this.kick.x, M = this.motion.x;
    this.swayG.position.set(bx + this.swayPos.x + brx + M[0], by + this.swayPos.y + bry + M[1], M[2]);
    this.swayG.rotation.set(this.swayRot.x + M[3], this.swayRot.y + M[4], broll + brr + M[5] - this.swayRot.y * 0.6);
    this.gunPivot.position.set(px + K[0], py + K[1], pz + K[2]);
    this.gunPivot.rotation.set(rx + K[3], ry + K[4], rz + K[5]);

    // bolt / slide cycle
    const interval = 60 / this.def.rpm;
    this.boltT = Math.min(1, this.boltT + dt / Math.max(0.05, interval * 0.9));
    const cyc = this.boltT < 1 ? Math.sin(this.boltT * Math.PI) : 0;
    const inv = this.inventory[id];
    const r = this.reload;
    let locked = inv.ammo === 0 && !(r && r.stages.has('bolt'));
    if (r && r.kind === 'empty' && !r.stages.has('bolt')) locked = true;
    if (r && r.kind === 'tactical') locked = false;
    const act = this.def.action, base = ud.bolt.userData.base;
    const smooth = (x, a0, a1) => ease((x - a0) / (a1 - a0));
    if (act === 'bolt' || act === 'slide') {
      const travel = id === 'pistol' ? 0.03 : 0.032;
      ud.bolt.position.z = base.z + (locked ? travel : cyc * travel);
    } else if (act === 'pump') {
      const pc = r?.style === 'shell' && r.phase === 'pump' ? r.pumpT * (this.def.cycle / this.def.reload.pump) : this.cycleT;
      const back = smooth(pc, 0.08, 0.27) - smooth(pc, 0.29, 0.47);
      ud.bolt.position.z = base.z + back * 0.085;
    } else if (act === 'boltAction') {
      const c = this.cycleT;
      ud.bolt.rotation.z = (smooth(c, 0.14, 0.28) - smooth(c, 0.72, 0.86)) * 1.15;
      ud.bolt.position.z = base.z + (smooth(c, 0.3, 0.47) - smooth(c, 0.54, 0.7)) * 0.095;
    } else if (act === 'revolver') {
      ud.bolt.rotation.x = -0.55 * cyc;
      const drum = ud.cyl.userData.drum;
      drum.rotation.z = damp(drum.rotation.z, this._drumTarget ?? 0, 22, dt);
      let sw = 0;
      if (r?.swing) { sw = 0; const k = r.swing; for (let i = 1; i < k.length; i++) if (r.t <= k[i][0]) { sw = k[i - 1][1] + (k[i][1] - k[i - 1][1]) * ease5((r.t - k[i - 1][0]) / (k[i][0] - k[i - 1][0])); break; } }
      ud.cyl.rotation.z = sw;
    }
    if (ud.adsFade) { const op = a >= 0.5 ? 0 : 1 - ease(a / 0.5); if (ud._fadeOp !== op) { ud._fadeOp = op; ud.adsFade.traverse((o) => { if (o.isMesh) { o.material.opacity = op; o.visible = op > 0.001; } }); } }
    // muzzle flash timer
    if (this.flashT > 0) { this.flashT -= dt; if (this.flashT <= 0) ud.flash.visible = false; }

    // mag + hands
    const mag = ud.mag;
    let hb = [0, 0, 0];
    if (this.state === 'reload' && r && r.style === 'shell') {
      const RL = this.def.reload, u = r.phase === 'load' ? r.shellT / RL.perShell : 0;
      const k0 = ease(u / 0.45), k1 = ease((u - 0.45) / 0.17);
      mag.position.set(ud.magWell.x - 0.06 * (1 - k0), ud.magWell.y - 0.2 * (1 - k0) + 0.022 * k1, ud.magWell.z + 0.07 * (1 - k0) + 0.03 * k0 - 0.05 * k1);
      mag.rotation.set(-0.6 * (1 - k0), 0, 0.4 * (1 - k0));
      mag.visible = r.phase === 'load' && u < 0.62;
      const into = r.phase === 'start' ? ease(r.t / RL.start) : r.phase === 'load' ? 1 : r.phase === 'pump' ? 1 - ease(r.pumpT / 0.15) : 0;
      hb = [0, 1, into];
    } else if (this.state === 'reload' && r) {
      sampleKeys(r.magKeys, r.t, _k6);
      mag.position.set(ud.magWell.x + _k6[0], ud.magWell.y + _k6[1], ud.magWell.z + _k6[2]);
      mag.rotation.set(_k6[3], _k6[4], _k6[5]);
      if (id === 'revolver') mag.visible = r.t > r.tm.magout + 0.08 && r.t < r.tm.magin + 0.15;
      hb = this._handBlend(r.t);
    } else { mag.position.copy(ud.magWell); mag.rotation.set(0, 0, 0); }
    // viewmodel FOV emulation: scaling camera-space x/y == rendering the viewmodel with its own (narrower) FOV.
    // Points on the view axis stay put, so the ADS sight alignment is unaffected.
    const camHalf = Math.tan((game.camera.fov * Math.PI) / 360);
    const vmHalf = Math.tan((THREE.MathUtils.lerp(P.vmFov ?? this.vmFov, VM_FOV_ADS, a) * Math.PI) / 360);
    const kf = camHalf / vmHalf;
    this.root.scale.set(VM_SCALE * kf, VM_SCALE * kf, VM_SCALE);
    if (this.debugView) { // inspection camera for renders/tests: { p:[x,y,z], rx, ry, s, zero }
      const dv = this.debugView;
      this.root.scale.setScalar(dv.s ?? 1); this.root.rotation.set(dv.rx ?? 0, dv.ry ?? 0, 0, 'YXZ'); this.root.position.set(...(dv.p ?? [0, 0, 0]));
      if (dv.zero) { this.gunPivot.position.set(0, 0, 0); this.gunPivot.rotation.set(0, 0, 0); this.swayG.position.set(0, 0, 0); this.swayG.rotation.set(0, 0, 0); }
    }
    // world matrices
    this.root.updateMatrixWorld(true);
    _m.copy(this.swayG.matrixWorld).invert();
    // right hand on grip
    let rb = 0;
    if (this.state === 'reload' && r?.rKeys) { const h = this._handBlend(r.t, r.rKeys); rb = h[0] + (h[1] - h[0]) * h[2]; }
    if (this.def.action === 'boltAction' && this.cycleT < this.def.cycle) rb = smooth(this.cycleT, 0.02, 0.14) - smooth(this.cycleT, 0.86, 1.0);
    if (rb > 0) {
      // slide the grip frame up/forward so the thumb lands on the bolt catch, then back
      const RM = this._mR ??= new THREE.Matrix4();
      RM.copy(ud.gripR.matrix);
      RM.elements[12] += ud.boltShift.x * rb; RM.elements[13] += ud.boltShift.y * rb; RM.elements[14] += ud.boltShift.z * rb;
      if (this.def.action === 'boltAction') { RM.elements[14] += ud.bolt.position.z - ud.bolt.userData.base.z; RM.elements[13] += ud.bolt.rotation.z * 0.02; }
      RM.premultiply(this.models[id].matrixWorld);
      this._placeHand(this.armR, RM, this.hands[id].R);
    } else this._placeHand(this.armR, ud.gripR.matrixWorld, this.hands[id].R);
    // left hand: blend between anchors
    const handL = this.hands[id].L;
    const A = this._anchorMatrix(hb[0], ud, _m2);
    if (hb[2] > 0 && hb[0] !== hb[1]) {
      A.decompose(_v, _q, _s);
      const B = this._anchorMatrix(hb[1], ud, this._mB ??= new THREE.Matrix4());
      B.decompose(_v2, _q2, _s);
      // arc the hand downward between anchors
      _v.lerp(_v2, hb[2]); _q.slerp(_q2, hb[2]);
      const dip = Math.sin(hb[2] * Math.PI) * 0.02;
      _v3.set(0, -dip, 0).applyQuaternion(this.swayG.getWorldQuaternion(_q2)).multiplyScalar(VM_SCALE);
      _v.add(_v3);
      _s.setScalar(VM_SCALE);
      A.compose(_v, _q, _s);
    }
    this._placeHand(this.armL, A, handL);
  }

  /** world matrix for left-hand anchor kind: 0 guard/support, 1 mag, 2 bolt */
  _anchorMatrix(kind, ud, out) {
    if (kind === 0) return out.copy(ud.gripL.matrixWorld);
    if (kind === 1) {
      // grab point on the magazine: hand frame axis along the mag
      out.makeTranslation(this._grabOff.x, this._grabOff.y, this._grabOff.z);
      return out.premultiply(ud.mag.matrixWorld);
    }
    out.makeTranslation(ud.boltHand.x, ud.boltHand.y, ud.boltHand.z);
    out.premultiply(this.models[this.currentId].matrixWorld);
    out.decompose(_v3, _q, _s);
    ud.gripL.getWorldQuaternion(_q);
    _s.setScalar(VM_SCALE);
    return out.compose(_v3, _q, _s);
  }

  _placeHand(arm, worldMatrix, handMesh) {
    // hand group lives in swayG space
    _m2.multiplyMatrices(_m, worldMatrix);
    _m2.decompose(arm.hand.position, arm.hand.quaternion, _s);
    arm.hand.updateMatrix();
    _v.copy(handMesh.userData.wrist).applyMatrix4(arm.hand.matrix);
    arm.solve(_v);
  }
}

/** Procedural golden-hour gradient environment for viewmodel reflections (used only if lighting provides none). */
function makeFallbackEnv(renderer) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD; void main(){
      float y = vD.y;
      vec3 sky = mix(vec3(0.95,0.78,0.55), vec3(0.32,0.48,0.75), smoothstep(0.0, 0.6, y));
      vec3 ground = mix(vec3(0.5,0.4,0.3), vec3(0.18,0.15,0.12), smoothstep(0.0,-0.5,y));
      vec3 c = y > 0.0 ? sky : ground;
      vec3 sunDir = normalize(vec3(0.6, 0.25, 0.4));
      c += vec3(6.0,4.6,3.0) * pow(max(dot(vD, sunDir), 0.0), 220.0);
      c += vec3(0.6,0.4,0.2) * pow(max(dot(vD, sunDir), 0.0), 8.0);
      // soft overhead strip lights / facade bounce
      c += vec3(0.25) * smoothstep(0.92, 0.98, abs(vD.x)) * step(0.0, y);
      gl_FragColor = vec4(c, 1.0); }`,
  });
  scene.add(new THREE.Mesh(geo, mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.0, 0.1, 50);
  pm.dispose(); geo.dispose(); mat.dispose();
  return rt.texture;
}
