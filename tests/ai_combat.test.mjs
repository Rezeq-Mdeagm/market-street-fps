import os from 'node:os';
// Cover selection, never-fire-without-LOS, squad spacing, flanking geometry, and 10-enemy perf.
const SETUP = async (opts = {}) => {
  const kit = await import('/src/ai/testkit.js');
  const { THREE } = kit;
  const g = window.__game;
  kit.combatArena(g);
  // a fake cover point with NO obstacle (must never be chosen)
  kit.cover(g, 5, -12, 0, 1, 'low');
  window.__step(1);
  g.ai.rebuildNav(new THREE.Box3(kit.P(-25, -0.5, -65), kit.P(25, 6, 65)));
  g.player.teleport(kit.P(0, 0, 0), 0, 0);
  window.__step(1);
  // invariant probe: every enemy shot must have world-LOS from muzzle to the player's upper body
  window.__fireLog = { shots: 0, blocked: 0 };
  g.events.on('weapon:fire', (e) => {
    if (e.ownerTag !== 'enemy') return;
    window.__fireLog.shots++;
    const eye = g.player.eye;
    const tgt = new THREE.Vector3(eye.x, eye.y - 0.42, eye.z);
    const tgt2 = new THREE.Vector3(eye.x, eye.y - 0.3, eye.z);
    if (!g.physics.hasLineOfSight(e.pos, tgt) && !g.physics.hasLineOfSight(e.pos, tgt2)) window.__fireLog.blocked++;
  });
  return { kit, THREE, g };
};

