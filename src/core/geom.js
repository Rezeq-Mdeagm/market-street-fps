import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Box with WORLD-SCALE UVs (1 UV unit = 1 metre) on every face, so procedural tiling textures keep
 * a consistent texel density no matter the box size. Use this (or worldUV()) for all architecture.
 */
export function worldBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal, p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (nx > 0.5) uv.setXY(i, z, y);
    else if (ny > 0.5) uv.setXY(i, x, z);
    else uv.setXY(i, x, y);
  }
  return g;
}

/** Re-project any geometry's UVs to world-scale triplanar-ish box mapping (after transforms baked). */
export function worldUV(geometry, offset = new THREE.Vector3()) {
  const g = geometry.index ? geometry : geometry;
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = g.attributes.uv ?? new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i) + offset.x, y = p.getY(i) + offset.y, z = p.getZ(i) + offset.z;
    if (ax >= ay && ax >= az) uv.setXY(i, z, y); else if (ay >= az) uv.setXY(i, x, z); else uv.setXY(i, x, y);
  }
  g.setAttribute('uv', uv);
  return g;
}

/**
 * Collects static geometry and merges it per material key -> one draw call per material.
 * batcher.add(geometry, matrix, materialKey, { castShadow, receiveShadow })
 * batcher.build(game.materials) -> THREE.Group (added to scene by caller)
 * materialKey is "name" or "name|{json opts}" — resolved via game.materials.get(name, opts).
 */
export class StaticBatcher {
  constructor() { this.buckets = new Map(); }
  add(geometry, matrix, materialKey, { castShadow = true, receiveShadow = true } = {}) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const key = `${materialKey}#${castShadow ? 1 : 0}${receiveShadow ? 1 : 0}`;
    if (!this.buckets.has(key)) this.buckets.set(key, { materialKey, castShadow, receiveShadow, geos: [] });
    this.buckets.get(key).geos.push(g);
  }
  build(materials) {
    const group = new THREE.Group(); group.name = 'static-batched';
    for (const b of this.buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere(); merged.computeBoundingBox();
      const [name, json] = b.materialKey.split('|');
      const mesh = new THREE.Mesh(merged, materials.get(name, json ? JSON.parse(json) : {}));
      mesh.castShadow = b.castShadow; mesh.receiveShadow = b.receiveShadow;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      mesh.name = `batch:${b.materialKey}`;
      group.add(mesh);
      for (const g of b.geos) g.dispose();
    }
    this.buckets.clear();
    return group;
  }
}
