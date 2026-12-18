// Test-only helpers for AI arenas (imported dynamically by tests/ai*.test.mjs through the Vite dev server;
// not referenced by the game bundle).
import * as THREE from 'three';
export { THREE };

// Test arenas live far off the real map (x + OX) on their own ground slab so they never collide with level geometry.
export const OX = 400;
export const P = (x, y, z) => new THREE.Vector3(x + OX, y, z);
let _ground = false;
export function ground(game) {
  if (_ground) return; _ground = true;
  const m = new THREE.Mesh(new THREE.BoxGeometry(80, 1, 170), game.materials.get('asphalt'));
  m.position.set(OX, -0.5, 0); m.receiveShadow = true; game.scene.add(m);
  game.physics.addStaticBox({ x: OX, y: -0.5, z: 0 }, { x: 40, y: 0.5, z: 85 }, { surface: 'asphalt' });
}

/** Static box with a visible mesh. c = centre, h = half extents. */
export function box(game, cx, cy, cz, hx, hy, hz, mat = 'concrete', meta = {}) {
  ground(game);
  cx += OX;
  const m = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), game.materials.get(mat));
  m.position.set(cx, cy, cz); m.castShadow = true; m.receiveShadow = true;
  game.scene.add(m);
  game.physics.addStaticBox({ x: cx, y: cy, z: cz }, { x: hx, y: hy, z: hz }, { surface: game.materials.surfaceOf?.(mat) ?? 'concrete', cover: true, ...meta });
  return m;
}

/** Wall along X at z with optional door gaps [[x0,x1],...]. */
export function wallX(game, x0, x1, z, height = 3, thick = 0.4, gaps = [], mat = 'plaster') {
  const segs = []; let cur = x0;
  for (const [g0, g1] of [...gaps].sort((a, b) => a[0] - b[0])) { if (g0 > cur) segs.push([cur, g0]); cur = g1; }
  if (cur < x1) segs.push([cur, x1]);
  for (const [a, b] of segs) box(game, (a + b) / 2, height / 2, z, (b - a) / 2, height / 2, thick / 2, mat);
  // lintel over doors
  for (const [g0, g1] of gaps) box(game, (g0 + g1) / 2, height - 0.35, z, (g1 - g0) / 2, 0.35, thick / 2, mat);
}
export function wallZ(game, z0, z1, x, height = 3, thick = 0.4, gaps = [], mat = 'plaster') {
  const segs = []; let cur = z0;
  for (const [g0, g1] of [...gaps].sort((a, b) => a[0] - b[0])) { if (g0 > cur) segs.push([cur, g0]); cur = g1; }
  if (cur < z1) segs.push([cur, z1]);
  for (const [a, b] of segs) box(game, x, height / 2, (a + b) / 2, thick / 2, height / 2, (b - a) / 2, mat);
  for (const [g0, g1] of gaps) box(game, x, height - 0.35, (g0 + g1) / 2, thick / 2, 0.35, (g1 - g0) / 2, mat);
}

export function cover(game, x, z, nx, nz, height = 'low') {
  game.world.coverPoints.push({ pos: new THREE.Vector3(x + OX, 0, z), normal: new THREE.Vector3(nx, 0, nz).normalize(), height });
}

/** A compact "street block" combat arena around the origin: low walls, high walls, a building with a door. */
export function combatArena(game) {
  // low cover line (sandbag / planter style) — cover points behind each, facing +Z (toward the player side)
  const lows = [[-7, -16], [0, -18], [7, -16], [-12, -24], [12, -24], [-3, -27], [4, -29]];
  for (const [x, z] of lows) {
    box(game, x, 0.5, z, 1.3, 0.5, 0.3, 'concrete');
    cover(game, x, z - 0.85, 0, 1, 'low');
  }
  // high cover pillars
  for (const [x, z] of [[-9, -32], [9, -32], [0, -36]]) {
    box(game, x, 1.1, z, 0.6, 1.1, 0.6, 'brick');
    cover(game, x, z - 1.05, 0, 1, 'high');
  }
  // side buildings (alleys / flank routes) with doorways
  wallZ(game, -40, -4, -16, 3.2, 0.4, [[-20, -18.4]]);
  wallZ(game, -40, -4, 16, 3.2, 0.4, [[-12, -10.4]]);
  // a little box room on the player side to hide behind
  box(game, -4, 1.2, -4, 1.5, 1.2, 0.3, 'brick');
}