export default async function ({ open, assert, log }) {
  // ---------------- 1) cover choice + LOS invariant + spacing
  let page = await open('noai&god&seed=11');
  await page.evaluate(`window.__SETUP = ${SETUP.toString()}`);
  const r1 = await page.evaluate(async () => {
    const { THREE, g, kit } = await window.__SETUP();
    const ai = g.ai;
    const e = ai.spawnEnemy(kit.P(1, 0, -34), 0);
    e.perception.inform(g.player.position, { instant: true });
    let hidAt = -1, losWhenHidden = null, coverPos = null, coverH = null;
    for (let i = 0; i < 60 * 12; i++) {
      window.__step(1);
      if (e.state === 'cover' && e.sub === 'hide' && e.crouch > 0.95 && e.cover?.height === 'low') {
        const eye = e.getEye(new THREE.Vector3());
        losWhenHidden = g.physics.hasLineOfSight(g.player.eye, eye);
        hidAt = i / 60; coverPos = e.cover.pos.toArray(); coverH = e.cover.height; break;
      }
      if (e.state === 'cover' && e.sub === 'hide' && e.cover?.height === 'high' && e.subTime > 0.3) {
        const eye = e.getEye(new THREE.Vector3());
        losWhenHidden = g.physics.hasLineOfSight(g.player.eye, eye);
        hidAt = i / 60; coverPos = e.cover.pos.toArray(); coverH = e.cover.height; break;
      }
    }
    // squad of 4 more joins; 20 s of combat with the player ducking in and out of cover
    const sq = ai.createSquad();
    const others = [];
    for (let k = 0; k < 4; k++) others.push(ai.spawnEnemy(kit.P(-6 + k * 4, 0, -40), 0, sq));
    for (const o of others) o.perception.inform(g.player.position, { instant: true });
    let minSpacing = Infinity, samples = 0, states = {};
    for (let i = 0; i < 60 * 20; i++) {
      if (i % 240 === 0) g.player.teleport(kit.P(i % 480 === 0 ? 0 : -4, 0, i % 480 === 0 ? 0 : -1.4), 0, 0);
      window.__step(1);
      if (i % 30 === 0) {
        const inCover = [e, ...others].filter((x) => x.alive && x.state === 'cover');
        for (let a = 0; a < inCover.length; a++) for (let b = a + 1; b < inCover.length; b++) {
          minSpacing = Math.min(minSpacing, inCover[a].cover.pos.distanceTo(inCover[b].cover.pos)); samples++;
        }
        for (const x of [e, ...others]) states[x.state] = (states[x.state] ?? 0) + 1;
      }
    }
    return { hidAt, losWhenHidden, coverPos, coverH, fire: window.__fireLog, minSpacing, samples, states, shots: ai.stats.shots };
  });
  log('cover/LOS/spacing', JSON.stringify(r1));
  assert(r1.hidAt >= 0, 'enemy should reach cover and hide');
  assert(r1.losWhenHidden === false, 'player eye must NOT see the hidden enemy head');
  assert(!(Math.abs(r1.coverPos[0] - 405) < 0.1 && Math.abs(r1.coverPos[2] + 12) < 0.1), 'fake cover point must be rejected');
  assert(r1.fire.shots > 10, `enemies should be shooting (shots=${r1.fire.shots})`);
  assert(r1.fire.blocked === 0, `enemies fired ${r1.fire.blocked} shots without LOS`);
  assert(r1.samples > 0 && r1.minSpacing >= 3.9, `squad cover spacing ${r1.minSpacing}`);
  await page.close();

  // ---------------- 2) flank
  page = await open('noai&god&seed=5');
  await page.evaluate(`window.__SETUP = ${SETUP.toString()}`);
  const r2 = await page.evaluate(async () => {
    const { THREE, g, kit } = await window.__SETUP();
    const ai = g.ai;
    const sq = ai.createSquad();
    const m = [ai.spawnEnemy(kit.P(0, 0, -30), 0, sq), ai.spawnEnemy(kit.P(3, 0, -31), 0, sq), ai.spawnEnemy(kit.P(-3, 0, -31), 0, sq)];
    for (const x of m) x.perception.inform(g.player.position, { instant: true });
    let result = null, ordered = null;
    const origDone = sq.flankDone.bind(sq);
    sq.flankDone = (f) => {
      const anchor = sq.members.find((x) => x.role === 'anchor' && x !== f);
      const P = g.player.position;
      const a = new THREE.Vector3(f.pos.x - P.x, 0, f.pos.z - P.z).normalize();
      const b = new THREE.Vector3(anchor.pos.x - P.x, 0, anchor.pos.z - P.z).normalize();
      const ang = THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, a.dot(b)))));
      const eye = new THREE.Vector3(f.pos.x, f.pos.y + 1.55, f.pos.z);
      const los = g.physics.hasLineOfSight(eye, g.player.eye);
      if (!result) result = { ang, los, flank: f.pos.toArray(), anchor: anchor.pos.toArray(), t: g.time };
      origDone(f);
    };
    for (let i = 0; i < 60 * 35 && !result; i++) {
      window.__step(1);
      if (!ordered && sq.flanker) ordered = { t: g.time, id: sq.flanker.id, goal: sq.flanker.flankGoal.toArray() };
    }
    return { result, ordered, fire: window.__fireLog };
  });
  log('flank', JSON.stringify(r2));
  assert(r2.ordered, 'squad should order a flank');
  assert(r2.result, 'flanker should reach its flank position');
  assert(r2.result.ang > 60, `flank angle ${r2.result.ang?.toFixed(1)}° must be > 60° from the anchor's`);
  assert(r2.result.los, 'flanker must have LOS to the player at the end of the flank');
  assert(r2.fire.blocked === 0, 'no shots without LOS (flank run)');
  await page.close();

  // ---------------- 3) perf: 10 enemies in combat
  page = await open('noai&god&seed=3');
  await page.evaluate(`window.__SETUP = ${SETUP.toString()}`);
  const r3 = await page.evaluate(async () => {
    const { THREE, g, kit } = await window.__SETUP();
    const ai = g.ai;
    for (let s = 0; s < 3; s++) {
      const sq = ai.createSquad();
      for (let k = 0; k < (s === 0 ? 4 : 3); k++) {
        const e = ai.spawnEnemy(kit.P(-10 + s * 10 + k * 1.5, 0, -36 - k), 0, sq);
        e.perception.inform(g.player.position, { instant: true });
      }
    }
    window.__step(300);
    const preFrameMax = ai.nav.stats.frameMax; ai.nav.stats.frameMax = 0;
    // measure: full tick (no render) and AI share
    let tot = 0, aiMs = 0, aiMax = 0; const N = 120;
    for (let i = 0; i < N; i++) {
      const t0 = performance.now(); g.tick(1 / 60, false); tot += performance.now() - t0;
      aiMs += ai.stats.aiMs; aiMax = Math.max(aiMax, ai.stats.aiMs);
    }
    const states = {}; for (const e of ai.enemies) states[e.state] = (states[e.state] ?? 0) + 1;
    return { alive: ai.enemies.length, tickMs: tot / N, aiMs: aiMs / N, aiMax, states, navReq: ai.nav.stats.requests, navMax: ai.nav.stats.maxMs, navFrameMax: ai.nav.stats.frameMax, preFrameMax, rays: ai.los.count, fire: window.__fireLog };
  });
  log('perf', JSON.stringify(r3));
  assert(r3.alive === 10, '10 enemies alive');
  const load = Math.max(1, os.loadavg()[0] / os.cpus().length);
  assert(r3.tickMs < 3 * load, `JS tick ${r3.tickMs.toFixed(2)}ms with 10 enemies`);
  assert(r3.fire.blocked === 0, 'no shots without LOS (perf run)');
  await page.close();
}
