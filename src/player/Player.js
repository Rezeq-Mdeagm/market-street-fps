import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';
import { detectLedge, MantleMove } from './mantle.js';
import { CameraRig } from './CameraRig.js';
import { PLAYER_TUNING } from './tuning.js';
import { preloadSoldier } from '../characters/RealSoldier.js';

// ---------------------------------------------------------------------------------------------------------------
// First-person player: Rapier KinematicCharacterController on a standalone capsule collider (G.PLAYER).
// Movement runs in fixedUpdate (60 Hz), camera/look in update() with render interpolation.
// Tuning is modelled on modern CoD: 4.6 m/s walk, 6.8 m/s sprint, 2.6 m/s crouch, slide with burst + decay,
// auto mantle/vault on Space, regen health.
// ---------------------------------------------------------------------------------------------------------------

export { PLAYER_TUNING };

const T = PLAYER_TUNING;
const OFFSET = 0.02; // KCC skin
const MOVE_MASK = G.WORLD | G.ENEMY;

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _DOWN = new THREE.Vector3(0, -1, 0);
const _sv0 = new THREE.Vector3(), _sv1 = new THREE.Vector3(), _sv2 = new THREE.Vector3(), _svOut = new THREE.Vector3();

export class Player {
  constructor(game) {
    this.game = game;
    const R = game.physics.R, world = game.physics.world;
    this.R = R;

    // --- public contract state ---
    this.position = new THREE.Vector3();          // feet (render-interpolated in update)
    this.velocity = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.eye = new THREE.Vector3();
    this.maxHealth = 100; this.health = 100; this.alive = true;
    this.state = { grounded: true, sprinting: false, crouching: false, sliding: false, mantling: false, speed: 0, leaning: 0,
      crouchAmount: 0, ads: false, airborne: false };
    this.aimState = { fovScale: 1, sensScale: 1, moveScale: 1 };
    this.god = game.params.has('god');

    // --- physics ---
    this._hh = T.heightStand / 2 - T.radius;
    this.collider = world.createCollider(
      R.ColliderDesc.capsule(this._hh, T.radius).setCollisionGroups(groups(G.PLAYER, G.ALL & ~(G.HITBOX | G.RAGDOLL | G.TRIGGER))));
    game.physics.setMeta(this.collider, { surface: 'flesh', entity: this, part: 'torso' });
    this.cc = world.createCharacterController(OFFSET);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.cc.enableAutostep(T.stepHeight, 0.12, false);
    this.cc.enableSnapToGround(T.snap);
    this.cc.setMaxSlopeClimbAngle(T.maxSlope);
    this.cc.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(55));
    this.cc.setSlideEnabled(true);
    this.cc.setApplyImpulsesToDynamicBodies(true);
    this.cc.setCharacterMass(85);
    this._shapeStand = new R.Capsule(T.heightStand / 2 - T.radius, T.radius - 0.03);
    this._shapeCrouch = new R.Capsule(T.heightCrouch / 2 - T.radius, T.radius - 0.03);
    this._ident = { x: 0, y: 0, z: 0, w: 1 };
    this._moveFilter = groups(G.ALL, MOVE_MASK);
    this._flags = R.QueryFilterFlags.EXCLUDE_SENSORS;

    this._coll = R.CharacterCollision ? new R.CharacterCollision() : undefined;
    this._center = new THREE.Vector3();
    this._prevCenter = new THREE.Vector3();
    this._feet = new THREE.Vector3();

    // --- internal movement state ---
    this._grounded = true; this._groundTime = 0; this._airTime = 0;
    this._jumpBuf = 0; this._crouchToggle = false; this._sprintLatch = false; this._sprintOut = 0;
    this._slideT = 0; this._slideCd = 0; this._slideDir = new THREE.Vector3(); this._slideSpeed = 0;
    this._stride = 0; this._strideIdx = 0;
    this._lastDamage = -99; this._deathT = 0;
    this._fallStartY = 0;
    this._jumpHeld = false;
    this.mantle = new MantleMove();
    this._ledge = { type: null, top: 0, target: new THREE.Vector3(), rise: new THREE.Vector3(), over: new THREE.Vector3(), height: 0, wallDist: 0 };

    this.rig = new CameraRig(this);

    // ?cam=… debug renders: the harness teleport (feet at x,y,z) freezes physics until movement input, so aerial views hold.
    this._camHold = null;
    this._frozen = false;

