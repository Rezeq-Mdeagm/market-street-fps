import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';
import { B, BONE_COUNT, DIM, RAGDOLL_BODIES, RAGDOLL_JOINTS } from './rig.js';

// Rapier ragdolls built from the current animated pose. One dynamic body per major segment, spherical joints with soft
// "muscle tone" motors (spine/neck/shoulders/hips) and limited revolute hinges for knees and elbows. Self-collision is
// disabled per ragdoll via a dedicated solver-group bit (8 slots, which is also the ragdoll cap). Bodies freeze
// (become fixed) once settled; bullets hitting a corpse wake it and push it.

const MAX_RAGDOLLS = 8;
const SLOT_BIT0 = 7; // solver-group bits 7..14 are free (see core/Physics.js G)

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();

// ---- blood pool decal (shared texture/material/geometry, one mesh per corpse)
let BLOOD = null;
function bloodAssets() {
  if (BLOOD) return BLOOD;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256);
  // irregular blob: overlapping soft lobes + a few satellite drops
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 22; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 52, r = 26 + rnd() * 34;
    const cx = 128 + Math.cos(a) * d, cy = 128 + Math.sin(a) * d;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  }
  for (let i = 0; i < 14; i++) { const a = rnd() * Math.PI * 2, d = 85 + rnd() * 30; x.fillStyle = '#fff'; x.beginPath(); x.arc(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 2 + rnd() * 5, 0, Math.PI * 2); x.fill(); }
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.MeshStandardMaterial({ color: 0x5a0909, roughness: 0.06, metalness: 0.0, alphaMap: tex, transparent: true,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, opacity: 0.92 });
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  BLOOD = { mat, geo };
  return BLOOD;
}

export class RagdollManager {
  static get(game) {
    if (!game._ragdollMgr) { game._ragdollMgr = new RagdollManager(game); game.addSystem(game._ragdollMgr); }
    return game._ragdollMgr;
  }
  constructor(game) {
    this.game = game;
    this.list = [];
    this.slots = new Array(MAX_RAGDOLLS).fill(null);
    this.byCollider = new Map(); // collider handle -> { rd, body }
    game.events.on('bullet:impact', (e) => this._onImpact(e));
  }

  allocSlot() {
    let i = this.slots.indexOf(null);
    if (i < 0) { this.remove(this.list[0]); i = this.slots.indexOf(null); }
    return i;
  }

  add(rd) { this.list.push(rd); this.slots[rd.slot] = rd; }

  remove(rd) {
    if (!rd || rd.removed) return;
    rd.removed = true;
    const phys = this.game.physics;
    for (const b of rd.bodies) { if (!b) continue; for (let i = 0; i < b.numColliders(); i++) this.byCollider.delete(b.collider(i).handle); phys.removeBody(b); }
    if (rd.rifleBody) phys.removeBody(rd.rifleBody);
    if (rd.rifle) rd.rifle.parent?.remove(rd.rifle);
    if (rd.blood) rd.blood.parent?.remove(rd.blood);
    rd.humanoid._onRagdollRemoved?.();
    this.slots[rd.slot] = null;
    const i = this.list.indexOf(rd); if (i >= 0) this.list.splice(i, 1);
  }

  clear() { while (this.list.length) this.remove(this.list[0]); }

  _onImpact(e) {
    if (!e || e.entity || e.surface !== 'flesh' || !e.point || !this.list.length) return;
    // find the closest ragdoll body to the impact point
    let best = null, bd = 0.6 * 0.6;
    for (const rd of this.list) for (const b of rd.bodies) {
      if (!b) continue;
      const t = b.translation();
      const d = (t.x - e.point.x) ** 2 + (t.y - e.point.y) ** 2 + (t.z - e.point.z) ** 2;
      if (d < bd) { bd = d; best = [rd, b]; }
    }
    if (!best) return;
    const [rd, b] = best;
    if (rd.frozen) this._unfreeze(rd);
    const dir = e.dir ?? _v.set(0, 0, 0);
    b.applyImpulseAtPoint({ x: dir.x * 9, y: dir.y * 9 + 1, z: dir.z * 9 }, e.point, true);
    rd.settle = 0; rd.t = Math.min(rd.t, 3);
  }

