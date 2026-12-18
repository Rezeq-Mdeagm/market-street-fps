import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

// Collision group bits (membership). Use groups(member, filterMask) to build Rapier InteractionGroups.
export const G = {
  WORLD: 1 << 0,     // static level geometry & cover
  PLAYER: 1 << 1,    // player capsule
  ENEMY: 1 << 2,     // enemy movement capsule (blocks player, not bullets)
  HITBOX: 1 << 3,    // per-bodypart hitboxes (sensors; hit only by ray queries)
  RAGDOLL: 1 << 4,   // ragdoll limbs
  DEBRIS: 1 << 5,    // dynamic props / shells / debris
  TRIGGER: 1 << 6,
  ALL: 0xffff,
};
export const groups = (member, filter = G.ALL) => ((member & 0xffff) << 16) | (filter & 0xffff);

// Bullet query mask: world + hitboxes + debris (not movement capsules, not ragdolls by default)
export const BULLET_MASK = G.WORLD | G.HITBOX | G.DEBRIS | G.RAGDOLL;

/**
 * Collider metadata (see CONTRACTS.md):
 * { surface: 'concrete'|'asphalt'|'metal'|'wood'|'glass'|'plaster'|'fabric'|'dirt'|'flesh'|'cardboard'|'tile',
 *   entity?: { takeDamage(info), ... }, part?: 'head'|'neck'|'torso'|'pelvis'|'arm'|'leg', penetrable?: number (0..1),
 *   cover?: boolean, vaultable?: boolean }
 */
export class Physics {
  static async create() {
    await RAPIER.init();
    return new Physics(RAPIER);
  }
  constructor(R) {
    this.R = R;
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.meta = new Map(); // collider.handle -> meta
    this._v3 = new THREE.Vector3();
  }
  step(dt) { this.world.timestep = dt; this.world.step(); }

  setMeta(collider, meta) { this.meta.set(collider.handle, meta); return collider; }
  getMeta(collider) { return collider ? this.meta.get(collider.handle) : undefined; }
  removeCollider(collider) { this.meta.delete(collider.handle); this.world.removeCollider(collider, true); }
  removeBody(body) {
    for (let i = 0; i < body.numColliders(); i++) this.meta.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
  }

  /** Static box. center: Vector3-like, half: Vector3-like half extents, rot: THREE.Quaternion | yaw number */
  addStaticBox(center, half, meta = { surface: 'concrete' }, rot = null, grp = groups(G.WORLD)) {
    const desc = this.R.ColliderDesc.cuboid(half.x, half.y, half.z)
      .setTranslation(center.x, center.y, center.z)
      .setCollisionGroups(grp);
    if (rot != null) {
      const q = typeof rot === 'number' ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot) : rot;
      desc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    return this.setMeta(this.world.createCollider(desc), meta);
  }

  /** Static collider from a Mesh's world-space bounding box (axis-aligned, cheap). */
  addStaticBoxFromMesh(mesh, meta) {
    mesh.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(mesh);
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    return this.addStaticBox(c, s, meta);
  }

  /** Static trimesh from a mesh (world space). Use sparingly (ramps, stairs). */
  addStaticTrimesh(mesh, meta) {
    mesh.updateWorldMatrix(true, false);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = g.attributes.position, v = new Float32Array(pos.count * 3), idx = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      this._v3.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      v[i * 3] = this._v3.x; v[i * 3 + 1] = this._v3.y; v[i * 3 + 2] = this._v3.z; idx[i] = i;
    }
    return this.setMeta(this.world.createCollider(this.R.ColliderDesc.trimesh(v, idx).setCollisionGroups(groups(G.WORLD))), meta);
  }

  /**
   * Raycast. Returns null or { toi, point: Vector3, normal: Vector3, collider, meta }.
   * opts: { mask = BULLET_MASK, excludeCollider, excludeBody, predicate(collider)=>bool, solid=true, includeSensors=true }
   */
  raycast(origin, dir, maxDist, opts = {}) {
    const R = this.R;
    const ray = new R.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const mask = opts.mask ?? BULLET_MASK;
    const flags = opts.includeSensors === false ? R.QueryFilterFlags.EXCLUDE_SENSORS : 0;
    const hit = this.world.castRayAndGetNormal(ray, maxDist, opts.solid ?? true, flags,
      groups(G.ALL, mask), opts.excludeCollider, opts.excludeBody, opts.predicate);
    if (!hit) return null;
    const toi = hit.timeOfImpact ?? hit.toi;
    return {
      toi,
      point: new THREE.Vector3(origin.x + dir.x * toi, origin.y + dir.y * toi, origin.z + dir.z * toi),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      collider: hit.collider,
      meta: this.getMeta(hit.collider),
    };
  }

  /** Line of sight test between two points against WORLD only. */
  hasLineOfSight(a, b, mask = G.WORLD) {
    const d = this._v3.subVectors(b, a); const len = d.length(); if (len < 1e-4) return true;
    d.divideScalar(len);
    return !this.raycast(a, d.clone(), len, { mask, includeSensors: false });
  }
}
