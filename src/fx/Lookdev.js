import * as THREE from 'three';
import { worldBox, worldUV } from '../core/geom.js';
import { MATERIAL_NAMES } from './Materials.js';

/**
 * Dev-only lookdev set used by FX tests/shots (never built in gameplay). Placed far from the map at z = +300:
 * a wall corner (stone block + painted plaster), a pavement/road ground, a doorway, crates, and a row of material swatches.
 * Camera suggestion: cam=0,1.7,312,0,-8
 */
export function buildLookdev(game, { z0 = 300 } = {}) {
  const M = game.materials, g = new THREE.Group(); g.name = 'fx:lookdev';
  const add = (geo, mat, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z0 + z); m.rotation.y = ry;
    m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
  };
  // ground: road + kerb + pavement
  add(worldBox(30, 0.2, 30), M.get('asphalt'), 0, -0.1, 0);
  add(worldBox(10, 0.15, 30), M.get('sidewalk'), -9, 0.075, 0);
  add(worldBox(0.25, 0.17, 30), M.get('concrete'), -3.9, 0.085, 0);
  // wall corner: left wall (stone block), back wall (painted plaster), right (plain plaster)
  add(worldBox(0.4, 7, 22), M.get('brick'), -12, 3.5, 0);
  const back = add(worldBox(9, 7, 0.4), M.get('plaster_painted', { color: 0x9fb3a6 }), -7.5, 3.5, -8);
  add(worldBox(7, 7, 0.4), M.get('plaster'), 2, 3.5, -8.2);
  add(worldBox(4, 7, 0.4), M.get('plaster_painted', { color: 0xc98f5a }), 7.5, 3.5, -8.1);
  // shutter + awning on painted wall
  add(worldBox(2.6, 2.4, 0.06), M.get('metal_painted', { variant: 1, color: 0x6f7d84 }), -8.5, 1.35, -7.75);
  const aw = add(worldBox(3.4, 0.05, 1.6), M.get('fabric', { variant: 1, color: 0x8c2a1e }), -8.5, 2.9, -7.0);
  aw.rotation.x = -0.32;
  // window with glass on plaster wall
  add(worldBox(1.4, 1.5, 0.05), M.get('glass'), 1.5, 3.3, -7.95);
  add(worldBox(1.6, 0.1, 0.25), M.get('wood_dark'), 1.5, 2.5, -7.9);
  // props
  add(worldBox(1.2, 0.8, 0.8), M.get('wood'), -6, 0.55, -4);
  add(worldBox(0.8, 0.8, 0.8), M.get('wood'), -5.0, 0.55, -3.2, 0.4);
  add(worldBox(0.6, 0.45, 0.45), M.get('cardboard'), -6.2, 1.18, -4.0, 0.2);
  add(worldBox(1.6, 1.0, 0.6), M.get('rust', { variant: 1 }), 4, 0.5, -6);
  add(worldBox(2.0, 0.9, 0.5), M.get('concrete'), 1, 0.45, -2.5);
  add(worldBox(1.0, 0.6, 0.6), M.get('metal_painted', { color: 0xc8c2b4 }), 6, 0.3, -6.8);
  // dirt patch
  add(worldBox(4, 0.05, 3), M.get('dirt'), 5, 0.02, -2);
  // tiles
  add(worldBox(3, 0.03, 2.4), M.get('tile', { variant: 1 }), -9.5, 0.17, 3);
  // swatch row: spheres + small boxes for every material
  const sph = new THREE.SphereGeometry(0.42, 48, 24);
  worldUV(sph);
  MATERIAL_NAMES.forEach((n, i) => {
    const x = -8.4 + i * 0.84;
    add(sph, M.get(n), x, 0.6, 4.5);
    add(worldBox(0.6, 0.6, 0.6), M.get(n), x, 0.3, 5.6, 0.5);
  });
  game.scene.add(g);
  return g;
}