    const sp = game.world?.playerSpawn;
    this.teleport(sp?.pos ?? new THREE.Vector3(0, 0, 0), sp?.yaw ?? 0, 0);
    if (game.params.has('cam')) this._camHold = 'pending';
    this.game.events.on('player:respawn', () => {});
  }

  /** Startup asset phase (awaited by Game.init): warm the real soldier model so enemies can spawn with it. */
  preload() { return preloadSoldier(this.game); }

  // ------------------------------------------------------------------ contract API
  get collider_() { return this.collider; }

  setAimState(s) {
    if (!s) return;
    if (s.fovScale != null) this.aimState.fovScale = s.fovScale;
    if (s.sensScale != null) this.aimState.sensScale = s.sensScale;
    if (s.moveScale != null) this.aimState.moveScale = s.moveScale;
    this.state.ads = this.aimState.fovScale < 0.97 || this.aimState.moveScale < 0.97;
  }

  canFire() {
    return this.alive && !this.state.mantling && !this.state.sprinting && this._sprintOut <= 0;
  }

  addRecoil(pitchRad, yawRad) { this.rig.addRecoil(pitchRad, yawRad); }
  shake(intensity, duration) { this.rig.shake(intensity, duration); }

  teleport(pos, yaw = this.yaw, pitch = 0) {
    let feetY = pos.y;
    if (this._camHold === 'pending') { // harness ?cam (see applyDebugCamera)
      this._camHold = 'held'; this._frozen = true; // y is feet height (eye = y + 1.62), as other subsystems' render specs assume
    } else if (this._camHold === 'held') { this._camHold = null; this._frozen = false; }
    this._setCapsule(T.heightStand);
    this._center.set(pos.x, feetY + this._hh + T.radius + OFFSET, pos.z);
    this._prevCenter.copy(this._center);
    this.collider.setTranslation(this._center);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw; this.pitch = pitch;
    this.state.crouching = false; this.state.sliding = false; this.state.sprinting = false; this.state.mantling = false;
    this._crouchToggle = false; this._sprintLatch = false; this.mantle.active = false;
    this._grounded = !this._frozen; this._fallStartY = feetY;
    this.rig.reset();
    this._syncPosition(1);
    this.rig.update(0);
  }

  takeDamage(info = {}) {
    if (!this.alive || this.god) return { killed: false, headshot: false };
    const amount = Math.max(0, info.amount ?? 0);
    this.health = Math.max(0, this.health - amount);
    this._lastDamage = this.game.time;
    // fromDir: unit vector from the player toward the damage source (for HUD indicators)
    const fromDir = new THREE.Vector3();
    const src = info.source?.position ?? info.source?.root?.position;
    if (src) fromDir.subVectors(src, this.position).setY(0);
    else if (info.dir) fromDir.copy(info.dir).negate().setY(0);
    if (fromDir.lengthSq() < 1e-6) fromDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    fromDir.normalize();
    this.rig.flinch(fromDir, amount);
    this.game.events.emit('player:damaged', { amount, fromDir, health: this.health });
    if (this.health <= 0) { this._die(); return { killed: true, headshot: info.part === 'head' }; }
    return { killed: false, headshot: false };
  }

  respawn() {
    const sp = this.game.world?.playerSpawn;
    this.alive = true; this.health = this.maxHealth; this._deathT = 0;
    this._camHold = null; this._frozen = false;
    this.teleport(sp?.pos ?? new THREE.Vector3(), sp?.yaw ?? 0, 0);
    this.game.events.emit('player:respawn', {});
  }

  _die() {
    if (!this.alive) return;
    this.alive = false; this._deathT = 0;
    this.state.sprinting = this.state.sliding = this.state.mantling = false; this.mantle.active = false;
    this.rig.onDeath();
    this.game.events.emit('player:died', {});
  }

  // ------------------------------------------------------------------ helpers
  _setCapsule(height) {
    const hh = height / 2 - T.radius;
    if (Math.abs(hh - this._hh) < 1e-4) return;
    // keep feet fixed
    const feetY = this._center.y - this._hh - T.radius;
    const dy = hh - this._hh;
    this._hh = hh;
    this.collider.setHalfHeight(hh);
    this._center.y = feetY + hh + T.radius;
    this._prevCenter.y += dy;
    this.collider.setTranslation(this._center);
  }

  /** true if a capsule of `height` fits with feet at the current feet position. */
  _fits(height, cx = this._center.x, feetY = this._center.y - this._hh - T.radius, cz = this._center.z) {
    const shape = height > 1.5 ? this._shapeStand : this._shapeCrouch;
    const hh = height / 2 - T.radius;
    _v2.set(cx, feetY + hh + T.radius + OFFSET + 0.02, cz);
    let blocked = false;
    this.game.physics.world.intersectionsWithShape(_v2, this._ident, shape, () => { blocked = true; return false; },
      this._flags, this._moveFilter, this.collider);
    return !blocked;
  }

  _input() {
    const i = this.game.input;
    const live = this.alive && !this.game.paused;
    return {
      f: live ? (i.isDown('KeyW') ? 1 : 0) - (i.isDown('KeyS') ? 1 : 0) : 0,
      s: live ? (i.isDown('KeyD') ? 1 : 0) - (i.isDown('KeyA') ? 1 : 0) : 0,
    };
  }

  _latchPresses() {
    if (this._latchFrame === this.game.frame) return; // once per rendered frame (fixed + update share input)
    this._latchFrame = this.game.frame;
    const i = this.game.input;
    if (i.wasPressed('Space')) { this._jumpBuf = 0.15; this._mantleBuf = 0.45; }
    if (i.wasPressed('KeyC')) this._crouchPressed = true;
    if (i.wasPressed('ShiftLeft') || i.wasPressed('ShiftRight')) this._sprintPressed = true;
    if (i.wasPressed('ControlLeft') || i.wasPressed('ControlRight')) this._ctrlPressed = true;
    if (this._frozen && (i.isDown('KeyW') || i.isDown('KeyA') || i.isDown('KeyS') || i.isDown('KeyD') || i.isDown('Space') || i.isDown('KeyC'))) {
      this._frozen = false; this._camHold = null;
    }
  }

  // ------------------------------------------------------------------ simulation
  fixedUpdate(dt) {
    this._latchPresses();
    this._prevCenter.copy(this._center);
    if (this._frozen) return;
    if (!this.alive) { this._deadStep(dt); return; }
    if (this.mantle.active) { this._mantleStep(dt); return; }

    const inp = this._input(), st = this.state, i = this.game.input;
    const vel = this.velocity;
    this._jumpBuf -= dt; this._mantleBuf = (this._mantleBuf ?? 0) - dt; this._slideCd -= dt; this._sprintOut -= dt;

    _fw.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _rt.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const hSpeed = Math.hypot(vel.x, vel.z);

    // ---- sprint
    const ads = st.ads;
    const firing = i.mouse(0) || i.mouse(2);
    if (this._sprintPressed) { this._sprintLatch = true; this._sprintPressed = false; }
    const shiftHeld = i.isDown('ShiftLeft') || i.isDown('ShiftRight');
    if (shiftHeld && inp.f > 0 && !st.crouching) this._sprintLatch = true;
    if (inp.f <= 0 || ads || (st.crouching && !st.sliding)) this._sprintLatch = false;
    if (firing && this._sprintLatch) { this._sprintLatch = false; this._sprintOut = 0.14; }
    const wasSprinting = st.sprinting;
    st.sprinting = this._sprintLatch && inp.f > 0 && !st.sliding;
    if (wasSprinting && !st.sprinting && this._sprintOut <= 0) this._sprintOut = 0.12;

    // ---- crouch / slide
    let crouchPressed = this._crouchPressed || this._ctrlPressed;
    this._crouchPressed = this._ctrlPressed = false;
    const ctrlHeld = i.isDown('ControlLeft') || i.isDown('ControlRight');
    if (crouchPressed) {
      if (st.sliding) { /* already sliding */ }
      else if ((wasSprinting || hSpeed > T.slideMinSpeed) && this._grounded && hSpeed > T.slideMinSpeed && this._slideCd <= 0) {
        this._startSlide(hSpeed);
      } else if (!ctrlHeld || i.wasPressed('KeyC')) {
        this._crouchToggle = !this._crouchToggle;
      }
    }
    if (st.sliding) this._crouchToggle = true;
    const wantCrouch = this._crouchToggle || ctrlHeld;
    if (wantCrouch && !st.crouching) {
      st.crouching = true; this._setCapsule(T.heightCrouch);
    } else if (!wantCrouch && st.crouching && !st.sliding) {
      if (this._fits(T.heightStand)) { st.crouching = false; this._setCapsule(T.heightStand); }
    }

    // ---- jump / mantle
    const coyote = this._grounded || this._airTime < 0.1;
    let jumped = false;
    if (this._jumpBuf > 0) {
      if (detectLedge(this, this._ledge)) { this._startMantle(); return; }
      if (coyote) {
        if (st.crouching && !st.sliding) {
          // jump from crouch stands up (if room)
          if (this._fits(T.heightStand)) { st.crouching = false; this._crouchToggle = false; this._setCapsule(T.heightStand); }
          this._jumpBuf = 0;
        } else {
          if (st.sliding) this._endSlide(true);
          if (this._fits(T.heightStand)) { st.crouching = false; this._crouchToggle = false; this._setCapsule(T.heightStand); }
          vel.y = T.jumpSpeed; jumped = true; this._jumpBuf = 0; this._grounded = false; this._airTime = 0.2;
          this._fallStartY = this._center.y;
          this.game.events.emit('player:jump', {});
        }
      }
    }
    // airborne auto-mantle: holding jump + forward into a ledge
    if (!this._grounded && !jumped && (i.isDown('Space') || this._mantleBuf > 0) && inp.f > 0 && vel.y < 2.5 && detectLedge(this, this._ledge)) {
      this._startMantle(); return;
    }

    // ---- horizontal velocity
    if (st.sliding) {
      this._slideT += dt;
      this._slideSpeed -= (T.slideA + T.slideB * this._slideSpeed) * dt;
      // slight steering toward look direction
      const steer = Math.min(1, 1.6 * dt);
      this._slideDir.lerp(_fw, steer * 0.5).normalize();
      vel.x = this._slideDir.x * this._slideSpeed; vel.z = this._slideDir.z * this._slideSpeed;
      if (this._slideSpeed < T.slideEnd || this._slideT > T.slideMaxTime || !this._grounded && this._airTime > 0.25) this._endSlide(false);
    } else {
      let target = st.crouching ? T.crouch : st.sprinting ? T.sprint : T.walk;
      target *= this.aimState.moveScale;
      _wish.set(0, 0, 0).addScaledVector(_fw, inp.f * (inp.f < 0 ? T.backMul : 1)).addScaledVector(_rt, inp.s * T.strafeMul);
      const wl = _wish.length();
      if (wl > 1) _wish.divideScalar(wl);
      _wish.multiplyScalar(target);
      if (this._grounded) {
        const accel = _wish.lengthSq() > hSpeed * hSpeed ? T.groundAccel : T.groundDecel;
        const k = 1 - Math.exp(-accel * dt);
        vel.x += (_wish.x - vel.x) * k; vel.z += (_wish.z - vel.z) * k;
      } else {
        // limited air control: can steer, but can't gain speed beyond max(current, wish)
        const dx = _wish.x - vel.x, dz = _wish.z - vel.z, dl = Math.hypot(dx, dz);
        if (dl > 1e-5 && _wish.lengthSq() > 0.01) {
          const a = Math.min(dl, T.airAccel * dt);
          const cap = Math.max(hSpeed, _wish.length());
          vel.x += dx / dl * a; vel.z += dz / dl * a;
          const nh = Math.hypot(vel.x, vel.z);
          if (nh > cap) { vel.x *= cap / nh; vel.z *= cap / nh; }
        }
      }
    }

    // ---- vertical
    if (this._grounded && !jumped) vel.y = -0.05;
    else vel.y -= T.gravity * dt;
    if (vel.y < -45) vel.y = -45;

    this._move(dt, jumped);
    st.speed = Math.hypot(vel.x, vel.z);
  }

  _move(dt, jumped) {
    const vel = this.velocity, st = this.state;
    const desired = _v.set(vel.x * dt, vel.y * dt, vel.z * dt);
    this.cc.computeColliderMovement(this.collider, desired, this._flags, this._moveFilter);
    let mv = this.cc.computedMovement();
    let grounded = this.cc.computedGrounded();
    // manual step-up fallback (Rapier autostep fails at low per-step speeds, e.g. crouch-walking into a kerb)
    if (this._grounded && !jumped && Math.hypot(desired.x, desired.z) > 1e-4 &&
        Math.hypot(mv.x, mv.z) < Math.hypot(desired.x, desired.z) * 0.92 && this._blockedByWall(0.7)) {
      const res = this._tryStepUp(desired, mv);
      if (res) { mv = res; grounded = true; }
    }
    const wasGrounded = this._grounded;
    const prevVy = vel.y;
    this._center.x += mv.x; this._center.y += mv.y; this._center.z += mv.z;
    this.collider.setTranslation(this._center);
    if (jumped) grounded = false;
    // ceiling bump
    if (desired.y > 0 && mv.y < desired.y * 0.5) vel.y = Math.min(vel.y, 0);
    // wall clipping: shrink horizontal velocity to what actually happened (lets you slide along walls)
    const dh = Math.hypot(desired.x, desired.z), mh = Math.hypot(mv.x, mv.z);
    if (dh > 1e-5 && mh < dh * 0.85 && this._blockedByWall()) {
      const s = mh / dh;
      // keep direction of actual motion (wall slide), magnitude reduced
      if (mh > 1e-5) { vel.x = mv.x / dt; vel.z = mv.z / dt; } else { vel.x *= s; vel.z *= s; }
      if (st.sliding) this._slideSpeed = Math.hypot(vel.x, vel.z);
    }
    // falling off a ledge: don't keep the ground-stick velocity
    if (!grounded && wasGrounded && !jumped) { vel.y = 0; this._fallStartY = this._center.y; }
    if (grounded) {
      if (!wasGrounded) {
        const impact = Math.max(0, -prevVy);
        if (impact > 1.5) {
          this.rig.land(impact);
          this.game.events.emit('player:land', { impact });
          if (impact > 7) this.rig.shake(Math.min(1, (impact - 7) * 0.12), 0.35);
        }
        if (st.sliding === false && this._crouchQueuedSlide) this._crouchQueuedSlide = false;
      }
      this._airTime = 0; this._groundTime += dt;
    } else { this._airTime += dt; this._groundTime = 0; }
    this._grounded = grounded;
    st.grounded = grounded; st.airborne = !grounded;
    // footsteps / stride
    if (grounded && !st.sliding) {
      const step = Math.hypot(mv.x, mv.z);
      const len = st.crouching ? T.stride.crouch : st.sprinting ? T.stride.sprint : T.stride.walk;
      this._stride += step / len;
      if (this._stride >= 1) {
        this._stride -= 1; this._strideIdx++;
        this.game.events.emit('player:footstep', {
          surface: this.game.world?.surfaceAt?.(this._feetPos(this._feet)) ?? 'concrete',
          speed: this.state.speed, crouch: st.crouching, sprint: st.sprinting,
        });
      }
    } else if (!grounded) {
      // keep phase but relax toward a step boundary so landing feels synced
    }
    if (st.speed < 0.2 && grounded) this._stride = Math.max(0, this._stride - dt * 0.8);
  }

  _tryStepUp(desired, mv0) {
    const cc = this.cc, col = this.collider, c = this._center;
    const dl = Math.hypot(desired.x, desired.z);
    const dx = desired.x / dl, dz = desired.z / dl;
    const feetY = c.y - this._hh - T.radius - OFFSET;
    let best = -1;
    // probe the step top just ahead of the capsule (centre and both shoulders of the capsule)
    for (let k = -1; k <= 1; k++) {
      const ox = c.x + dx * (T.radius + 0.06) - dz * k * 0.2, oz = c.z + dz * (T.radius + 0.06) + dx * k * 0.2;
      _sv1.set(ox, feetY + T.stepHeight + 0.06, oz);
      const hit = this.game.physics.raycast(_sv1, _DOWN, T.stepHeight + 0.06, { mask: MOVE_MASK, includeSensors: false, excludeCollider: col });
      if (hit && hit.normal.y > 0.7 && hit.toi > 0.01) best = Math.max(best, hit.point.y);
    }
    if (best < 0) return null;
    const rise = best - feetY + 0.012;
    if (rise < 0.015 || rise > T.stepHeight + 0.02) return null;
    if (!this._fits(this.state.crouching ? T.heightCrouch : T.heightStand, c.x, feetY + rise, c.z)) return null;
    _sv2.set(c.x, c.y + rise, c.z); col.setTranslation(_sv2);
    cc.computeColliderMovement(col, _sv1.set(desired.x, 0, desired.z), this._flags, this._moveFilter);
    const h = cc.computedMovement();
    const hx = h.x, hz = h.z;
    col.setTranslation(c);
    if (Math.hypot(hx, hz) <= Math.hypot(mv0.x, mv0.z) + 0.002) return null;
    return _svOut.set(hx, rise, hz);
  }

  _blockedByWall(maxNy = 0.6) {
    const n = this.cc.numComputedCollisions();
    for (let k = 0; k < n; k++) {
      const c = this.cc.computedCollision(k, this._coll);
      if (c && Math.abs(c.normal1.y) < maxNy) return true;
    }
    return false;
  }

  _feetPos(out) { return out.set(this._center.x, this._center.y - this._hh - T.radius - OFFSET, this._center.z); }

  _startSlide(speed) {
    const st = this.state;
    st.sliding = true; st.sprinting = false; this._sprintLatch = false;
    st.crouching = true; this._crouchToggle = true; this._setCapsule(T.heightCrouch);
    this._slideT = 0;
    this._slideSpeed = Math.max(speed + 1.2, T.slideBoost);
    const v = this.velocity;
    this._slideDir.set(v.x, 0, v.z);
    if (this._slideDir.lengthSq() < 1e-4) this._slideDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._slideDir.normalize();
    this._slideStart = this._center.clone();
    this.game.events.emit('player:slide', {});
    this.rig.slideKick();
  }

  _endSlide(byJump) {
    const st = this.state;
    st.sliding = false; this._slideCd = T.slideCooldown;
    this.lastSlideDistance = this._slideStart ? Math.hypot(this._center.x - this._slideStart.x, this._center.z - this._slideStart.z) : 0;
    if (byJump) { this._crouchToggle = false; }
    // sliding leaves you crouched unless the player is holding sprint/forward -> CoD stands you up
    else if ((this.game.input.isDown('ShiftLeft')) && this._fits(T.heightStand)) { this._crouchToggle = false; }
  }

  _startMantle() {
    const st = this.state;
    if (st.sliding) this._endSlide(true);
    const L = this._ledge;
    // crouch capsule while traversing, stand at end if possible
    st.crouching = false; this._crouchToggle = false;
    this._setCapsule(T.heightStand);
    this.mantle.start(this, L);
    st.mantling = true; st.sprinting = false; this._sprintLatch = false;
    this._jumpBuf = 0;
    this.velocity.set(0, 0, 0);
    this.game.events.emit('player:mantle', { type: L.type, height: L.height });
  }

  _mantleStep(dt) {
    const done = this.mantle.step(this, dt, this._center);
    this.collider.setTranslation(this._center);
    if (done) {
      this.state.mantling = false;
      const fw = _fw.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const exitSpeed = this.mantle.type === 'vault' ? 3.6 : 1.0;
      this.velocity.set(fw.x * exitSpeed, 0, fw.z * exitSpeed);
      if (!this._fits(T.heightStand)) { this.state.crouching = true; this._crouchToggle = true; this._setCapsule(T.heightCrouch); }
      this._grounded = this.mantle.type !== 'vault'; this._airTime = 0;
      this._fallStartY = this._center.y;
    }
  }

  _deadStep(dt) {
    this._deathT += dt;
    const vel = this.velocity;
    const k = Math.exp(-6 * dt); vel.x *= k; vel.z *= k;
    if (this._grounded) vel.y = -0.05; else vel.y -= T.gravity * dt;
    this._move(dt, false);
    if (this._deathT > 6 && !this.game.params.has('noautorespawn') && !this.game.params.has('headless')) this.respawn();
  }

  // ------------------------------------------------------------------ per-frame
  update(dt) {
    this._latchPresses();
    // health regen
    if (this.alive && this.health < this.maxHealth && this.game.time - this._lastDamage > T.regenDelay)
      this.health = Math.min(this.maxHealth, this.health + T.regenRate * dt);
    this.state.leaning = this.rig.leanAmount;
    this.state.mantling = this.mantle.active;
    this.state.crouchAmount = this.rig.crouchAmount;
    const alpha = THREE.MathUtils.clamp((this.game._acc ?? 0) / (1 / 60), 0, 1);
    this._syncPosition(alpha);
    this.rig.update(dt);
  }

  _syncPosition(alpha) {
    _v.lerpVectors(this._prevCenter, this._center, alpha);
    this.position.set(_v.x, _v.y - this._hh - T.radius - OFFSET, _v.z);
  }
}
