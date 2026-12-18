// Usage:
//   node scripts/shot.mjs shots/out.png "cam=0,0,10,0,0&noai" [steps]
//   node scripts/shot.mjs --spec shots/spec.json      (array of {out, query, steps, eval?})
// Prints console errors + perf stats (draw calls, triangles, JS update ms) per shot.
import { launch, shot } from './harness.mjs';
import fs from 'node:fs';
const args = process.argv.slice(2);
let specs;
if (args[0] === '--spec') specs = JSON.parse(fs.readFileSync(args[1], 'utf8'));
else specs = [{ out: args[0] ?? 'shots/out.png', query: args[1] ?? '', steps: Number(args[2] ?? 30) }];
const h = await launch();
let failed = false;
try {
  for (const s of specs) {
    const page = await h.open(s.query);
    await shot(page, s.out, { steps: s.steps ?? 30, before: s.eval });
    const st = await page.evaluate(() => {
      const g = window.__game, r = g.renderer.info;
      const t0 = performance.now(); for (let i = 0; i < 30; i++) g.tick(1 / 60, false); const upd = (performance.now() - t0) / 30;
      return { calls: r.render.calls, tris: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures, jsUpdateMs: +upd.toFixed(2) };
    });
    console.log(`${s.out}: ${JSON.stringify(st)}`);
    await page.close();
  }
} catch (e) { failed = true; console.error('HARNESS FAILURE:', e.message); }
if (h.errors.length) { console.log('--- console errors/warnings ---'); for (const e of [...new Set(h.errors)].slice(0, 40)) console.log(e); }
await h.close();
process.exit(failed ? 1 : 0);
