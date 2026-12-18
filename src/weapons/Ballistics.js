import * as THREE from 'three';
import { BULLET_MASK, groups, G } from '../core/Physics.js';
import { WeaponFX } from './FX.js';
import { falloffMult } from './defs.js';

// Simulated projectiles: real muzzle velocity, gravity drop, per-frame swept raycasts (no tunnelling),
// distance damage falloff, thin-surface penetration, tracers, near-miss whiz events. Fully pooled.

const POOL = 320;
const MAX_LIFE = 2.5;        // s
const MAX_DIST = 700;        // m
const GRAV = 9.81;
const WHIZ_RADIUS = 2.0;
const PENETRABLE = { glass: 0.85, wood: 0.6, plaster: 0.55, fabric: 0.9, cardboard: 0.85, plastic: 0.75 };

class Projectile {
  constructor() {
    this.alive = false;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.prev = new THREE.Vector3();
    this.visOff = new THREE.Vector3(); // tracer visual offset (muzzle - eye), decays with distance
    this.dir = new THREE.Vector3();
    this.damage = 0; this.falloff = null; this.owner = null; this.ownerTag = 'player'; this.weaponId = '';
    this.mask = BULLET_MASK; this.excludeCollider = undefined; this.predicate = undefined;
    this.travelled = 0; this.age = 0; this.tracer = -1; this.whizzed = false; this.pens = 0; this.penCollider = null;
    this.gravityScale = 1;
  }
}

const _seg = new THREE.Vector3(), _d = new THREE.Vector3(), _pt = new THREE.Vector3(), _n = new THREE.Vector3();
const _from = new THREE.Vector3(), _head = new THREE.Vector3(), _tail = new THREE.Vector3(), _c = new THREE.Vector3();

export class Ballistics {
  constructor(game) {
    this.game = game;
    this.pool = [];
    for (let i = 0; i < POOL; i++) this.pool.push(new Projectile());
    this.active = [];            // indices list (array of Projectile refs), swap-remove
    this.fx = new WeaponFX(game);
    this.shotsFired = 0;
    this._ray = new game.physics.R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  }

  /**
   * fire({ origin, dir, speed, damage, falloff?, gravityScale=1, owner, ownerTag, weaponId, mask?, excludeCollider?,
   *        predicate?, tracer?, visualOrigin? })  -> projectile or null
   */
  fire(shot) {
    let p = null;
    for (let i = 0; i < POOL; i++) { const c = this.pool[(this._next = ((this._next ?? 0) + 1) % POOL)]; if (!c.alive) { p = c; break; } }
    if (!p) { // recycle oldest
      p = this.active[0]; this._kill(0);
    }
    p.alive = true;
    p.pos.copy(shot.origin); p.prev.copy(shot.origin);
    p.dir.copy(shot.dir).normalize();
    p.vel.copy(p.dir).multiplyScalar(shot.speed ?? 880);
    p.damage = shot.damage ?? 25; p.falloff = shot.falloff ?? null;
    p.gravityScale = shot.gravityScale ?? 1;
    p.owner = shot.owner ?? null; p.ownerTag = shot.ownerTag ?? 'enemy'; p.weaponId = shot.weaponId ?? '';
    p.mask = shot.mask ?? (p.ownerTag === 'enemy' ? (BULLET_MASK | G.PLAYER) : BULLET_MASK);
    p.excludeCollider = shot.excludeCollider; p.predicate = shot.predicate;
    p.travelled = 0; p.age = 0; p.whizzed = false; p.pens = 0; p.penCollider = null;
    if (shot.visualOrigin) p.visOff.subVectors(shot.visualOrigin, shot.origin); else p.visOff.set(0, 0, 0);
    p.tracer = shot.tracer ? this.fx.allocTracer() : -1;
    this.active.push(p);
    this.shotsFired++;
    return p;
  }

  _kill(idx) {
    const p = this.active[idx];
    p.alive = false;
    if (p.tracer >= 0) { this.fx.freeTracer(p.tracer); p.tracer = -1; }
    p.owner = null; p.predicate = undefined; p.excludeCollider = undefined; p.falloff = null; p.penCollider = null;
    const last = this.active.pop();
    if (idx < this.active.length) this.active[idx] = last;
  }

  _cast(origin, dir, len, p) {
    const ph = this.game.physics, R = ph.R, ray = this._ray;
    ray.origin.x = origin.x; ray.origin.y = origin.y; ray.origin.z = origin.z;
    ray.dir.x = dir.x; ray.dir.y = dir.y; ray.dir.z = dir.z;
    const pc = p.penCollider;
    let pred = p.predicate;
    if (pc) pred = p.predicate ? (c) => c.handle !== pc.handle && p.predicate(c) : (c) => c.handle !== pc.handle;
    return ph.world.castRayAndGetNormal(ray, len, true, 0, groups(G.ALL, p.mask), p.excludeCollider, undefined, pred);
  }

