import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit } from './kit.js';

// Poly Haven CC0 scanned props (public/models/ph/<slug>/<slug>_1k.gltf).
// Gameplay first: colliders + cover footprints are registered synchronously during map build (so nav/cover/AI
// never depend on downloads), with a cheap procedural stand-in at every placement. The real models then swap in
// asynchronously via world.preload() — background on a real boot, awaited in headless — instanced per slug per
// map chunk (merged by material first), so draw calls stay sane and far chunks cull with the rest of the clutter.
// Quality gating: low keeps the procedural stand-ins (no download), medium a subset, high most, ultra all.
// Any slug that fails to load simply keeps its stand-ins.

const RANK = { low: 0, medium: 1, high: 2, ultra: 3 };
// slug -> { cast: castShadow for the instanced mesh (small props skip it: dusk grounding comes from AO + pools) }
const SLUGS = {
  barrel_03: { cast: false },
  wine_barrel_01: { cast: false },
  wooden_crate_01: { cast: false },
  covered_car: { cast: true },
  Lantern_01: { cast: false },
  food_pomegranate_01: { cast: false },
};

// Placement helper: [slug, x, y, z, yaw, scale, minQuality, opts?]
// opts.col = [hx, hy, hz, cy, surface, cover] box collider; opts.cover = [hx, hz, height] cover footprint.
const P = [];
const barrel = (slug, x, z, yaw, q, cover = false) =>
  P.push([slug, x, 0.15, z, yaw, 1, q, { col: [0.34, 0.46, 0.34, 0.46, 'wood', cover], ...(cover ? { cover: [0.55, 0.55, 0.95] } : {}) }]);
const crateAt = (x, y, z, yaw, q, coverH = 0) =>
  P.push(['wooden_crate_01', x, y, z, yaw, 1, q, { col: [0.42, 0.17, 0.21, 0.17, 'wood', coverH > 0], ...(coverH ? { cover: [0.45, 0.25, coverH] } : {}) }]);
const lantern = (x, y, z, q, scale = 1.7) => P.push(['Lantern_01', x, y, z, 0, scale, q, {}]);
const pom = (x, y, z, yaw, q) => P.push(['food_pomegranate_01', x, y, z, yaw, 1.5, q, {}]);

// barrels: sidewalk clusters beside stalls/shopfronts (existing clutter footprints, off the driving lanes)
barrel('barrel_03', 6.9, 43.2, 0.2, 2, true); barrel('barrel_03', 7.55, 42.5, 0.9, 2); barrel('barrel_03', 7.15, 44.1, 1.9, 3);
barrel('barrel_03', -7.0, 24.5, 0.4, 1); barrel('barrel_03', -7.6, 25.3, 2.1, 2);
barrel('barrel_03', 7.1, 6.5, 1.2, 3);
barrel('barrel_03', -7.2, -20.5, 0.9, 1); barrel('barrel_03', -6.55, -21.3, 2.8, 2);
barrel('barrel_03', 7.0, -40.5, 0.2, 2); barrel('barrel_03', -7.1, -48.5, 1.5, 3);
barrel('wine_barrel_01', -7.1, 17.5, 0.3, 3); // clear of the workshop garage bay (z 10.6..14.6)
barrel('wine_barrel_01', 7.2, -14.5, 2.4, 1);
barrel('wine_barrel_01', -7.0, -28.5, 1.1, 2);
barrel('wine_barrel_01', 7.1, -44.5, 0.6, 2);
barrel('wine_barrel_01', -7.2, -52.5, 2.9, 3);
barrel('wine_barrel_01', 7.0, -34.5, 1.8, 3);
// crate stacks on the sidewalks
crateAt(6.8, 0.15, 47.8, 0.12, 2, 0.83); crateAt(6.85, 0.49, 47.75, -0.08, 3);
crateAt(-7.0, 0.15, 31.5, -0.1, 1, 1.17); crateAt(-7.02, 0.49, 31.48, 0.14, 3); crateAt(-6.98, 0.83, 31.52, -0.05, 3);
crateAt(7.0, 0.15, -6.5, 0.2, 2, 0.83); crateAt(7.04, 0.49, -6.46, -0.12, 2);
crateAt(-7.1, 0.15, -33.5, 0.05, 1, 0.83); crateAt(-7.08, 0.49, -33.52, 0.3, 3);
crateAt(6.9, 0.15, -52.5, -0.2, 2, 0.83);
// covered car parked in the east lane near spawn (same footprint class as the procedural parked cars)
P.push(['covered_car', 3.3, 0, 34.5, 0.03, 1, 1, { col: [0.9, 0.7, 2.2, 0.7, 'fabric', true], cover: [0.9, 2.2, 1.41] }]);
// brass lanterns hanging from the festoon spans + standing on barrels/crates (ultra)
lantern(1.6, 4.3, -11, 2); lantern(-1.8, 4.3, -21.5, 3); lantern(1.4, 4.3, -32, 1); lantern(-1.5, 4.3, -42.5, 3);
lantern(-1.7, 4.3, 10, 3); lantern(1.8, 4.3, 20.5, 3); lantern(-1.4, 4.3, 31, 3); lantern(1.6, 4.3, 41.5, 3);
lantern(6.9, 1.08, 43.2, 3, 1.3); lantern(-7.0, 1.32, 31.5, 3, 1.3);
// pomegranate piles on the market-stall tables
pom(-2.78, 0.98, 37.15, 0, 2); pom(-2.60, 0.98, 37.55, 1, 3); pom(-2.72, 1.11, 37.36, 2, 3);
pom(-0.55, 0.98, -10.45, 0, 2); pom(-0.38, 0.98, -10.05, 1, 1); pom(-0.48, 1.11, -10.25, 2, 3); pom(-0.70, 0.98, -9.85, 3, 3);
pom(-2.78, 0.98, -36.35, 0, 2); pom(-2.60, 0.98, -35.95, 1, 2); pom(-2.72, 1.11, -36.16, 2, 3);
pom(2.72, 0.98, 19.25, 0, 3); pom(2.88, 0.98, 19.65, 1, 3); pom(2.80, 1.11, 19.45, 2, 3);

