// From wave start, with the player standing still at the real spawn, squads must push into the 15–35 m band,
// use cover, and >= 2 distinct enemies must get line of sight within 15 s of sim time.
export default async function ({ open, assert, log }) {
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    const page = await open('god&seed=3');
    try {
      r = await page.evaluate(() => {
        const g = window.__game, ai = g.ai;
        let t0 = -1;
        g.events.on('game:wave', () => { if (t0 < 0) t0 = g.time; });
        for (let i = 0; i < 60 * 6 && t0 < 0; i++) window.__step(1);
        const seen = new Set(), inBand = new Set(), coverUsers = new Set(); let firstLos = -1, maxSimul = 0, shots = 0;
        g.events.on('weapon:fire', (e) => { if (e.ownerTag === 'enemy') shots++; });
        const dists = [];
        for (let i = 0; i < 60 * 15; i++) {
          window.__step(1);
          if (i % 15) continue;
          let simul = 0;
          for (const e of ai.enemies) {
            const d = e.pos.distanceTo(g.player.position);
            if (e.perception.canSee) { seen.add(e.id); simul++; if (firstLos < 0) firstLos = g.time - t0; }
            if (d >= 15 && d <= 35) inBand.add(e.id);
            if (e.state === 'cover') coverUsers.add(e.id);
          }
          maxSimul = Math.max(maxSimul, simul);
          if (i % 120 === 0) dists.push(ai.enemies.map((e) => `${e.state[0]}${e.pos.distanceTo(g.player.position).toFixed(0)}`).join(' '));
        }
        return { alive: ai.enemies.length, seen: seen.size, inBand: inBand.size, cover: coverUsers.size, firstLos, maxSimul, shots, dists };
      });
      await page.close(); break;
    } catch (e) { log('retry', e.message.slice(0, 60)); await page.close().catch(() => {}); }
  }
  log(JSON.stringify(r));
  assert(r.seen >= 2, `>=2 enemies must get LOS within 15 s (got ${r.seen})`);
  assert(r.inBand >= 2, `>=2 enemies must reach the 15–35 m band (got ${r.inBand})`);
  assert(r.cover >= 2, `>=2 enemies must use cover (got ${r.cover})`);
  assert(r.shots > 0, 'enemies must fire');
}
