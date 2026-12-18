// FX: every contract material builds with textures attached; generation time logged; lookdev renders.
export default async function ({ open, shot, assert, log }) {
  const page = await open('cam=0,1.7,311,0,-6&noai');
  const res = await page.evaluate(async () => {
    const g = window.__game;
    const { MATERIAL_NAMES } = await import('/src/fx/Materials.js');
    const out = { missing: [], names: MATERIAL_NAMES.length };
    const t0 = performance.now();
    for (const n of MATERIAL_NAMES) {
      const m = g.materials.get(n);
      if (!m || !m.map || !m.map.isTexture) out.missing.push(n + ':map');
      if (n !== 'glass' && (!m.normalMap || !m.roughnessMap || !m.metalnessMap || !m.aoMap)) out.missing.push(n + ':pbr');
      if (g.materials.get(n) !== m) out.missing.push(n + ':notcached');
    }
    const a = g.materials.get('plaster_painted', { color: 0x336699 }), b = g.materials.get('plaster_painted', { color: 0x993322 });
    out.tintShare = a !== b && a.map === b.map;
    out.surface = g.materials.surfaceOf('brick') + ',' + g.materials.surfaceOf('skin');
    const gl = g.renderer.getContext();
    out.extraMs = performance.now() - t0;
    out.stats = g.materials.stats();
    const { buildLookdev } = await import('/src/fx/Lookdev.js');
    buildLookdev(g);
    window.__step(2, 1 / 60, true);
    const r = g.renderer.info.render;
    out.calls = r.calls; out.tris = r.triangles; out.programs = g.renderer.info.programs.length;
    out.err = gl.getError();
    return out;
  });
  log('materials:', res.names, 'genMs', res.stats.genMs, 'sets', res.stats.textureSets, 'approxMB', res.stats.approxMB);
  log('slowest:', res.stats.log.sort((a, b) => b.ms - a.ms).slice(0, 5).map((l) => `${l.name}:${l.ms}`).join(' '));
  log('lookdev calls', res.calls, 'tris', res.tris, 'programs', res.programs, 'glErr', res.err);
  assert(res.missing.length === 0, 'missing maps: ' + res.missing.join(','));
  assert(res.tintShare, 'tinted variants should share textures but be distinct materials');
  assert(res.surface === 'concrete,flesh', 'surfaceOf mapping');
  await shot(page, 'shots/fx_lookdev.png', { steps: 1 });
  await page.close();
}
