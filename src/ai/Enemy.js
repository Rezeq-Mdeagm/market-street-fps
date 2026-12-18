import * as THREE from 'three';
import { G, groups, BULLET_MASK } from '../core/Physics.js';
import { Humanoid } from '../characters/Humanoid.js';
import { Perception } from './Perception.js';

const PART_MULT = { head: 2.2, neck: 1.5, torso: 1, pelvis: 1, arm: 0.8, leg: 0.8 };
const SPEED = { walk: 1.55, jog: 3.2, run: 4.3, crouch: 1.7, strafe: 2.0 };
const CAP_HALF = 0.55, CAP_R = 0.3, CAP_CY = CAP_HALF + CAP_R + 0.02; // capsule centre above feet

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Vector3(), _aim = new THREE.Vector3();
const _dir = new THREE.Vector3(), _mv = { x: 0, y: 0, z: 0 };
let _nextId = 1;

/**
 * One soldier: Humanoid visuals/hitboxes + kinematic capsule (G.ENEMY) + perception + combat + tactical FSM.
 * States: hunt | moveCover | cover | engage | flank | search | dead
 */
export class Enemy {
  constructor(director, pos, yaw = 0, opts = {}) {
    const game = director.game;
    this.game = game;
    this.director = director;
    this.id = _nextId++;
    this.isEnemy = true;
    this.rng = director.rng;
    this.alive = true;
    this.health = 100;
    this.maxHealth = 100;
    this.squad = null;
    this.role = 'rifleman';
    this.pos = new THREE.Vector3().copy(pos);
    this.prevPos = this.pos.clone();
    this.renderPos = this.pos.clone();
    this.vel = new THREE.Vector3();
    this.desiredVel = new THREE.Vector3();
    this.vy = 0;
    this.yaw = yaw; this.aimYaw = yaw; this.aimPitch = 0;
    this.crouch = 0; this.crouchTarget = 0;
    this.lean = 0; this.leanTarget = 0;
    this.moveMode = 'jog';
    this.state = 'hunt'; this.stateTime = 0; this.sub = ''; this.subTime = 0;
    this.cover = null;
    this.peekOffset = new THREE.Vector3();
    // path
    this.path = new Float32Array(512);
    this.pathCount = 0; this.pathIdx = 0; this.pathReq = null; this.pathGoal = new THREE.Vector3();
    this.hasGoal = false; this.arrived = false; this.pathFailed = false;
    this.stuckT = 0; this.lastProgressPos = this.pos.clone();
    // weapon
    this.magSize = 30; this.mag = 30; this.reloading = 0; this.shotCd = 0; this.burstLeft = 0; this.burstCd = 0.4;
    this.firing = false; this.firingT = 0; this.shots = 0;
    this.suppression = 0; this.lastHitTime = -1e9; this.strafeT = 0;
    this.stepAcc = 0;
    this.flankGoal = new THREE.Vector3(); this.searchLook = 0;
    this.perception = new Perception(this, this.rng);
    this.lastTarget = new THREE.Vector3();

    // physics capsule (blocks player, not bullets)
    const { R, world } = game.physics;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + CAP_CY, pos.z));
    this.collider = world.createCollider(
      R.ColliderDesc.capsule(CAP_HALF, CAP_R).setCollisionGroups(groups(G.ENEMY, G.WORLD | G.PLAYER | G.ENEMY | G.DEBRIS | G.RAGDOLL)),
      this.body);
    game.physics.setMeta(this.collider, { surface: 'flesh', entity: this, part: 'torso' });

    // visuals + hitboxes
    this.humanoid = null;
    try {
      this.humanoid = new Humanoid(game, { entity: this, variant: opts.variant ?? (this.id % 6), weapon: 'ar' });
      this.humanoid.setTransform?.(this.pos, this.yaw);
      if (!this.humanoid.setTransform && this.humanoid.root) { this.humanoid.root.position.copy(this.pos); this.humanoid.root.rotation.y = this.yaw; }
    } catch (e) { console.error('[ai] Humanoid failed', e); }

    // ballistic predicate: never hit enemies' own hitboxes/capsules (allocated once per enemy)
    const physics = game.physics;
    this._bulletPred = (c) => { const m = physics.getMeta(c); return !(m && m.entity && m.entity.isEnemy); };
  }

  // ---------------------------------------------------------------- helpers
  get now() { return this.game.time; }
  /** feet position (alias used by HUD damage indicators / Player.takeDamage) */
  get position() { return this.pos; }
  getEye(out) {
    if (this.humanoid?.getEye) return this.humanoid.getEye(out);
    return out.set(this.renderPos.x, this.renderPos.y + 1.62 - this.crouch * 0.6, this.renderPos.z);
  }
  getMuzzle(out) {
    if (this.humanoid?.getMuzzle) return this.humanoid.getMuzzle(out);
    const fx = -Math.sin(this.aimYaw), fz = -Math.cos(this.aimYaw);
    return out.set(this.renderPos.x + fx * 0.6 - fz * 0.12, this.renderPos.y + 1.42 - this.crouch * 0.55, this.renderPos.z + fz * 0.6 + fx * 0.12);
  }
  setState(s, sub = '') {
    if (this.state === s && this.sub === sub) return;
    this.state = s; this.stateTime = 0; this.sub = sub; this.subTime = 0;
  }
  setSub(sub) { this.sub = sub; this.subTime = 0; }
  threatEye(out) {
    const p = this.perception;
    return out.set(p.lastKnown.x, p.lastKnown.y + 1.55, p.lastKnown.z);
  }

  // ---------------------------------------------------------------- navigation
  moveTo(x, z, mode = 'jog', opts = {}) {
    this.moveMode = mode;
    if (this.hasGoal && Math.abs(this.pathGoal.x - x) < 0.3 && Math.abs(this.pathGoal.z - z) < 0.3 && !this.pathFailed && !opts.force) return;
    this.pathGoal.set(x, 0, z);
    this.hasGoal = true; this.arrived = false; this.pathFailed = false;
    if (this.pathReq) this.pathReq.cancelled = true;
    const nav = this.director.nav;
    if (!nav) { this.path[0] = x; this.path[1] = z; this.pathCount = 1; this.pathIdx = 0; return; }
    if (!opts.bias && this.role !== 'flanker' && this.state !== 'flank' && this.director.corridor) opts = { ...opts, corridor: this.director.corridor };
    const req = nav.requestPath(this.pos.x, this.pos.z, x, z, this.path, (n) => {
      if (req.cancelled || !this.alive) return;
      this.pathReq = null;
      this.pathCount = n; this.pathIdx = 0;
      if (!n) this.pathFailed = true;
    }, opts);
    this.pathReq = req;
    // keep walking the old path until the new one arrives only if it's roughly the same direction; else stop
    this.pathCount = 0;
  }
  stop() {
    if (this.pathReq) this.pathReq.cancelled = true;
    this.pathReq = null; this.hasGoal = false; this.pathCount = 0; this.arrived = true;
  }
  distToGoal() { return Math.hypot(this.pathGoal.x - this.pos.x, this.pathGoal.z - this.pos.z); }

  /** fixed-step locomotion through the shared character controller */
  fixedUpdate(dt) {
    if (!this.alive) return;
    this.prevPos.copy(this.pos);
    const des = this.desiredVel;
    des.set(0, 0, 0);
    let speed = SPEED[this.moveMode] ?? SPEED.jog;
    if (this.crouch > 0.5 && this.moveMode !== 'run') speed = Math.min(speed, SPEED.crouch);
    let target = null;
    if (this.pathCount > 0 && this.pathIdx < this.pathCount) {
      let tx = this.path[this.pathIdx * 2], tz = this.path[this.pathIdx * 2 + 1];
      let dx = tx - this.pos.x, dz = tz - this.pos.z, d = Math.hypot(dx, dz);
      const last = this.pathIdx === this.pathCount - 1;
      if (!last && d < 0.55) { this.pathIdx++; tx = this.path[this.pathIdx * 2]; tz = this.path[this.pathIdx * 2 + 1]; dx = tx - this.pos.x; dz = tz - this.pos.z; d = Math.hypot(dx, dz); }
      if (last && d < 0.18) { this.pathIdx = this.pathCount; this.arrived = true; }
      else {
        let s = speed;
        if (last) s = Math.min(speed, Math.max(0.6, d * 2.2)); // arrival
        // file discipline: don't run up a squadmate's back — hold ~4 m behind anyone ahead on our heading
        const mates = this.squad?.members;
        if (mates) for (const o of mates) {
          if (o === this) continue;
          const ox = o.pos.x - this.pos.x, oz = o.pos.z - this.pos.z, od = Math.hypot(ox, oz);
          if (od > 4.2 || od < 1e-3) continue;
          const ovx = o.vel.x, ovz = o.vel.z, osp = Math.hypot(ovx, ovz);
          if (osp < 0.8) continue;                                     // stationary mates: steer around, don't queue
          if ((ovx * dx + ovz * dz) / (osp * d) < 0.5) continue;       // only queue behind someone going our way
          if ((ox * dx + oz * dz) / (od * d) > 0.6) s *= Math.max(0.4, (od - 1.5) / 2.7);
        }
        if (this.now < (this.holdUntil ?? 0)) s = 0; // staggered departures
        des.set(dx / d * s, 0, dz / d * s);
        target = true;
      }
    } else if (this.peekOffset.lengthSq() > 0 || (this.cover && this.state === 'cover')) {
      // in cover: hold the (peek-offset) spot precisely
      const base = this.cover ? this.cover.pos : this.pos;
      const tx = base.x + this.peekOffset.x, tz = base.z + this.peekOffset.z;
      const dx = tx - this.pos.x, dz = tz - this.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.05) { const s = Math.min(2.4, d * 6); des.set(dx / d * s, 0, dz / d * s); }
    }
    // separation from other enemies (+ the player)
    const sep = this.director.separation(this, _v);
    des.addScaledVector(sep, target ? 1.6 : 1.2);
    // acceleration
    const accel = des.lengthSq() > this.vel.lengthSq() ? 12 : 16;
    const k = 1 - Math.exp(-accel * dt);
    this.vel.x += (des.x - this.vel.x) * k;
    this.vel.z += (des.z - this.vel.z) * k;
    this.vy = Math.max(this.vy - 9.81 * dt, -20);
    _mv.x = this.vel.x * dt; _mv.y = this.vy * dt; _mv.z = this.vel.z * dt;
    const ctl = this.director.controller;
    ctl.computeColliderMovement(this.collider, _mv, this.game.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(G.ENEMY, G.WORLD | G.PLAYER)); // enemy-enemy spacing is steering-only (no mutual capsule deadlocks)
    const m = ctl.computedMovement();
    if (ctl.computedGrounded()) this.vy = 0;
    const t = this.body.translation();
    const nx = t.x + m.x, ny = t.y + m.y, nz = t.z + m.z;
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.pos.set(nx, ny - CAP_CY, nz);
    if (this.pos.y < -5) { // fell out of the world: snap back to the nav floor
      const f = this.director.nav?.floorAt(nx, nz, 0) ?? 0;
      this.pos.y = f; this.body.setNextKinematicTranslation({ x: nx, y: f + CAP_CY, z: nz }); this.vy = 0;
    }
    // actual velocity (for animation) from movement
    this.vel.x = m.x / dt; this.vel.z = m.z / dt;
    // stuck detection
    if (target && des.lengthSq() > 0.5) {
      this.stuckT += dt;
      if (this.stuckT > 0.8) {
        const moved = Math.hypot(this.pos.x - this.lastProgressPos.x, this.pos.z - this.lastProgressPos.z);
        if (moved < 0.35) this.onStuck();
        this.stuckT = 0; this.lastProgressPos.copy(this.pos);
      }
    } else { this.stuckT = 0; this.lastProgressPos.copy(this.pos); }
  }

  onStuck() {
    this.stuckCount = (this.stuckCount ?? 0) + 1;
    if (this.hasGoal) {
      // skip a waypoint if possible, otherwise repath
      if (this.pathIdx < this.pathCount - 1 && this.stuckCount % 2 === 1) this.pathIdx++;
      else this.moveTo(this.pathGoal.x, this.pathGoal.z, this.moveMode, { force: true });
    }
  }

  // ---------------------------------------------------------------- per-frame
  update(dt) {
    if (!this.alive) return;
    this.stateTime += dt; this.subTime += dt;
    this.suppression = Math.max(0, this.suppression - dt * 0.35);
    this.perception.update(dt);
    this.think(dt);
    this.updateAim(dt);
    this.updateWeapon(dt);
    this.animate(dt);
  }

  onAlert(instant) {
    this.squad?.callout('contact', this);
  }

  // -------------------------------------------------------- tactics FSM
  think(dt) {
    const p = this.perception, d = this.director;
    const player = this.game.player;
    if (player && player.alive === false) {
      // target down: relax, regroup
      if (this.state !== 'hunt') { d.cover.release(this); this.peekOffset.set(0, 0, 0); this.stop(); this.setState('hunt'); }
      p.aware = false; p.canSee = false; this.order = null;
      this.crouchTarget = 0; this.leanTarget = 0;
      return;
    }
    if (this.order && (this.state === 'cover' || this.state === 'engage')) {
      const o = this.order; this.order = null;
      if (o === 'advance' && this.seekCover('advance', this.cover)) return;
      if (o === 'flank' && this.startFlank()) return;
      if (o === 'search') { this.startSearch(); return; }
    }
    switch (this.state) {
      case 'hunt': return this.thinkHunt(dt);
      case 'moveCover': return this.thinkMoveCover(dt);
      case 'cover': return this.thinkCover(dt);
      case 'engage': return this.thinkEngage(dt);
      case 'flank': return this.thinkFlank(dt);
      case 'search': return this.thinkSearch(dt);
      case 'approach': return this.thinkApproach(dt);
    }
  }

  /** go to combat: pick cover (mode) or engage in the open */
  seekCover(mode = 'default', exclude = null) {
    const d = this.director;
    if (!this.perception.hasLastKnown) return false;
    const threat = this.threatEye(_w);
    const cp = d.cover.find(this, threat, { mode, exclude });
    if (cp) {
      d.cover.reserve(this, cp);
      this.peekOffset.set(0, 0, 0);
      this.moveTo(cp.pos.x, cp.pos.z, mode === 'advance' ? 'run' : 'run', { force: true });
      this.setState('moveCover', mode);
      this.fireOnMove = this.rng() < 0.45;
      return true;
    }
    return false;
  }

  thinkHunt(dt) {
    const p = this.perception;
    this.crouchTarget = 0; this.leanTarget = 0;
    if (p.aware && p.hasInfo()) {
      const d = Math.hypot(p.lastKnown.x - this.pos.x, p.lastKnown.z - this.pos.z);
      if (d > 34) { this.startApproach(); return; }
      if (!this.seekCover('default')) this.setState('engage');
      return;
    }
    // move towards squad hunt goal (director-provided rough player area)
    const goal = this.squad?.hasHuntGoal ? this.squad.huntGoal : null;
    if (goal && (!this.hasGoal || this.stateTime > 6 || this.arrived)) {
      if (this.arrived || !this.hasGoal || Math.hypot(goal.x - this.pathGoal.x, goal.z - this.pathGoal.z) > 4) {
        // spread members around the goal
        const a = (this.id * 2.39996) % (Math.PI * 2), r = 2.5 + (this.id % 3) * 1.6;
        this.moveTo(goal.x + Math.cos(a) * r, goal.z + Math.sin(a) * r, this.squad?.alerted ? 'run' : 'jog');
        this.stateTime = 0;
      }
    }
  }

  /**
   * Close distance to the 15–35 m engagement band: bound cover-to-cover toward the threat; if no cover qualifies,
   * run along the nav path to a staggered point in the band (and keep re-querying cover on the way).
   */
  startApproach() {
    if (this.seekCover('approach')) return true;
    const p = this.perception, nav = this.director.nav;
    const dx = this.pos.x - p.lastKnown.x, dz = this.pos.z - p.lastKnown.z, d = Math.hypot(dx, dz) || 1;
    const depth = this.role === 'anchor' ? 28 : this.role === 'flanker' ? 18 : 22;
    const lat = ((this.id % 3) - 1) * 4.5;
    let tx = p.lastKnown.x + dx / d * depth - dz / d * lat, tz = p.lastKnown.z + dz / d * depth + dx / d * lat;
    const cor = this.director.corridor;
    if (cor && this.role !== 'flanker') tx = Math.max(cor.x - cor.half + 1.5, Math.min(cor.x + cor.half - 1.5, tx));
    if (nav) { const c = nav.nearestWalkable(tx, tz, 6, true); if (c >= 0) { tx = nav.cx(c % nav.nx); tz = nav.cz((c / nav.nx) | 0); } }
    this.director.cover.release(this);
    this.moveTo(tx, tz, 'run', { force: true });
    this.setState('approach');
    this.fireOnMove = this.rng() < 0.4;
    this.reseekT = 1 + this.rng() * 0.6;
    return true;
  }

  thinkApproach(dt) {
    const p = this.perception;
    this.crouchTarget = 0; this.leanTarget = 0;
    const d = Math.hypot(p.lastKnown.x - this.pos.x, p.lastKnown.z - this.pos.z);
    this.reseekT -= dt;
    if (this.reseekT <= 0) {
      this.reseekT = 1.2;
      if (d <= 34 ? this.seekCover('default') : this.seekCover('approach')) return;
    }
    if (p.canSee && d < 30 && this.stateTime > 0.6) { if (!this.seekCover('default')) this.setState('engage'); return; }
    if (this.arrived || this.pathFailed) { if (!this.seekCover('default')) this.setState('engage'); }
  }

  thinkMoveCover(dt) {
    const p = this.perception;
    this.crouchTarget = 0; this.leanTarget = 0;
    if (this.pathFailed || !this.cover) { this.director.cover.release(this); this.setState('engage'); return; }
    // while running: if the target gets very close and visible, fight now
    if (p.canSee && p.targetDist < 6) { this.setState('engage'); return; }
    if (this.arrived || Math.hypot(this.cover.pos.x - this.pos.x, this.cover.pos.z - this.pos.z) < 0.35) {
      this.stop();
      this.setState('cover', 'hide');
      this.coverPeeks = 0;
      this.subDur = 0.5 + this.rng() * 0.8;
      return;
    }
    if (this.stateTime > 12) { this.director.cover.release(this); this.setState('engage'); }
  }

  thinkCover(dt) {
    const p = this.perception, cp = this.cover;
    if (!cp) { this.setState('engage'); return; }
    const threat = this.threatEye(_w);
    const low = cp.height === 'low';
    // periodic compromise check: is our hidden head visible from the threat? (flanked)
    this.compT = (this.compT ?? 0) - dt;
    if (this.compT <= 0) {
      this.compT = 0.45 + this.rng() * 0.2;
      const dTh = Math.hypot(threat.x - this.pos.x, threat.z - this.pos.z);
      if (dTh < 5 && p.canSee) { this.director.cover.release(this); this.setState('engage'); return; }
      if (p.infoAge() < 3) {
        const facing = ((threat.x - cp.pos.x) * cp.normal.x + (threat.z - cp.pos.z) * cp.normal.z) / (dTh + 1e-3);
        if (facing < 0.1 || (this.sub === 'hide' && !this.director.cover.protects(cp, threat))) {
          this.squad?.callout('flank', this);
          if (!this.seekCover('default', cp)) { this.director.cover.release(this); this.setState('engage'); }
          return;
        }
      }
    }

    const rx = -cp.normal.z, rz = cp.normal.x;
    if (this.sub === 'hide') {
      this.crouchTarget = low ? 1 : (this.reloading > 0 ? 0.7 : 0.35);
      this.leanTarget = 0;
      this.peekOffset.set(0, 0, 0);
      const ready = this.reloading <= 0 && this.subTime > this.subDur && this.suppression < 0.8;
      if (ready) {
        this.setSub('peek');
        this.coverPeeks++;
        this.subDur = (this.role === 'anchor' ? 2.2 : 1.6) + this.rng() * 1.2;
        this.burstCd = Math.min(this.burstCd, 0.15 + this.rng() * 0.2);
      }
    } else { // peek
      if (low) {
        // pop up over the wall, sometimes shoulder-lean around its edge
        if (this.subTime < 0.05) { this.peekPose = this.rng(); }
        this.crouchTarget = this.peekPose < 0.35 ? 0.3 : 0.02;
        this.leanTarget = this.peekPose > 0.75 ? (this.peekPose > 0.875 ? 0.6 : -0.6) : 0;
        this.peekOffset.set(0, 0, 0);
      }
      else {
        const s = cp.side || 1;
        this.crouchTarget = 0;
        this.leanTarget = s;
        this.crouchTarget = (this.id % 2) ? 0 : 0.45; // stagger: some lean out crouched
        this.peekOffset.set(rx * s * 0.6, 0, rz * s * 0.6);
      }
      const hitRecently = this.now - this.lastHitTime < 0.4;
      const done = this.subTime > this.subDur && !this.firing;
      if (done || hitRecently || this.mag <= 0 || this.suppression > 1.2) {
        this.setSub('hide');
        this.subDur = (this.role === 'anchor' ? 0.7 : 1.1) + this.rng() * 1.3 + this.suppression * 1.5;
        if (this.mag < this.magSize * 0.35) this.startReload();
      }
    }
  }

  thinkEngage(dt) {
    const p = this.perception;
    this.leanTarget = 0;
    this.peekOffset.set(0, 0, 0);
    if (this.hasGoal && !this.arrived) { /* finishing a strafe step */ } else this.stop();
    // strafe a little while fighting in the open
    this.strafeT -= dt;
    if (this.strafeT <= 0 && this.director.nav) {
      this.strafeT = 1.2 + this.rng() * 1.6;
      const toT = Math.atan2(p.lastKnown.x - this.pos.x, p.lastKnown.z - this.pos.z);
      const side = this.rng() < 0.5 ? -1 : 1;
      const a = toT + side * (Math.PI / 2) + (this.rng() - 0.5) * 0.6;
      const r = 1.5 + this.rng() * 2;
      const tx = this.pos.x + Math.sin(a) * r, tz = this.pos.z + Math.cos(a) * r;
      if (this.director.nav.walkLine(this.pos.x, this.pos.z, tx, tz)) this.moveTo(tx, tz, 'strafe');
      this.crouchTarget = this.rng() < 0.6 ? 0.85 : 0.3;
    }
    if (!p.hasInfo()) { this.setState('hunt'); return; }
    if (!p.canSee && p.now - p.lastSeenTime > 2.5) {
      if (this.seekCover('default')) return;
      if (this.stateTime > 3) this.startSearch();
      return;
    }
    // look for cover periodically (not when the target is right in our face)
    if (this.stateTime > 1.0 && p.targetDist > 6) {
      this.stateTime = 0;
      const d = Math.hypot(p.lastKnown.x - this.pos.x, p.lastKnown.z - this.pos.z);
      if (d > 36) { this.startApproach(); return; }
      this.seekCover('default');
    }
  }

  startFlank() {
    const d = this.director;
    const ok = d.planFlank(this, this.flankGoal);
    if (!ok) { this.squad?.flankFailed(this); return false; }
    d.cover.release(this);
    this.peekOffset.set(0, 0, 0);
    const player = this.game.player, fy = player.yaw ?? 0;
    this.flankBias = this.flankBias ?? { px: 0, pz: 0, fx: 0, fz: 0, cos: Math.cos(1.0), weight: 7, radius: 40 };
    const b = this.flankBias;
    b.px = this.perception.lastKnown.x; b.pz = this.perception.lastKnown.z;
    // assume the player looks at the squad anchor if we don't know better; mix with real facing
    const anc = this.squad?.anchorPos(this) ?? null;
    let fx = -Math.sin(fy), fz = -Math.cos(fy);
    if (anc) { const ax = anc.x - b.px, az = anc.z - b.pz, l = Math.hypot(ax, az) || 1; fx = fx * 0.4 + ax / l * 0.6; fz = fz * 0.4 + az / l * 0.6; }
    const l = Math.hypot(fx, fz) || 1; b.fx = fx / l; b.fz = fz / l;
    this.moveTo(this.flankGoal.x, this.flankGoal.z, 'run', { force: true, bias: b });
    this.setState('flank');
    this.squad?.callout('flank', this);
    return true;
  }

  thinkFlank(dt) {
    const p = this.perception;
    this.leanTarget = 0;
    const left = this.distToGoal();
    this.crouchTarget = left < 5 ? 0.7 : 0; // crouch-walk the last metres
    if (left < 5 && this.moveMode === 'run') this.moveMode = 'crouch';
    if (this.pathFailed) { this.squad?.flankFailed(this); this.setState('engage'); return; }
    if (p.canSee && p.targetDist < 7) { this.setState('engage'); return; }
    if (this.arrived) {
      this.squad?.flankDone(this);
      this.setState('engage');
      this.strafeT = 2.5; // hold the flank position briefly before strafing
      return;
    }
    if (this.stateTime > 25) { this.squad?.flankFailed(this); this.setState('engage'); }
  }

  startSearch() {
    const p = this.perception;
    this.director.cover.release(this);
    this.peekOffset.set(0, 0, 0);
    const a = this.rng() * Math.PI * 2, r = 1 + this.rng() * 2.5;
    this.moveTo(p.lastKnown.x + Math.cos(a) * r, p.lastKnown.z + Math.sin(a) * r, 'jog', { force: true });
    this.setState('search');
  }

  thinkSearch(dt) {
    const p = this.perception;
    this.crouchTarget = 0; this.leanTarget = 0;
    if (p.canSee) { if (!this.seekCover('default')) this.setState('engage'); return; }
    if (this.distToGoal() < 6) this.moveMode = 'walk';
    if (this.arrived || this.pathFailed) {
      this.searchLook += dt;
      if (this.searchLook > 3.5) { this.searchLook = 0; p.aware = p.infoAge() < p.memorySpan; this.setState('hunt'); }
    }
    if (this.stateTime > 20) this.setState('hunt');
  }

  // -------------------------------------------------------- aim / weapon
  updateAim(dt) {
    const p = this.perception;
    let tx, ty, tz, haveAim = false;
    const player = this.game.player;
    if (p.canSee && player) {
      const e = player.eye ?? player.position;
      tx = e.x; ty = e.y - 0.45; tz = e.z; haveAim = true;
    } else if (p.hasInfo() && this.state !== 'hunt') {
      tx = p.lastKnown.x; ty = p.lastKnown.y + 1.2; tz = p.lastKnown.z; haveAim = true;
    }
    let wantYaw = this.aimYaw, wantPitch = 0;
    const moving = this.vel.x * this.vel.x + this.vel.z * this.vel.z > 0.3;
    if (haveAim && (this.state !== 'flank' || p.canSee) && !(this.state === 'search' && !this.arrived) && !((this.state === 'moveCover' || this.state === 'approach') && !p.canSee)) {
      this.getEye(_m);
      const dx = tx - _m.x, dz = tz - _m.z;
      wantYaw = Math.atan2(-dx, -dz);
      wantPitch = Math.atan2(ty - _m.y, Math.hypot(dx, dz));
    } else if (moving) {
      wantYaw = Math.atan2(-this.vel.x, -this.vel.z);
    } else if (this.state === 'search' && this.arrived) {
      wantYaw = this.aimYaw + Math.sin(this.stateTime * 1.3) * dt * 1.5;
    } else if (this.state === 'cover' && this.cover) {
      wantYaw = Math.atan2(-this.cover.normal.x, -this.cover.normal.z);
    }
    const turn = (p.canSee ? 7 : 4.5) * dt;
    this.aimYaw += THREE.MathUtils.clamp(wrapAngle(wantYaw - this.aimYaw), -turn, turn);
    this.aimPitch += (wantPitch - this.aimPitch) * Math.min(1, dt * 8);
    // body yaw: follow aim when combat-aiming, otherwise movement direction
    let bodyYaw = this.aimYaw;
    if (moving && !(haveAim && p.canSee) && this.state !== 'cover') bodyYaw = Math.atan2(-this.vel.x, -this.vel.z);
    this.yaw += wrapAngle(bodyYaw - this.yaw) * Math.min(1, dt * 7);
    this.yaw = wrapAngle(this.yaw);
  }

  startReload() {
    if (this.reloading > 0 || this.mag === this.magSize) return;
    this.reloading = 2.3 + this.rng() * 0.4;
    this.burstLeft = 0;
    this.squad?.callout('reloading', this);
    this.game.events.emit('weapon:reload', { stage: 'start', weaponId: 'ar', ownerTag: 'enemy', owner: this });
  }

  /** May we shoot now? LOS from muzzle to target point, no squadmate in the line, state allows it. */
  canEngage() {
    const p = this.perception;
    if (!p.canShoot() || this.reloading > 0) return false;
    if (this.state === 'cover' && this.sub !== 'peek') return false;
    if (this.state === 'flank' && p.targetDist > 7) return false;
    if (this.state === 'search' && !p.canSee) return false;
    if ((this.state === 'moveCover' || this.state === 'approach') && (p.targetDist > 30 || !this.fireOnMove)) return false;
    // facing roughly at the target
    const player = this.game.player;
    const e = player.eye ?? player.position;
    const wantYaw = Math.atan2(-(e.x - this.pos.x), -(e.z - this.pos.z));
    if (Math.abs(wrapAngle(wantYaw - this.aimYaw)) > 0.35) return false;
    return true;
  }

  lineClear(from, to) {
    if (!this.director.los.clear(from, to)) return false;
    // squadmates (and any enemy) in the line of fire
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    for (const o of this.director.enemies) {
      if (o === this || !o.alive) continue;
      const ox = o.pos.x - from.x, oy = o.pos.y + 1.1 - from.y, oz = o.pos.z - from.z;
      const t = (ox * dx + oy * dy + oz * dz) / len2;
      if (t <= 0 || t >= 1) continue;
      const cx = ox - dx * t, cy = oy - dy * t, cz = oz - dz * t;
      if (cx * cx + cz * cz < 0.75 * 0.75 && Math.abs(cy) < 1.1) return false;
    }
    return true;
  }

  updateWeapon(dt) {
    this.firing = false;
    if (this.reloading > 0) {
      const before = this.reloading;
      this.reloading -= dt;
      if (before > 1.2 && this.reloading <= 1.2) this.game.events.emit('weapon:reload', { stage: 'magin', weaponId: 'ar', ownerTag: 'enemy', owner: this });
      if (this.reloading <= 0) { this.mag = this.magSize; this.reloading = 0; }
      return;
    }
    this.shotCd -= dt; this.burstCd -= dt;
    if (this.mag <= 0) { this.startReload(); return; }
    const engage = this.canEngage();
    if (!engage) { this.burstLeft = 0; this.firingT = Math.max(0, this.firingT - dt * 2); return; }
    if (this.burstLeft <= 0) {
      if (this.burstCd > 0) return;
      this.burstLeft = 3 + Math.floor(this.rng() * 4); // 3..6
    }
    if (this.shotCd > 0) { this.firing = true; return; }
    // aim point & LOS (never shoot through walls / squadmates)
    const player = this.game.player;
    const e = player.eye ?? player.position;
    const crouched = player.state?.crouching || player.state?.sliding;
    _aim.set(e.x, e.y - (crouched ? 0.3 : 0.42), e.z);
    this.getMuzzle(_m);
    if (!this.lineClear(_m, _aim)) { this.burstLeft = 0; this.burstCd = 0.25; return; }
    // warning burst: the first ~0.8 s on a freshly acquired target deliberately cracks past the player's head
    if (this.perception.visibleTime < 0.8) {
      if (!this.warnSide) this.warnSide = this.rng() < 0.5 ? -1 : 1;
      const dx = _aim.x - _m.x, dz = _aim.z - _m.z, l = Math.hypot(dx, dz) || 1;
      const off = 0.9 + this.rng() * 0.5;
      _aim.x += (-dz / l) * off * this.warnSide; _aim.z += (dx / l) * off * this.warnSide; _aim.y += 0.25;
    } else this.warnSide = 0;
    this.fireShot(_m, _aim);
    this.firing = true;
    this.burstLeft--;
    this.shotCd = 60 / 620 * (0.92 + this.rng() * 0.16);
    if (this.burstLeft <= 0) this.burstCd = (0.45 + this.rng() * 0.75) * this.director.difficulty.burstGapScale;
  }

  /** accuracy cone: tightens with time-on-target, widens with player speed / slide / own movement / suppression */
  spreadRad() {
    const p = this.perception, player = this.game.player;
    const diff = this.director.difficulty;
    const settle = Math.min(1, p.visibleTime / 3.5);
    let deg = 5.0 - 3.0 * settle;                 // 5.0° -> 2.0°
    const pv = player.velocity;
    const pspeed = pv ? Math.hypot(pv.x, pv.z) : 0;
    deg += pspeed * 0.32;
    if (player.state?.sliding) deg += 2.2;
    if (player.state?.sprinting) deg += 0.8;
    const myspeed = Math.hypot(this.vel.x, this.vel.z);
    deg += myspeed * 0.55;
    deg += this.suppression * 1.6;
    if (this.shots === 0) deg += 1.5;             // first round of an engagement goes wide
    // damage pacing (CoD-style): right after the player took a hit, everyone else's aim is worse for a moment
    const sinceHit = this.now - this.director.lastPlayerHit;
    if (sinceHit < 0.35) deg *= 1.7;
    return THREE.MathUtils.degToRad(deg * diff.spreadScale);
  }

  fireShot(from, to) {
    const rng = this.rng;
    _dir.subVectors(to, from).normalize();
    // random point in cone (approx. gaussian radial)
    const s = this.spreadRad();
    const r = s * Math.sqrt(-2 * Math.log(1 - rng() * 0.999)) * 0.55;
    const a = rng() * Math.PI * 2;
    _v.set(-_dir.z, 0, _dir.x);
    if (_v.lengthSq() < 1e-6) _v.set(1, 0, 0);
    _v.normalize();
    _w.crossVectors(_dir, _v).normalize();
    _dir.addScaledVector(_v, Math.cos(a) * r).addScaledVector(_w, Math.sin(a) * r).normalize();
    const diff = this.director.difficulty;
    const origin = from.clone(), dir = _dir.clone();
    this.mag--; this.shots++;
    const fire = this.game.ballistics?.fire;
    if (fire) {
      this.game.ballistics.fire({
        origin, dir, speed: 715, damage: diff.damage, falloff: [{ dist: 25, mult: 1 }, { dist: 60, mult: 0.7 }],
        gravityScale: 1, owner: this, ownerTag: 'enemy', weaponId: 'ar',
        mask: BULLET_MASK | G.PLAYER, excludeCollider: this.collider, predicate: this._bulletPred, tracer: true,
      });
    }
    this.game.events.emit('weapon:fire', { pos: origin, dir, weaponId: 'ar', ownerTag: 'enemy', owner: this, suppressed: false });
    this.director.stats.shots++;
  }

  // -------------------------------------------------------- damage
  takeDamage(info) {
    if (!this.alive) return { killed: false, headshot: false };
    if (info.sourceTag === 'enemy') return { killed: false, headshot: false };
    const part = info.part ?? 'torso';
    const mult = PART_MULT[part] ?? 1;
    const dmg = (info.amount ?? 0) * mult;
    this.health -= dmg;
    this.lastHitTime = this.now;
    this.suppression = Math.min(2, this.suppression + 0.6);
    const headshot = part === 'head';
    // instant awareness of the shooter
    const src = info.source?.position ?? this.game.player?.position;
    if (src) { this.perception.inform(src, { instant: true }); this.squad?.report(src, this); }
    if (this.health <= 0) {
      this.die(info, headshot);
      return { killed: true, headshot };
    }
    this.humanoid?.hitReact?.({ part, dir: info.dir, point: info.point, force: dmg });
    // break the current burst; get out of the open if we're exposed
    this.burstLeft = 0; this.burstCd = Math.max(this.burstCd, 0.25);
    if (this.state === 'hunt' || this.state === 'search') { if (!this.seekCover('default')) this.setState('engage'); }
    return { killed: false, headshot };
  }

  die(info, headshot) {
    this.alive = false;
    this.health = 0;
    this.stop();
    this.director.cover.release(this);
    this.state = 'dead';
    const h = this.humanoid;
    if (h?.die) {
      try { h.die({ part: info.part ?? 'torso', dir: info.dir, point: info.point, force: (info.amount ?? 30) * (headshot ? 1.5 : 1) }); }
      catch (e) { console.error('[ai] die failed', e); }
    } else if (h) { h.dispose?.(); }
    this.removeCapsule();
    this.director.onEnemyDied(this, headshot, info.source);
  }

  removeCapsule() {
    if (!this.body) return;
    this.game.physics.removeBody(this.body);
    this.body = null; this.collider = null;
  }

  /** hard removal (wave reset) */
  dispose() {
    if (this.pathReq) this.pathReq.cancelled = true;
    this.director.cover.release(this);
    this.removeCapsule();
    if (this.alive) this.humanoid?.dispose?.();
    this.alive = false;
  }

  // -------------------------------------------------------- animation
  animate(dt) {
    this.crouch += (this.crouchTarget - this.crouch) * Math.min(1, dt * 6);
    this.lean += (this.leanTarget - this.lean) * Math.min(1, dt * 7);
    // interpolate between fixed steps for smooth visuals
    const alpha = THREE.MathUtils.clamp((this.game._acc ?? 0) * 60, 0, 1);
    this.renderPos.lerpVectors(this.prevPos, this.pos, alpha);
    const h = this.humanoid;
    if (h) {
      if (h.setTransform) h.setTransform(this.renderPos, this.yaw);
      else if (h.root) { h.root.position.copy(this.renderPos); h.root.rotation.y = this.yaw; }
      const aiming = this.perception.canSee || this.state === 'cover' || this.state === 'engage';
      h.update?.(dt, { velocity: this.vel, aimYaw: this.aimYaw, aimPitch: this.aimPitch, crouch: this.crouch,
        aiming, firing: this.firing, lean: this.lean, reloading: this.reloading > 0 });
    }
    // footsteps (audio) when moving and near the player
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp > 0.4) {
      this.stepAcc += sp * dt;
      const stride = sp > 3.5 ? 1.5 : 1.05;
      if (this.stepAcc > stride) {
        this.stepAcc = 0;
        const pp = this.game.player?.position;
        if (!pp || this.pos.distanceToSquared(pp) < 35 * 35) {
          const surface = this.game.world?.surfaceAt?.(this.pos) ?? 'concrete';
          this.game.events.emit('enemy:footstep', { pos: this.pos, surface, entity: this, speed: sp, crouch: this.crouch > 0.5 });
        }
      }
    }
  }
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