function fallbackAssets(game, ctx) {
  const M = game.materials;
  const cyl = (r, h) => new THREE.CylinderGeometry(r, r, h, 12).translate(0, h / 2, 0);
  return {
    barrel_03: { geo: cyl(0.32, 0.93), mat: M.get('wood') },
    wine_barrel_01: { geo: cyl(0.37, 0.87), mat: M.get('wood_dark') },
    wooden_crate_01: { geo: new THREE.BoxGeometry(0.83, 0.34, 0.41).translate(0, 0.17, 0), mat: M.get('wood', { color: 0xb59a72 }) },
    covered_car: { geo: new THREE.BoxGeometry(1.8, 1.35, 4.4).translate(0, 0.72, 0), mat: M.get('fabric', { color: 0x6a7280 }) },
    Lantern_01: { geo: new THREE.SphereGeometry(0.07, 8, 6).scale(1, 1.5, 1).translate(0, 0.12, 0), mat: ctx.bulb },
    food_pomegranate_01: { geo: new THREE.SphereGeometry(0.06, 8, 6).translate(0, 0.06, 0), mat: M.get('plastic', { color: 0x8a1a22 }) },
  };
}

/**
 * Register colliders/cover + procedural stand-ins. Returns { root, chunkGroups, placements, loaded, status }
 * to attach to the map root; loadPhProps() then swaps in the scanned models.
 */
