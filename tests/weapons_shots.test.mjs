// Render helper with retries (other agents' edits can trigger Vite reloads mid-shot).
// WSPEC=/path/spec.json node scripts/test.mjs tests/weapons_shots.test.mjs
import fs from 'node:fs';
export default async function ({ open, shot, log }) {
  const specs = JSON.parse(fs.readFileSync(process.env.WSPEC ?? 'shots/weapons_spec.json', 'utf8'));
  for (const s of specs) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let page;
      try {
        page = await open(s.query);
        page.on('console', (m) => { if (m.text().startsWith('HITS')) log(m.text().slice(0, 300)); });
        await shot(page, s.out, { steps: s.steps ?? 30, before: s.eval });
        const st = await page.evaluate(() => {
          const g = window.__game, r = g.renderer.info;
          const t0 = performance.now(); for (let i = 0; i < 20; i++) g.tick(1 / 60, false); const upd = (performance.now() - t0) / 20;
          return { calls: r.render.calls, tris: r.render.triangles, jsUpdateMs: +upd.toFixed(2) };
        });
        log(s.out, JSON.stringify(st));
        await page.close();
        break;
      } catch (e) { log('retry', s.out, e.message.slice(0, 80)); try { await page?.close(); } catch {} await new Promise((r) => setTimeout(r, 5000)); }
    }
  }
}