  update(dt) {
    const game = this.game;
    const eye = game.player?.eye;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      p.prev.copy(p.pos);
      p.vel.y -= GRAV * p.gravityScale * dt;
      p.pos.addScaledVector(p.vel, dt);
      _seg.subVectors(p.pos, p.prev);
      let segLen = _seg.length();
      if (segLen < 1e-6) continue;
      _d.copy(_seg).divideScalar(segLen);
      let from = p.prev, dead = false, guard = 0;
      // swept cast; loop to allow penetrations within the same frame
      while (guard++ < 4) {
        const hit = this._cast(from, _d, segLen, p);
        if (!hit) break;
        const toi = hit.timeOfImpact ?? hit.toi;
        _pt.set(from.x + _d.x * toi, from.y + _d.y * toi, from.z + _d.z * toi);
        _n.set(hit.normal.x, hit.normal.y, hit.normal.z);
        const dist = p.travelled + _pt.distanceTo(p.prev);
        const meta = game.physics.getMeta(hit.collider) ?? {};
        const res = this._onHit(p, _pt, _n, meta, hit.collider, dist);
        if (res === 'stop') { dead = true; p.pos.copy(_pt); break; }
        // penetrated: continue from the hit point excluding that collider
        p.penCollider = hit.collider;
        segLen -= toi; from = _from.copy(_pt);
        if (segLen <= 1e-4) break;
      }
      if (!dead && p.ownerTag !== 'player' && !p.whizzed && eye) this._whiz(p, eye);
      p.travelled += _seg.length() * (dead ? 0 : 1);
      // tracer
      if (p.tracer >= 0) {
        const decay = Math.exp(-p.travelled / 12);
        _head.copy(p.pos).addScaledVector(p.visOff, decay);
        const len = Math.min(p.travelled, 9 + p.vel.length() * 0.004);
        _tail.copy(_head).addScaledVector(_d, -len);
        if (p.travelled < 0.5) _tail.copy(_head);
        this.fx.setTracer(p.tracer, _head, _tail, 0.02, dead ? 0 : (p.travelled < 4 ? 0.4 : 1));
      }
      if (dead || p.age > MAX_LIFE || p.travelled > MAX_DIST || p.pos.y < -50) this._kill(i);
    }
    this.fx.update(dt);
  }

  _whiz(p, eye) {
    // closest point on segment prev->pos to the eye
    _c.subVectors(eye, p.prev);
    const L = _seg.length();
    let t = _c.dot(_d); t = Math.max(0, Math.min(L, t));
    _pt.copy(p.prev).addScaledVector(_d, t);
    if (_pt.distanceToSquared(eye) < WHIZ_RADIUS * WHIZ_RADIUS && t > 0 && t < L) {
      p.whizzed = true;
      this.game.events.emit('bullet:whiz', { point: _pt.clone(), dir: _d.clone() });
    }
  }

  /** returns 'stop' or 'pen' */
  _onHit(p, point, normal, meta, collider, dist) {
    const game = this.game;
    const surface = meta.surface ?? 'concrete';
    const entity = meta.entity ?? null;
    const dmg = p.damage * falloffMult(p.falloff, dist);
    let result = null;
    if (entity?.takeDamage && entity !== p.owner) {
      try {
        result = entity.takeDamage({ amount: dmg, part: meta.part ?? 'torso', point: point.clone(), dir: _d.clone(), source: p.owner,
          sourceTag: p.ownerTag, weaponId: p.weaponId, normal: normal.clone(), distance: dist });
      } catch (e) { console.error('[ballistics] takeDamage threw', e); }
      if (p.ownerTag === 'player') {
        game.events.emit('hit:confirm', { entity, part: meta.part ?? 'torso', killed: !!result?.killed, headshot: !!result?.headshot || meta.part === 'head', damage: dmg });
      }
    }
    game.events.emit('bullet:impact', { point: point.clone(), normal: normal.clone(), surface, entity, ownerTag: p.ownerTag, dir: _d.clone() });
    const isFlesh = surface === 'flesh';
    this.fx.impact(point, normal, surface, _d, { decal: !entity && !isFlesh, collider, scale: isFlesh && meta.part === 'head' ? 1.4 : 1 });
    // penetration
    const pen = meta.penetrable ?? (entity ? 0 : PENETRABLE[surface] ?? 0);
    if (pen > 0 && p.pens < 2 && !isFlesh && collider) {
      // only thin surfaces: measure thickness by casting back from 0.3 m behind the entry point
      const ray = this._ray, probe = 0.3;
      ray.origin.x = point.x + _d.x * probe; ray.origin.y = point.y + _d.y * probe; ray.origin.z = point.z + _d.z * probe;
      ray.dir.x = -_d.x; ray.dir.y = -_d.y; ray.dir.z = -_d.z;
      let toi = null;
      try { toi = collider.castRay(ray, probe, true); } catch { toi = 0; }
      if (toi == null || toi <= 0.0001) return 'stop'; // probe point inside the solid -> too thick
      const thickness = probe - toi;
      if (thickness > 0.25) return 'stop';
      // exit puff
      _n.copy(_d);
      this.fx.impact(_c.set(ray.origin.x - _d.x * toi, ray.origin.y - _d.y * toi, ray.origin.z - _d.z * toi), _n, surface, _d, { decal: true, collider, scale: 0.7 });
      p.pens++;
      p.damage *= pen * 0.8;
      p.vel.multiplyScalar(0.8);
      if (p.damage < 4) return 'stop';
      return 'pen';
    }
    return 'stop';
  }

  stats() { return { active: this.active.length, pool: POOL, fired: this.shotsFired, ...this.fx.stats() }; }
}
