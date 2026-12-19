import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';
import { B, BONE_COUNT, REST, HITBOXES, DIM } from './rig.js';
import { soldierGeometry } from './soldierGeometry.js';
import { soldierMaterial } from './soldierMaterial.js';
import { Animator } from './Animator.js';
import { createRagdoll, RagdollManager } from './Ragdoll.js';
import { createWeaponModel } from '../weapons/models.js';
import { soldierTemplate, RealSoldierRig, preloadSoldier } from './RealSoldier.js';
export { preloadSoldier };

// Procedural modern soldier: one skinned mesh (2 LODs, shared geometry per variant, shared material per uniform
// scheme), procedural animation (Animator), per-part sensor hitboxes on kinematic bodies, hit reactions and a
// Rapier ragdoll on death. See CONTRACTS.md for the public API.

const LOD_DIST = 34;
const REAL_LOD_DIST = 16;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _UP = new THREE.Vector3(0, 1, 0);
const IDENT = new THREE.Matrix4();

let _seed = 0;

export class Humanoid {
  constructor(game, opts = {}) {
    this.game = game;
    this.entity = opts.entity ?? null;
    this.variant = Math.abs(opts.variant ?? 0) % 6;
    this.alive = true;
    this.yaw = 0;
    this.root = new THREE.Group();
    this.root.name = 'humanoid';

    // --- skeleton (flat bones in root space; rest = translation only)
    this.bones = [];
    const inverses = [];
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = new THREE.Bone(); b.position.copy(REST[i]); this.root.add(b); this.bones.push(b);
      inverses.push(new THREE.Matrix4().makeTranslation(-REST[i].x, -REST[i].y, -REST[i].z));
    }
    this.skeleton = new THREE.Skeleton(this.bones, inverses);
    this.meshes = [];
    const tpl = soldierTemplate(game);
    this.real = null;
    if (tpl) {
      try { this.real = new RealSoldierRig(tpl, this.root, this.variant % 3); }
      catch (e) { console.warn('[humanoid] real soldier instance failed, procedural fallback', e); this.real = null; }
    }
    if (!this.real) {
      const ultra = game.perf?.quality === 'ultra';
      const geo = soldierGeometry(this.variant, ultra);
      const mat = soldierMaterial(game, this.variant % 3, ultra);
      for (const [g, name] of [[geo.lod0, 'lod0'], [geo.lod1, 'lod1']]) {
        const m = new THREE.SkinnedMesh(g, mat);
        m.name = `soldier-${name}`;
        m.bind(this.skeleton, IDENT);
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.3);
        m.castShadow = true; m.receiveShadow = true;
        this.root.add(m); this.meshes.push(m);
      }
      this.meshes[1].visible = false;
    }

    // --- rifle
    this.rifle = null;
    try {
      this.rifle = createWeaponModel(game, opts.weapon ?? 'ar', { lod: 'world' });
      this.rifle.matrixAutoUpdate = true;
      this.root.add(this.rifle);
      const bb = new THREE.Box3().setFromObject(this.rifle);
      this._gunHalfZ = Math.max(0.2, (bb.max.z - bb.min.z) / 2);
      this._gunCenterZ = (bb.max.z + bb.min.z) / 2;
      this._muzzle = this.rifle.userData.muzzle?.position?.clone() ?? new THREE.Vector3(0, 0, bb.min.z);
    } catch (e) { console.warn('[humanoid] weapon model failed', e); this._muzzle = new THREE.Vector3(0, 0, -0.57); }

    this.anim = new Animator(++_seed * 0.37);
    this.anim.muzzleLocal.copy(this._muzzle);
    if (this._gunHalfZ) this.anim.gun.stockZ = this._gunCenterZ + this._gunHalfZ;

    // world pose caches (for hitboxes, ragdoll init)
    this._wp = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this._wq = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());
    this._wv = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this._prevWp = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this._rootQ = new THREE.Quaternion();
    this._st = { vx: 0, vz: 0, aimYaw: 0, aimPitch: 0, crouch: 0, aiming: false, firing: false, lean: 0, reloading: false };
    this._posed = false;

    this._createHitboxes();
    game.scene.add(this.root);
    // initial pose so getMuzzle/getEye and hitboxes are valid before the first update
    this.update(0, null);
  }

  // ------------------------------------------------------------------ hitboxes
  _createHitboxes() {
    const { R, world } = this.game.physics;
    this.hitboxes = []; this._hbBodies = [];
    const grp = groups(G.HITBOX, G.HITBOX);
    for (const hb of HITBOXES) {
      const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(REST[hb.bone].x, REST[hb.bone].y, REST[hb.bone].z));
      let d;
      if (hb.shape === 'ball') d = R.ColliderDesc.ball(hb.r);
      else if (hb.shape === 'box') d = R.ColliderDesc.cuboid(hb.h[0], hb.h[1], hb.h[2]);
      else d = R.ColliderDesc.capsule(hb.hh, hb.r);
      d.setTranslation(hb.off[0], hb.off[1], hb.off[2]).setSensor(true).setCollisionGroups(grp);
      const col = world.createCollider(d, body);
      this.game.physics.setMeta(col, { surface: 'flesh', entity: this.entity, part: hb.part, humanoid: this });
      this.hitboxes.push(col);
      if (hb.foot) {
        const fc = world.createCollider(R.ColliderDesc.cuboid(0.055, 0.05, 0.13).setTranslation(0, -DIM.shin - 0.03, -0.06)
          .setSensor(true).setCollisionGroups(grp), body);
        this.game.physics.setMeta(fc, { surface: 'flesh', entity: this.entity, part: 'leg', humanoid: this });
        this.hitboxes.push(fc);
      }
      this._hbBodies.push({ body, bone: hb.bone });
    }
  }

  _removeHitboxes() {
    if (!this._hbBodies) return;
    for (const { body } of this._hbBodies) this.game.physics.removeBody(body);
    this._hbBodies = null; this.hitboxes = [];
  }

  // ------------------------------------------------------------------ contract API
  setTransform(pos, yaw) {
    if (!this.alive) return;
    this.root.position.copy(pos);
    this.yaw = yaw;
    this.root.rotation.set(0, yaw, 0);
  }

  update(dt, s) {
    if (!this.alive) return;
    const st = this._st;
    const yaw = this.yaw;
    if (s) {
      const v = s.velocity;
      if (v) {
        // world -> root local (root faces −Z at yaw 0)
        const c = Math.cos(yaw), sn = Math.sin(yaw);
        st.vx = c * v.x - sn * v.z; st.vz = sn * v.x + c * v.z;
      } else { st.vx = 0; st.vz = 0; }
      let ay = (s.aimYaw ?? yaw) - yaw;
      ay = Math.atan2(Math.sin(ay), Math.cos(ay));
      st.aimYaw = ay; st.aimPitch = s.aimPitch ?? 0;
      st.crouch = s.crouch ?? 0; st.aiming = !!s.aiming; st.firing = !!s.firing; st.lean = s.lean ?? 0; st.reloading = !!s.reloading;
    }
    this.anim.update(Math.min(dt, 0.1), st);
    const P = this.anim.pos, Q = this.anim.quat;
    if (this.real) this.real.apply(P, Q);
    else for (let i = 0; i < BONE_COUNT; i++) { this.bones[i].position.copy(P[i]); this.bones[i].quaternion.copy(Q[i]); }
    if (this.rifle) { this.rifle.position.copy(this.anim.rifleP); this.rifle.quaternion.copy(this.anim.rifleQ); }

    // world pose + per-bone velocity
    this._rootQ.setFromAxisAngle(_UP, yaw);
    const rp = this.root.position;
    const idt = dt > 1e-4 ? 1 / dt : 0;
    for (let i = 0; i < BONE_COUNT; i++) {
      this._prevWp[i].copy(this._wp[i]);
      this._wp[i].copy(P[i]).applyQuaternion(this._rootQ).add(rp);
      this._wq[i].multiplyQuaternions(this._rootQ, Q[i]);
      if (this._posed && idt) {
        this._wv[i].subVectors(this._wp[i], this._prevWp[i]).multiplyScalar(idt);
        if (this._wv[i].lengthSq() > 100) this._wv[i].setLength(10);
      }
    }
    // hitboxes follow bones (teleport on the first frame, kinematic afterwards)
    if (this._hbBodies) {
      for (const { body, bone } of this._hbBodies) {
        const p = this._wp[bone], q = this._wq[bone];
        if (!this._posed) { body.setTranslation(p, false); body.setRotation(q, false); }
        body.setNextKinematicTranslation(p); body.setNextKinematicRotation(q);
      }
    }
    this._posed = true;
    // LOD by camera distance
    const cam = this.game.camera;
    if (cam) {
      const d2 = cam.position.distanceToSquared(rp);
      const near = d2 < LOD_DIST * LOD_DIST;
      this._setLod(d2);
    }
  }

  _setLod(d2) {
    if (this.real) { this.real.setLod(d2 < REAL_LOD_DIST * REAL_LOD_DIST); return; }
    const near = d2 < LOD_DIST * LOD_DIST;
    this.meshes[0].visible = near; this.meshes[1].visible = !near;
  }

  getMuzzle(out = new THREE.Vector3()) {
    out.copy(this.anim.muzzleLocal).applyQuaternion(this.anim.rifleQ).add(this.anim.rifleP);
    return this._toWorld(out);
  }
  getEye(out = new THREE.Vector3()) { return this._toWorld(out.copy(this.anim.eyeLocal)); }
  _toWorld(v) {
    if (!this.alive) return v.copy(this._wp[B.head]);
    _q.setFromAxisAngle(_UP, this.yaw);
    return v.applyQuaternion(_q).add(this.root.position);
  }

  hitReact(info = {}) {
    if (!this.alive) return;
    _qi.setFromAxisAngle(_UP, -this.yaw);
    const dir = _v.copy(info.dir ?? _v.set(0, 0, 0)).applyQuaternion(_qi);
    const pt = _v2.copy(info.point ?? this._wp[B.chest]).sub(this.root.position).applyQuaternion(_qi);
    this.anim.hit(info.part ?? 'torso', dir, pt, info.force ?? 30);
  }

  die(info = {}) {
    if (!this.alive) return;
    this.alive = false;
    this._removeHitboxes();
    if (this.real) this.real.setLod(true); else { this.meshes[0].visible = true; this.meshes[1].visible = false; }
    try { this.ragdoll = createRagdoll(this.game, this, info); }
    catch (e) { console.error('[humanoid] ragdoll failed', e); this._disposeVisual(); }
  }

  /** Called by the RagdollManager every frame: world bone transforms -> bones (root follows the pelvis). */
  _applyWorldPose(wp, wq) {
    const rp = this.root.position.copy(wp[B.pelvis]);
    this.root.quaternion.identity();
    if (this.real) {
      const P = this.anim.pos, Q = this.anim.quat;
      for (let i = 0; i < BONE_COUNT; i++) { P[i].subVectors(wp[i], rp); Q[i].copy(wq[i]); }
      this.real.grip = 0.3;
      this.real.apply(P, Q);
    } else for (let i = 0; i < BONE_COUNT; i++) { this.bones[i].position.subVectors(wp[i], rp); this.bones[i].quaternion.copy(wq[i]); }
    // keep the LOD switch live for corpses
    const cam = this.game.camera;
    if (cam) this._setLod(cam.position.distanceToSquared(rp));
  }

  _onRagdollRemoved() { this.ragdoll = null; this._disposeVisual(); }

  _disposeVisual() {
    this.root.parent?.remove(this.root);
    if (this.rifle?.parent && this.rifle.parent !== this.root) this.rifle.parent.remove(this.rifle);
  }

  dispose() {
    this._removeHitboxes();
    if (this.ragdoll) return; // corpse is owned by the RagdollManager (cap / auto-cleanup)
    this.alive = false;
    this._disposeVisual();
  }

  static clearRagdolls(game) { RagdollManager.get(game).clear(); }
}
