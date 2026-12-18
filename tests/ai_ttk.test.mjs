// Damage tuning: hits to kill the player and time-to-death vs 1 and 3 enemies in the open at ~20 m.
export default async function ({ open, assert, log }) {
  const res = [];
  for (const n of [1, 3]) {
    const page = await open('noai&seed=9');
    const r = await page.evaluate(async (n) => {
      const kit = await import('/src/ai/testkit.js'); const { THREE } = kit; const g = window.__game;
      kit.ground(g); window.__step(1);
      g.ai.rebuildNav(new THREE.Box3(kit.P(-25, -0.5, -65), kit.P(25, 6, 65)));
      g.player.teleport(kit.P(0, 0, 0), 0, 0);
      let hits = 0, firstShot = -1, shots = 0;
      g.events.on('player:damaged', () => hits++);
      g.events.on('weapon:fire', (e) => { if (e.ownerTag === 'enemy') { shots++; if (firstShot < 0) firstShot = g.time; } });
      const sq = g.ai.createSquad();
      for (let i = 0; i < n; i++) g.ai.spawnEnemy(kit.P(-4 + i * 4, 0, -20), Math.PI, sq);
      const t0 = g.time;
      for (let i = 0; i < 60 * 40 && g.player.alive; i++) window.__step(1);
      return { alive: g.player.alive, hits, shots, ttd: g.time - t0, reaction: firstShot - t0 };
    }, n);
    res.push({ n, ...r });
    await page.close();
  }
  log(JSON.stringify(res));
  for (const r of res) {
    assert(!r.alive, `player should eventually die vs ${r.n} enemies in the open`);
    assert(r.hits >= 5 && r.hits <= 7, `player should survive ~4–6 hits (died on hit ${r.hits})`);
    assert(r.reaction >= 0.25, `reaction time before first shot ${r.reaction.toFixed(2)}s`);
  }
}