  _unfreeze(rd) {
    const R = this.game.physics.R;
    for (const b of rd.bodies) if (b) b.setBodyType(R.RigidBodyType.Dynamic, true);
    rd.frozen = false;
  }

  update(dt) {
    const R = this.game.physics.R;
    for (const rd of this.list) {
      if (rd.frozen && rd.synced) continue;
      rd.t += dt;
      // settle detection
      let maxV = 0;
      for (const b of rd.bodies) {
        if (!b) continue;
        const lv = b.linvel(), av = b.angvel();
        maxV = Math.max(maxV, lv.x * lv.x + lv.y * lv.y + lv.z * lv.z, (av.x * av.x + av.y * av.y + av.z * av.z) * 0.05);
        // safety net: anything that tunnelled below the world gets lifted back
        const t = b.translation();
        if (t.y < -2 || !Number.isFinite(t.y)) { b.setTranslation({ x: Number.isFinite(t.x) ? t.x : 0, y: 0.3, z: Number.isFinite(t.z) ? t.z : 0 }, true); b.setLinvel({ x: 0, y: 0, z: 0 }, true); }
      }
      if (!rd.frozen) {
        rd.settle = maxV < 0.04 ? rd.settle + dt : 0;
        if ((rd.settle > 0.5 && rd.t > 1.2) || rd.t > 6) {
          for (const b of rd.bodies) if (b) { b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.setAngvel({ x: 0, y: 0, z: 0 }, false); b.setBodyType(R.RigidBodyType.Fixed, false); }
          rd.frozen = true; rd.synced = false;
        }
      }
      this._sync(rd);
      this._bleed(rd, dt);
      if (rd.frozen && rd.bloodDone) rd.synced = true;
      // rifle prop
      if (rd.rifleBody && rd.rifle) {
        const t = rd.rifleBody.translation(), r = rd.rifleBody.rotation();
        rd.rifle.position.set(t.x, t.y, t.z); rd.rifle.quaternion.set(r.x, r.y, r.z, r.w);
        if (rd.t > 6 && !rd.rifleFrozen && rd.rifleBody.isSleeping()) { rd.rifleFrozen = true; }
      }
    }
  }

  _bleed(rd, dt) {
    if (rd.t < 0.7 || rd.bloodDone) return;
    if (!rd.blood) {
      const c = rd.bodyOf[B.chest].translation();
      const hit = this.game.physics.raycast(_v.set(c.x, c.y + 0.3, c.z), _v2.set(0, -1, 0), 2.5, { mask: G.WORLD, includeSensors: false });
      if (!hit || hit.normal.y < 0.7) { rd.bloodDone = true; return; }
      const { mat, geo } = bloodAssets();
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(hit.point).y += 0.012; m.rotation.y = Math.random() * Math.PI * 2;
      m.receiveShadow = true; m.renderOrder = 1; m.scale.setScalar(0.01);
      this.game.scene.add(m); rd.blood = m; rd.bloodT = 0; rd.bloodSize = 1.5 + Math.random() * 0.6;
    }
    rd.bloodT += dt;
    const k = 1 - Math.exp(-rd.bloodT / 2.5);
    rd.blood.scale.setScalar(Math.max(0.01, rd.bloodSize * k));
    if (rd.bloodT > 12) rd.bloodDone = true;
  }

  /** Bodies -> bone world transforms -> humanoid bones (root follows the pelvis). */
  _sync(rd) {
    const h = rd.humanoid, wp = rd.wp, wq = rd.wq;
    for (const def of RAGDOLL_BODIES) {
      const b = rd.bodyOf[def.bone];
      const t = b.translation(), r = b.rotation();
      wp[def.bone].set(t.x, t.y, t.z); wq[def.bone].set(r.x, r.y, r.z, r.w);
    }
    // neck between chest and head
    wp[B.neck].set(0, DIM.chestLen, 0).applyQuaternion(wq[B.chest]).add(wp[B.chest]);
    wq[B.neck].slerpQuaternions(wq[B.chest], wq[B.head], 0.5);
    // hands / feet rigidly follow forearm / shin
    for (const [child, parent] of [[B.handL, B.farmL], [B.handR, B.farmR], [B.footL, B.shinL], [B.footR, B.shinR]]) {
      const rel = rd.rel[child];
      wq[child].multiplyQuaternions(wq[parent], rel.q);
      wp[child].copy(rel.p).applyQuaternion(wq[parent]).add(wp[parent]);
    }
    h._applyWorldPose(wp, wq);
  }
}

