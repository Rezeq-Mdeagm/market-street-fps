import * as THREE from 'three';
import { makeRng } from '../core/rng.js';
import { Kit, Q } from './kit.js';
import { buildDetail } from './detail.js';
import { SignAtlas } from './signs.js';
import { buildBuildings } from './buildings.js';
import { buildStreet } from './street.js';
import { generateCoverPoints, addInteriorCover, rayBox } from './cover.js';
import { BUILDINGS, KERB_H, ROAD_HALF } from './layout.js';

/**
 * Market street ("souk") map. Returns the World contract (CONTRACTS.md):
 * { bounds, playerSpawn, enemySpawns, coverPoints, navBounds, interiors, surfaceAt, update }
 * Extras: stairs [{x,z0,z1,y0,y1}], upperFloor {x,y,z} (workshop 2nd floor), colliderBoxes (JS AABB registry), stats.
 */
export async function buildMap(game) {
  const t0 = performance.now();
  const seed = Number(game.params?.get?.('seed') ?? 1337);
  const rng = makeRng((seed * 7919 + 17) >>> 0); // isolated stream: map layout never shifts when other systems use game.rng
  Q.ultra = (game.perf?.quality ?? game.params?.get?.('quality')) === 'ultra';
  const kit = new Kit(game, rng);
  const atlas = new SignAtlas(rng);
  const bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 4.2, 2.2) }); bulb.name = 'map:bulb';
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.4, 1.6) }); lampMat.name = 'map:lamp';
  let signIdx = 0;
  const ctx = {
    atlas, bulb, lampMat, interiors: [], stairs: [], facades: [], backFaces: [], upper: null,
    nextSign: () => { const order = [0, 2, 3, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15]; return order[signIdx++ % order.length]; },
  };

  buildBuildings(kit, ctx);
  buildStreet(kit, ctx);
  if (Q.ultra) buildDetail(kit, ctx); // facade weathering, wet ground, roofline clutter (visual only)

  const { root, chunkGroups } = kit.build(game.scene);

  const navBounds = new THREE.Box3(new THREE.Vector3(-24, -0.5, -62), new THREE.Vector3(24, 4.5, 62));
  const bounds = new THREE.Box3(new THREE.Vector3(-24.5, -1, -64), new THREE.Vector3(24.5, 30, 64));
  const coverPoints = generateCoverPoints(kit, navBounds);
  // interior cover: behind café window sills & workshop upper sandbags, facing the street
  const intPts = [];
  const E2 = BUILDINGS.find((b) => b.id === 'E2');
  for (const z of [32.0, 33.2, 34.0, 38.6, 39.6, 40.6]) intPts.push({ pos: new THREE.Vector3(8 + 0.95, KERB_H, z), normal: new THREE.Vector3(-1, 0, 0), height: 'low' });
  const W2 = BUILDINGS.find((b) => b.id === 'W2');
  for (const z of [44.0, 45.4, 36.0, 37.6]) intPts.push({ pos: new THREE.Vector3(-8 - 0.9, KERB_H, z), normal: new THREE.Vector3(1, 0, 0), height: 'low' });
  addInteriorCover(coverPoints, kit, intPts);
  void E2; void W2;

  const playerSpawn = { pos: new THREE.Vector3(0, 0, 55), yaw: 0 };
  const enemySpawns = [
    [-2.6, 0, -56.5], [0.4, 0, -58.0], [3.3, 0, -57.5], [-3.6, 0, -59.5],
    [22.0, KERB_H, -56.0], [-22.0, KERB_H, -60.0], [-15.0, KERB_H, -52.0], [15.0, KERB_H, -32.0],
  ].map(([x, y, z]) => ({ pos: new THREE.Vector3(x, y, z), yaw: Math.PI }));

  // ------------------------------------------------------------------ surface query (raycast down, region fallback)
  const physics = game.physics;
  const _o = new THREE.Vector3(), _d = new THREE.Vector3(0, -1, 0);
  function surfaceAt(p) {
    _o.set(p.x, p.y + 0.4, p.z);
    const hit = physics.raycast(_o, _d, 2.0, { mask: 1, includeSensors: false });
    if (hit?.meta?.surface) return hit.meta.surface;
    // fallback: JS registry (works before the first physics step)
    let best = null, bt = 2.0;
    for (const b of kit.boxes) { if (p.x < b.min.x || p.x > b.max.x || p.z < b.min.z || p.z > b.max.z) continue; const t = rayBox(b, _o, _d, 2.0); if (t < bt) { bt = t; best = b; } }
    if (best) return best.meta?.surface ?? 'concrete';
    return Math.abs(p.x) < ROAD_HALF ? 'asphalt' : 'concrete';
  }

  // ------------------------------------------------------------------ clutter distance culling
  const CULL = 40;
  let lastZ = 1e9;
  function update() {
    const cz = game.camera.position.z;
    if (Math.abs(cz - lastZ) < 0.5) return;
    lastZ = cz;
    for (const g of chunkGroups) {
      const d = cz < g.userData.z0 ? g.userData.z0 - cz : cz > g.userData.z1 ? cz - g.userData.z1 : 0;
      g.visible = d < CULL;
    }
  }

  const stats = { ultra: Q.ultra, buildMs: Math.round(performance.now() - t0), colliders: kit.stats.colliders, pieces: kit.stats.geos, cover: coverPoints.length, meshes: root.children.length };
  if (game.params?.has?.('mapdebug')) console.info('[map]', stats);

  const world = {
    bounds, navBounds, playerSpawn, enemySpawns, coverPoints, interiors: ctx.interiors, surfaceAt, update,
    stairs: ctx.stairs, upperFloor: ctx.upper, colliderBoxes: kit.boxes, root, stats,
  };
  return world;
}