export function registerPhProps(kit, game, ctx) {
  const assets = fallbackAssets(game, ctx);
  const root = new THREE.Group(); root.name = 'ph-props';
  const byChunk = new Map();
  const chunkGroup = (c) => {
    if (!byChunk.has(c)) {
      const g = new THREE.Group(); g.name = 'ph-chunk-' + c;
      const [z0, z1] = Kit.chunkRange(c); g.userData.z0 = z0; g.userData.z1 = z1;
      byChunk.set(c, g); root.add(g);
    }
    return byChunk.get(c);
  };
  const placements = P.map(([slug, x, y, z, yaw, scale, q, opts]) => {
    const pl = { slug, x, y, z, yaw, scale, q, chunk: Kit.chunkOf(z) };
    if (opts.col) {
      const [hx, hy, hz, cy, surface, cover] = opts.col;
      kit.collider(x, y + cy, z, hx, hy, hz, { surface, cover: !!cover, penetrable: surface === 'wood' ? 0.5 : 0.2 }, yaw);
    }
    if (opts.cover) { const [hx, hz, h] = opts.cover; kit.coverObj(x, z, hx, hz, yaw, h, y); }
    const a = assets[slug];
    const m = new THREE.Mesh(a.geo, a.mat);
    m.position.set(x, y, z); m.rotation.y = yaw; m.scale.setScalar(scale);
    m.castShadow = slug === 'covered_car'; m.receiveShadow = true; m.name = 'ph-fallback:' + slug;
    chunkGroup(pl.chunk).add(m);
    pl.fallback = m;
    return pl;
  });
  return { root, chunkGroups: [...byChunk.values()], byChunk, placements, loaded: {}, status: 'pending' };
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

/** Async swap-in. Never rejects: failures keep the procedural stand-ins. */
export async function loadPhProps(game, ph) {
  const quality = game.perf?.quality ?? 'high';
  if (quality === 'low' || game.params?.has?.('noph')) { ph.status = 'skipped-' + quality; mergeFallbacks(ph); return ph; }
  const rank = RANK[quality] ?? 2;
  const loader = new GLTFLoader();
  const slugs = [...new Set(ph.placements.filter((p) => p.q <= rank).map((p) => p.slug))];
  await Promise.all(slugs.map(async (slug) => {
    try {
      const gltf = await loader.loadAsync(game.assets.url(`models/ph/${slug}/${slug}_1k.gltf`));
      // merge sub-meshes by material (wine barrel 4->1, crate 3->1, covered car 5->2, lantern 2->2)
      const byMat = new Map();
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        if (!byMat.has(o.material)) byMat.set(o.material, []);
        byMat.get(o.material).push(g);
      });
      const parts = [];
      for (const [mat, geos] of byMat) {
        const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
        if (!merged) continue;
        merged.computeBoundingSphere();
        mat.envMapIntensity = 0.55;
        // Poly Haven's lantern brass carries KHR_materials_transmission=1: three then re-renders the whole
        // opaque scene into a transmission target every frame. These props are opaque; kill it.
        mat.transmission = 0; mat.forceSinglePass = true;
        if (/glass/i.test(mat.name ?? '')) { // lantern glass glows warm at dusk
          mat.emissive = new THREE.Color(1.0, 0.52, 0.16); mat.emissiveIntensity = 2.4;
          mat.transparent = false; mat.opacity = 1;
        }
        if (slug === 'food_pomegranate_01') mat.roughness = Math.min(mat.roughness ?? 1, 0.45);
        parts.push({ geo: merged, mat });
      }
      if (!parts.length) throw new Error('no meshes');
      const eligible = ph.placements.filter((p) => p.slug === slug && p.q <= rank);
      const byChunk = new Map();
      for (const pl of eligible) {
        if (!byChunk.has(pl.chunk)) byChunk.set(pl.chunk, []);
        byChunk.get(pl.chunk).push(pl);
      }
      for (const [chunk, list] of byChunk) {
        for (const { geo, mat } of parts) {
          const im = new THREE.InstancedMesh(geo, mat, list.length);
          list.forEach((pl, i) => {
            _e.set(0, pl.yaw, 0); _q.setFromEuler(_e);
            im.setMatrixAt(i, _m4.compose(_v.set(pl.x, pl.y, pl.z), _q, _s.setScalar(pl.scale)));
          });
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = SLUGS[slug].cast; im.receiveShadow = true;
          im.computeBoundingSphere(); im.matrixAutoUpdate = false; im.updateMatrix();
          im.name = 'ph:' + slug;
          ph.byChunk.get(chunk)?.add(im);
        }
      }
      for (const pl of eligible) pl.fallback.visible = false;
      ph.loaded[slug] = eligible.length;
    } catch (e) {
      ph.loaded[slug] = 0;
      console.warn(`[world] scanned prop ${slug} failed, keeping procedural stand-ins`, e?.message ?? e);
    }
  }));
  mergeFallbacks(ph);
  ph.status = 'done';
  console.info('[world] scanned props', ph.loaded);
  return ph;
}

/** Remaining visible stand-ins (above-tier placements, failed slugs, low tier) merge into one mesh per
 *  material at the root: a handful of calls instead of one per placement. Their tris are trivial. */
function mergeFallbacks(ph) {
  const byMat = new Map();
  for (const pl of ph.placements) {
    const m = pl.fallback;
    if (!m?.visible) continue;
    m.updateMatrix();
    const g = m.geometry.clone().applyMatrix4(m.matrix);
    if (!byMat.has(m.material)) byMat.set(m.material, { geos: [], cast: false });
    const e = byMat.get(m.material); e.geos.push(g); e.cast ||= m.castShadow;
    m.visible = false;
  }
  for (const [mat, { geos, cast }] of byMat) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = cast; mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    mesh.name = 'ph-fallback-merged';
    ph.root.add(mesh);
  }
}
