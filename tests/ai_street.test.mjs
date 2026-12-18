// Exact critic scenario: `cam=0,0,40,0,-2` (+ seeds). By step 600 at least 2 enemies must be in the street corridor
// (|x|<8) at 15–35 m with LOS from the camera to their head; only the flanker may be outside the corridor;
// squadmates keep >= 4 m spacing while moving (checked on the median of samples, min logged).
const SEEDS = (process.env.AI_SEEDS ? JSON.parse(process.env.AI_SEEDS) : [null, 1, 2, 3]);
export default async function ({ open, assert, log }) {
  const fails = [];
  for (const seed of SEEDS) {
    let r = null;
    for (let attempt = 0; attempt < 3 && !r; attempt++) {
      const page = await open('cam=0,0,40,0,-2' + (seed != null ? `&seed=${seed}` : ''));
      try {
        r = await page.evaluate(() => {
          const g = window.__game, ai = g.ai, THREE = g.camera.position.constructor;
          const head = new THREE(); let good = 0, goodAt = -1, alleyNonFlank = 0, sp = [], snaps = [];
          for (let step = 0; step < 600; step += 10) {
            window.__step(10);
            const eye = g.camera.position;
            let n = 0;
            for (const e of ai.enemies) {
              head.set(e.pos.x, e.pos.y + 1.6, e.pos.z);
              const d = Math.hypot(e.pos.x - eye.x, e.pos.z - eye.z);
              if (Math.abs(e.pos.x) < 8 && d >= 15 && d <= 35 && g.physics.hasLineOfSight(eye, head)) n++;
              if (step >= 300 && Math.abs(e.pos.x) > 9 && e.role !== 'flanker' && e.state !== 'flank') alleyNonFlank++;
            }
            if (n >= 2 && goodAt < 0) goodAt = step + 10;
            good = Math.max(good, n);
            if (step >= 150) for (const s of ai.squads) {
              const m = s.members.filter((e) => e.state !== 'cover');
              for (let a = 0; a < m.length; a++) { let nn = Infinity; for (let b = 0; b < s.members.length; b++) if (s.members[b] !== m[a]) nn = Math.min(nn, m[a].pos.distanceTo(s.members[b].pos)); if (nn < Infinity) sp.push(nn); }
            }
            if (step % 200 === 190) snaps.push(ai.enemies.map((e) => `${e.role[0]}:${e.state}@${e.pos.x.toFixed(0)},${e.pos.z.toFixed(0)}`).join(' '));
          }
          sp.sort((a, b) => a - b);
          return { good, goodAt, alleyNonFlank, spMin: sp[0] ?? null, spMed: sp[sp.length >> 1] ?? null, sp10: sp[Math.floor(sp.length * 0.1)] ?? null, snaps };
        });
      } catch (e) { log('retry', e.message.slice(0, 60)); }
      await page.close().catch(() => {});
    }
    log(`seed ${seed ?? 'default'}`, JSON.stringify(r));
    if (!r) { fails.push(`seed ${seed}: no result`); continue; }
    if (r.goodAt < 0) fails.push(`seed ${seed}: <2 street enemies with LOS at 15–35 m by step 600 (max ${r.good})`);
    if (r.alleyNonFlank > 0) fails.push(`seed ${seed}: non-flankers outside the street corridor (${r.alleyNonFlank} samples)`);
    if (r.spMed != null && r.spMed < 4) fails.push(`seed ${seed}: moving squad spacing median ${r.spMed.toFixed(2)} < 4 m`);
  }
  assert(!fails.length, fails.join('; '));
}
