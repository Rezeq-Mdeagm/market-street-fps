// Real (CC-BY) gun models: used for view + world LOD, budgets, and the procedural fallback.
export default async function ({ open, assert, log }) {
  let page = await open('noai');
  const r = await page.evaluate(async () => {
    const g = window.__game, W = g.weapons, out = {};
    const { createWeaponModel } = await import('/src/weapons/models.js');
    for (const id of ['ar', 'smg', 'shotgun', 'sniper', 'lmg', 'pistol', 'revolver']) {
      const v = createWeaponModel(g, id, { lod: 'view' });
      let gunMeshes = 0; v.traverse((o) => { if (o.isMesh && o.name !== '' && o.parent?.name !== 'muzzleflash' && !o.material.blending) gunMeshes++; });
      let realMeshes = 0; v.traverse((o) => { if (o.isMesh && o.material?.isMeshStandardMaterial && !o.material.isMeshPhysicalMaterial) realMeshes++; });
      const a = createWeaponModel(g, id, { lod: 'world' }), b = createWeaponModel(g, id, { lod: 'world' });
      const am = a.children.filter((o) => o.isMesh), bm = b.children.filter((o) => o.isMesh);
      out[id] = { real: !!v.userData.real, realMeshes, worldMeshes: am.length, shared: am.every((m, i) => m.geometry === bm[i].geometry && m.material === bm[i].material),
        worldTris: am.reduce((s, m) => s + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0) | 0, muzzle: a.userData.muzzle.position.z };
    }
    return out;
  });
  log(JSON.stringify(r));
  for (const [id, x] of Object.entries(r)) {
    assert(x.real, `${id} uses the real model`);
    assert(x.realMeshes <= 8, `${id} viewmodel gun draw calls ${x.realMeshes} <= 8`);
    assert(x.worldMeshes >= 1 && x.worldMeshes <= 2 && x.shared, `${id} world LOD shared, ${x.worldMeshes} meshes`);
    assert(x.muzzle < -0.05, `${id} muzzle ahead of origin`);
  }
  assert(r.ar.worldTris < 12000, `enemy rifle LOD ${r.ar.worldTris} tris`);
  await page.close();
  page = await open('noai&procguns');
  const f = await page.evaluate(() => ({ real: !!window.__game.weapons.models[window.__game.weapons.currentId].userData.real }));
  assert(!f.real, 'procedural fallback when real models are unavailable');
  await page.close();
}
