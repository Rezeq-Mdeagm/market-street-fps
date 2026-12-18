// FX budget: draw-call breakdown (shadow / scene / post) per quality preset at the spawn view.
export default async function ({ open, assert, log }) {
  for (const q of ['ultra', 'high', 'medium', 'low']) {
    const page = await open(`cam=0,0,55,0,-2&noai&quality=${q}`);
    const r = await page.evaluate(() => {
      const g = window.__game, R = g.renderer, info = R.info.render;
      window.__step(2, 1 / 60, false);
      const measure = () => { R.info.reset(); g.render(0); return { calls: info.calls, tris: info.triangles }; };
      const full = measure();
      const sun = g.lighting.sun; sun.castShadow = false;
      const noShadow = measure();
      g.post.enabled = false; const scene = measure(); g.post.enabled = true; sun.castShadow = true;
      let casters = 0; g.scene.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.castShadow && o.visible) casters++; });
      const t0 = performance.now(); for (let i = 0; i < 20; i++) g.tick(1 / 60, false); const js = (performance.now() - t0) / 20;
      return { q: g.perf.quality, full, shadowCalls: full.calls - noShadow.calls, postCalls: noShadow.calls - scene.calls, sceneCalls: scene.calls, casters, jsMs: +js.toFixed(2), programs: R.info.programs.length };
    });
    log(JSON.stringify(r));
    assert(r.q === q, 'quality preset applied');
    assert(r.postCalls <= (q === 'ultra' ? 24 : q === 'high' ? 20 : q === 'medium' ? 15 : 3), `post chain too many calls at ${q}: ${r.postCalls}`);
    await page.close();
  }
}
