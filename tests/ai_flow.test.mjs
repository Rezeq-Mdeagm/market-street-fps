// Wave director / game flow: wave sizes, score, intermission, player death -> respawn + wave reset, ?noai.
export default async function ({ open, assert, log }) {
  let page = await open('seed=2');
  const r = await page.evaluate(async () => {
    const g = window.__game, ai = g.ai;
    const ev = { wave: [], score: [], died: 0, callouts: {} };
    g.events.on('game:wave', (e) => ev.wave.push({ ...e, t: +g.time.toFixed(2) }));
    g.events.on('game:score', (e) => ev.score.push(e));
    g.events.on('enemy:died', () => ev.died++);
    g.events.on('enemy:callout', (e) => { ev.callouts[e.kind] = (ev.callouts[e.kind] ?? 0) + 1; });
    const step = (sec) => { for (let i = 0; i < sec * 60; i++) window.__step(1); };
    g.player.god = true;
    step(3.5);
    const w1 = { alive: ai.enemies.length, wave: ai.wave };
    // let them hunt for a while
    step(6);
    const hunt = ai.enemies.map((e) => e.state);
    // kill wave 1 (headshots)
    const killAll = () => { for (const e of [...ai.enemies]) e.takeDamage({ amount: 500, part: 'head', source: g.player, sourceTag: 'player', dir: { x: 0, y: 0, z: -1 }, point: e.pos.clone() }); };
    killAll();
    const afterKill = { alive: ai.enemies.length, score: ai.score, kills: ai.kills, phase: ai.phase };
    step(8.5);
    const w2 = { wave: ai.wave, total: ai.waveTotal, alive: ai.enemies.length, toSpawn: ai.toSpawn };
    step(4);
    const w2b = { alive: ai.enemies.length, toSpawn: ai.toSpawn, max: ai.maxAlive };
    // player death -> respawn & wave restart
    g.player.god = false;
    g.player.takeDamage({ amount: 1000, source: ai.enemies[0], dir: { x: 0, y: 0, z: 1 } });
    const dead = { alive: g.player.alive, phase: ai.phase };
    step(3.4);
    const resp = { alive: g.player.alive, enemies: ai.enemies.length, phase: ai.phase };
    step(3);
    const restarted = { wave: ai.wave, alive: ai.enemies.length };
    return { w1, hunt, afterKill, w2, w2b, dead, resp, restarted, ev };
  });
  log(JSON.stringify(r));
  assert(r.w1.wave === 1 && r.w1.alive === 4, 'wave 1 spawns 4');
  assert(r.afterKill.score === 600 && r.afterKill.kills === 4, 'score 100/kill +50 headshot');
  assert(r.ev.score.length === 4 && r.ev.died === 4, 'game:score / enemy:died events');
  assert(r.w2.wave === 2 && r.w2.total === 6, 'wave 2 has 6 enemies');
  assert(r.w2b.alive + r.w2b.toSpawn === 6 && r.w2b.alive <= 10, 'wave 2 alive/toSpawn');
  assert(r.dead.alive === false && r.dead.phase === 'dead', 'player death noticed');
  assert(r.resp.alive === true && r.resp.enemies === 0, 'respawned after ~3 s with enemies cleared');
  assert(r.restarted.wave === 2 && r.ev.wave.filter((w) => w.wave === 2).length === 2, 'wave 2 restarted');
  await page.close();

  page = await open('noai&seed=2');
  const n = await page.evaluate(() => { window.__step(600); return window.__game.ai.enemies.length; });
  assert(n === 0, '?noai spawns nothing');
  await page.close();
}
