// FX perf: stats() shape, adaptive downgrade under sustained slow frames toggles post passes.
export default async function ({ open, assert, log }) {
  const page = await open('cam=0,0,40,0,-2&noai&adaptive=1');
  const r = await page.evaluate(() => {
    const g = window.__game, P = g.perf;
    window.__step(3, 1 / 60, true);
    const s0 = P.stats();
    const before = { q: P.quality, ao: g.post.ao.enabled, smaa: g.post.smaa.enabled };
    for (let i = 0; i < 25 * 8; i++) { P.record(2, 1); P.update(1 / 25); }   // 8 s at 25 fps
    const mid = { q: P.quality, ao: g.post.ao.enabled, smaa: g.post.smaa.enabled, fxaa: g.post.fxaa.enabled };
    for (let i = 0; i < 25 * 8; i++) { P.record(2, 1); P.update(1 / 25); }
    const end = P.quality;
    window.__step(1, 1 / 60, true);
    return { s0, before, mid, end, s1: P.stats() };
  });
  log(JSON.stringify(r));
  assert(r.s0.calls > 0 && r.s0.tris > 0 && 'fps' in r.s0 && r.s0.quality === 'high', 'stats shape');
  assert(r.before.ao && r.before.smaa, 'high preset passes');
  assert(r.mid.q === 'medium' && !r.mid.ao && r.mid.fxaa, 'downgrade to medium toggles AO/AA');
  assert(r.end === 'low', 'downgrade to low');
  await page.close();
}