function shapeDesc(R, def) {
  let d;
  if (def.shape === 'box') d = R.ColliderDesc.cuboid(def.h[0], def.h[1], def.h[2]);
  else if (def.shape === 'ball') d = R.ColliderDesc.ball(def.r);
  else d = R.ColliderDesc.capsule(def.hh, def.r);
  return d.setTranslation(def.off[0], def.off[1], def.off[2]);
}

const PART_OF = { [B.head]: 'head', [B.chest]: 'torso', [B.spine]: 'torso', [B.pelvis]: 'pelvis',
  [B.uarmL]: 'arm', [B.uarmR]: 'arm', [B.farmL]: 'arm', [B.farmR]: 'arm', [B.thighL]: 'leg', [B.thighR]: 'leg', [B.shinL]: 'leg', [B.shinR]: 'leg' };

/**
 * Build a ragdoll for `h` (a Humanoid) using its current world pose (h._wp / h._wq) and per-bone velocity (h._wv).
 * info: { part, dir, point, force }
 */
export function createRagdoll(game, h, info = {}) {
  const mgr = RagdollManager.get(game);
  const R = game.physics.R, world = game.physics.world;
  const slot = mgr.allocSlot();
  const bit = 1 << (SLOT_BIT0 + slot);
  const collGroups = groups(G.RAGDOLL, G.WORLD | G.RAGDOLL | G.DEBRIS);
  const solverGroups = groups(bit, 0xffff & ~bit);
  const rd = { slot, humanoid: h, bodies: [], bodyOf: [], t: 0, settle: 0, frozen: false, synced: false,
    wp: Array.from({ length: BONE_COUNT }, () => new THREE.Vector3()), wq: Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion()), rel: [] };
  const wp = h._wp, wq = h._wq, wv = h._wv;

  for (const def of RAGDOLL_BODIES) {
    const p = wp[def.bone], q = wq[def.bone], v = wv[def.bone];
    const bd = R.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinvel(v.x, v.y, v.z).setLinearDamping(0.18).setAngularDamping(2.6).setCcdEnabled(true).setCanSleep(true);
    const body = world.createRigidBody(bd);
    const cd = shapeDesc(R, def).setDensity(985).setFriction(0.85).setRestitution(0.02)
      .setCollisionGroups(collGroups).setSolverGroups(solverGroups);
    const col = world.createCollider(cd, body);
    game.physics.setMeta(col, { surface: 'flesh', part: PART_OF[def.bone] });
    if (def.foot) {
      const fc = world.createCollider(R.ColliderDesc.cuboid(0.05, 0.04, 0.12).setTranslation(0, -DIM.shin - 0.035, -0.06)
        .setDensity(700).setFriction(0.9).setCollisionGroups(collGroups).setSolverGroups(solverGroups), body);
      game.physics.setMeta(fc, { surface: 'flesh', part: 'leg' });
    }
    rd.bodies.push(body); rd.bodyOf[def.bone] = body;
  }
  // joints
  for (const j of RAGDOLL_JOINTS) {
    const a = rd.bodyOf[j.a], b = rd.bodyOf[j.b];
    const anchorW = wp[j.anchorBone ?? j.b];
    _qi.copy(wq[j.a]).invert(); const a1 = _v.copy(anchorW).sub(wp[j.a]).applyQuaternion(_qi);
    const A1 = { x: a1.x, y: a1.y, z: a1.z };
    _qi.copy(wq[j.b]).invert(); const a2 = _v2.copy(anchorW).sub(wp[j.b]).applyQuaternion(_qi);
    const A2 = { x: a2.x, y: a2.y, z: a2.z };
    let joint;
    if (j.type === 'rev') {
      joint = world.createImpulseJoint(R.JointData.revolute(A1, A2, { x: 1, y: 0, z: 0 }), a, b, true);
      joint.setLimits(j.lo, j.hi);
      joint.configureMotorPosition?.(j.rest ?? 0, j.k ?? 2.5, j.c ?? 0.8);
    } else {
      joint = world.createImpulseJoint(R.JointData.spherical(A1, A2), a, b, true);
      for (const ax of [R.JointAxis.AngX, R.JointAxis.AngY, R.JointAxis.AngZ]) joint.configureMotorPosition?.(ax, ax === R.JointAxis.AngX ? (j.rx ?? 0) : 0, j.k, j.c);
    }
    joint.setContactsEnabled(false);
  }
  // rigid relative transforms for hands/feet
  for (const [child, parent] of [[B.handL, B.farmL], [B.handR, B.farmR], [B.footL, B.shinL], [B.footR, B.shinR]]) {
    _qi.copy(wq[parent]).invert();
    rd.rel[child] = { q: new THREE.Quaternion().multiplyQuaternions(_qi, wq[child]), p: new THREE.Vector3().subVectors(wp[child], wp[parent]).applyQuaternion(_qi) };
  }
  // bullet impulse at the hit point
  const dir = info.dir ? _v.copy(info.dir).normalize() : _v.set(0, 0, 0);
  if (dir.lengthSq() > 0) {
    const hitBone = { head: B.head, neck: B.head, torso: B.chest, pelvis: B.pelvis }[info.part];
    let body = hitBone != null ? rd.bodyOf[hitBone] : null;
    const pt = info.point ?? wp[B.chest];
    if (!body) {
      let bd = Infinity;
      for (const def of RAGDOLL_BODIES) { const d = wp[def.bone].distanceToSquared(pt); if (d < bd) { bd = d; body = rd.bodyOf[def.bone]; } }
    }
    const force = THREE.MathUtils.clamp(info.force ?? 35, 10, 150);
    const mag = (12 + force * 0.32) * (info.part === 'head' ? 0.55 : 1);
    body.applyImpulseAtPoint({ x: dir.x * mag, y: dir.y * mag + 2, z: dir.z * mag }, { x: pt.x, y: pt.y, z: pt.z }, true);
    // topple: upper body pushed along the shot, so corpses fall over and stretch out instead of crumpling in place
    rd.bodyOf[B.chest].applyImpulse({ x: dir.x * 14, y: 0, z: dir.z * 14 }, true);
    rd.bodyOf[B.head].applyImpulse({ x: dir.x * 3, y: 0, z: dir.z * 3 }, true);
    // the rest of the body gets a little of the push so the fall reads as caused by the hit
    for (const b of rd.bodies) if (b !== body) b.applyImpulse({ x: dir.x * 2.5, y: 0, z: dir.z * 2.5 }, true);
  }
  // drop the rifle as a dynamic prop
  if (h.rifle) {
    const r = h.rifle;
    r.updateWorldMatrix(true, false);
    r.matrixWorld.decompose(_v2, _q, _v);
    game.scene.add(r);
    r.position.copy(_v2); r.quaternion.copy(_q); r.scale.set(1, 1, 1);
    const hv = wv[B.handR];
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(_v2.x, _v2.y, _v2.z)
      .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }).setLinvel(hv.x * 0.4 + dir.x * 0.8, 0.8, hv.z * 0.4 + dir.z * 0.8)
      .setAngvel({ x: (Math.random() - 0.5) * 3, y: (Math.random() - 0.5) * 2, z: (Math.random() - 0.5) * 3 })
      .setLinearDamping(0.3).setAngularDamping(1.5).setCcdEnabled(true));
    const hz = h._gunHalfZ ?? 0.42, cz = h._gunCenterZ ?? -0.05;
    const c1 = world.createCollider(R.ColliderDesc.cuboid(0.025, 0.045, hz).setTranslation(0, 0, cz).setDensity(700).setFriction(0.7)
      .setRestitution(0.15).setCollisionGroups(groups(G.DEBRIS, G.WORLD | G.DEBRIS)), body);
    const c2 = world.createCollider(R.ColliderDesc.cuboid(0.02, 0.07, 0.04).setTranslation(0, -0.08, -0.08).setDensity(700)
      .setCollisionGroups(groups(G.DEBRIS, G.WORLD | G.DEBRIS)), body);
    game.physics.setMeta(c1, { surface: 'metal' }); game.physics.setMeta(c2, { surface: 'metal' });
    rd.rifleBody = body; rd.rifle = r;
  }
  mgr.add(rd);
  mgr._sync(rd);
  return rd;
}
