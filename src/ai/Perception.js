import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';

/**
 * Shared, allocation-free LOS helper (reuses one Rapier Ray). WORLD-only by default.
 */
export class LOS {
  constructor(physics) {
    this.physics = physics;
    const R = physics.R;
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    this.flags = R.QueryFilterFlags.EXCLUDE_SENSORS;
    this.grpWorld = groups(G.ALL, G.WORLD);
    this.count = 0; // raycasts issued (stats)
  }
  /** true when the segment a->b is free of WORLD geometry */
  clear(a, b, grp = this.grpWorld) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return true;
    const r = this.ray;
    r.origin.x = a.x; r.origin.y = a.y; r.origin.z = a.z;
    r.dir.x = dx / len; r.dir.y = dy / len; r.dir.z = dz / len;
    this.count++;
    return this.physics.world.castRay(r, len, true, this.flags, grp) == null;
  }
  clearXYZ(ax, ay, az, bx, by, bz) {
    _a.set(ax, ay, az); _b.set(bx, by, bz);
    return this.clear(_a, _b);
  }
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _eye = new THREE.Vector3(), _tgt = new THREE.Vector3();

/**
 * Per-enemy senses: vision cone + staggered LOS rays, hearing, memory with decay, CoD-style reaction delay.
 */
export class Perception {
  constructor(enemy, rng) {
    this.enemy = enemy;
    this.rng = rng;
    this.fovCos = Math.cos(THREE.MathUtils.degToRad(110 / 2));
    this.range = 60;
    this.interval = 0.16;
    this.timer = rng() * this.interval; // stagger
    this.canSee = false;
    this.seeHead = false;
    this.aware = false;           // knows the player exists / roughly where
    this.lastKnown = new THREE.Vector3();
    this.hasLastKnown = false;
    this.lastKnownTime = -1e9;    // when lastKnown was refreshed (seen / heard / reported)
    this.lastSeenTime = -1e9;
    this.firstSeenTime = -1e9;
    this.visibleTime = 0;         // continuous time the target has been visible
    this.reactionAt = Infinity;   // game time after which we're allowed to shoot
    this.memorySpan = 14;         // seconds before lastKnown is forgotten
    this.targetDist = Infinity;
  }

  get now() { return this.enemy.game.time; }

  /** Information age in seconds */
  infoAge() { return this.now - this.lastKnownTime; }
  /** Fresh enough to act on */
  hasInfo() { return this.hasLastKnown && this.infoAge() < this.memorySpan; }

  /** Learn about the player's position without seeing them (hearing / squad report / damage). */
  inform(pos, { instant = false, noise = 0 } = {}) {
    const rng = this.rng;
    this.lastKnown.set(pos.x + (rng() - 0.5) * 2 * noise, pos.y, pos.z + (rng() - 0.5) * 2 * noise);
    this.hasLastKnown = true;
    this.lastKnownTime = this.now;
    if (!this.aware) {
      this.aware = true;
      this.enemy.onAlert?.(instant);
    }
  }

  update(dt) {
    const e = this.enemy, game = e.game, player = game.player;
    this.visibleTime = this.canSee ? this.visibleTime + dt : 0;
    if (this.canSee) {
      // continuous tracking while visible (rays are staggered, position tracking is not)
      this._playerAim(_tgt);
      this.lastKnown.copy(player.position ?? _tgt);
      this.lastKnownTime = this.now;
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer += this.interval * (0.85 + this.rng() * 0.3);

    const wasSeeing = this.canSee;
    this.canSee = false; this.seeHead = false;
    if (!player || player.alive === false) { this.targetDist = Infinity; return; }
    e.getEye(_eye);
    const pe = player.eye ?? _tgt.copy(player.position).setY(player.position.y + 1.6);
    const dx = pe.x - _eye.x, dy = pe.y - _eye.y, dz = pe.z - _eye.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    this.targetDist = dist;
    if (dist > this.range) return;
    // vision cone around the head/aim direction (in combat the head turns, so use aim yaw)
    const yaw = e.aimYaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const hd = Math.hypot(dx, dz) || 1e-3;
    const cos = (dx * fx + dz * fz) / hd;
    const close = dist < 3.5 || (this.aware && this.infoAge() < 2.5 && dist < 14); // peripheral when alert
    if (cos < this.fovCos && !close) return;
    const los = e.director.los;
    let vis = los.clear(_eye, pe);
    if (vis) this.seeHead = true;
    else {
      // chest check (player partly behind low cover still shows head... and vice versa for overhangs)
      _tgt.copy(pe); _tgt.y -= 0.55;
      vis = los.clear(_eye, _tgt);
    }
    if (!vis) return;
    this.canSee = true;
    this.lastSeenTime = this.now;
    if (!wasSeeing) {
      // (re)acquisition: CoD-fair reaction delay before the first shot
      const fresh = this.now - this.firstSeenTime > 4 || this.firstSeenTime < 0;
      const lo = fresh ? 0.25 : 0.18, hi = fresh ? 0.6 : 0.38;
      const k = THREE.MathUtils.clamp(dist / 40, 0, 1);
      this.reactionAt = this.now + lo + (hi - lo) * (0.5 * k + 0.5 * this.rng()) * e.director.difficulty.reactionScale;
      if (fresh) this.firstSeenTime = this.now;
    }
    this.lastKnown.copy(player.position ?? pe);
    this.hasLastKnown = true;
    this.lastKnownTime = this.now;
    if (!this.aware) { this.aware = true; e.onAlert?.(false); }
    e.squad?.report(this.lastKnown, e);
  }

  canShoot() { return this.canSee && this.now >= this.reactionAt; }

  _playerAim(out) {
    const p = this.enemy.game.player;
    return out.copy(p.eye ?? p.position);
  }
}
