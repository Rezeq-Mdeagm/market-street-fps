// NavGrid: build time, A* around a wall, through a doorway gap, and an agent physically walking the path.
import os from 'node:os';
export default async function ({ open, assert, log }) {
  // the box is shared by several agents: scale time limits by CPU oversubscription (2 cores)
  const load = Math.max(1, os.loadavg()[0] / os.cpus().length);
  const page = await open('noai&seed=7');
  const r = await page.evaluate(async () => {
    const kit = await import('/src/ai/testkit.js');
    const { THREE } = kit;
    const g = window.__game;
    // real level: build over world.navBounds (the shipping case)
    window.__step(1); // broad phase must know the level before shape queries
    const nb = g.world.navBounds;
    g.ai.rebuildNav(); const realNav = g.ai.nav; const realMs = realNav.stats.buildMs;
    const real = { ms: realMs, cells: realNav.n, walk: realNav.walk.reduce((a, b) => a + b, 0), cover: g.ai.cover.points.length, authored: g.world.coverPoints.length,
      rays: realNav.stats.rays, size: nb ? [+(nb.max.x - nb.min.x).toFixed(1), +(nb.max.z - nb.min.z).toFixed(1)] : null, queries: realNav.stats.queries, raysMs: realNav.stats.raysMs };
    // wall across x∈[-20,20] at z=-30 with a 1.6 m doorway at x∈[3,4.6]
    kit.wallX(g, -20, 20, -30, 3, 0.4, [[3, 4.6]]);
    // solid wall x∈[-6,6] at z=-50 (path must go around)
    kit.wallX(g, -6, 6, -50, 3, 0.4, []);
    // narrow alley: two parallel walls 1.5 m apart along z, x = 14.6 / 16.1 from z -60..-40
    kit.wallZ(g, -62, -40, 14.6, 3); kit.wallZ(g, -62, -40, 16.1, 3);
    window.__step(1);
    const ai = g.ai;
    const t0 = performance.now();
    ai.rebuildNav(new THREE.Box3(kit.P(-25, -0.5, -65), kit.P(25, 6, 65)));
    const buildMs = performance.now() - t0;
    const nav = ai.nav; const O = kit.OX;
    const out = new Float32Array(512);
    const res = {};
    // 1) doorway
    let n = nav.findPath(O, -22, O, -38, out);
    const pts = Array.from(out.slice(0, n * 2));
    let crossX = null;
    let px = O, pz = -22;
    for (let i = 0; i < n; i++) {
      const x = out[i * 2], z = out[i * 2 + 1];
      if ((pz > -30) !== (z > -30)) crossX = px - O + (x - px) * ((-30 - pz) / (z - pz));
      px = x; pz = z;
    }
    let len = 0; px = O; pz = -22; for (let i = 0; i < n; i++) { len += Math.hypot(out[i * 2] - px, out[i * 2 + 1] - pz); px = out[i * 2]; pz = out[i * 2 + 1]; }
    res.door = { n, crossX, len, ms: nav.stats.lastMs, pts };
    // 2) around a solid wall
    n = nav.findPath(O, -45, O, -55, out);
    let cross2 = null; px = O; pz = -45;
    for (let i = 0; i < n; i++) { const x = out[i * 2], z = out[i * 2 + 1]; if ((pz > -50) !== (z > -50)) cross2 = px - O + (x - px) * ((-50 - pz) / (z - pz)); px = x; pz = z; }
    res.around = { n, cross2, ms: nav.stats.lastMs };
    // 3) through the narrow alley (enter from z=-40 end, exit z=-62? closed: go to alley middle)
    n = nav.findPath(O + 15.35, -36, O + 15.35, -55, out);
    res.alley = { n, last: [out[(n - 1) * 2], out[(n - 1) * 2 + 1]] };
    // 4) long path, full length of the street (timing)
    const times = [], sm = [];
    for (let k = 0; k < 7; k++) { nav.findPath(O - 20, 60, O + 20, -62, out); times.push(nav.stats.lastMs); sm.push(nav.stats.smoothMs); }
    times.sort((a, b) => a - b); sm.sort((a, b) => a - b);
    res.longMs = times[3]; res.longSmoothMs = sm[3]; res.longExpanded = nav.stats.expanded;
    res.walkable = nav.walk.reduce((a, b) => a + b, 0); res.cells = nav.n;
    res.cover = ai.cover.points.length;
    // 5) walk it: an enemy physically follows the doorway path
    const e = ai.spawnEnemy(kit.P(0, 0, -22), Math.PI, null, { alert: false });
    e.perception.range = 0; // blind: pure locomotion test
    e.moveTo(O, -38, 'jog');
    let maxStuck = 0, t = 0, through = false;
    for (let i = 0; i < 900; i++) {
      window.__step(1);
      t += 1 / 60;
      if (Math.abs(e.pos.z + 30) < 0.4 && e.pos.x - O > 3 && e.pos.x - O < 4.6) through = true;
      if (e.arrived) break;
    }
    res.walk = { arrived: e.arrived, t, pos: [e.pos.x, e.pos.y, e.pos.z], through, stuck: e.stuckCount ?? 0 };
    // 6) walk around the solid wall
    e.moveTo(O, -55, 'run');
    t = 0;
    for (let i = 0; i < 1200; i++) { window.__step(1); t += 1 / 60; if (e.arrived) break; }
    res.walk2 = { arrived: e.arrived, t, pos: [e.pos.x, e.pos.y, e.pos.z], stuck: e.stuckCount ?? 0 };
    return { real, buildMs, raysMs: nav.stats.raysMs, queries: nav.stats.queries, ...res };
  });
  log(JSON.stringify({ real: r.real, buildMs: r.buildMs.toFixed(1), raysMs: r.raysMs, queries: r.queries, cells: r.cells, walkable: r.walkable, cover: r.cover, door: { n: r.door.n, crossX: r.door.crossX, len: r.door.len.toFixed(1), ms: r.door.ms.toFixed(2) }, around: r.around, alley: r.alley, longMs: r.longMs.toFixed(2), longSmoothMs: r.longSmoothMs.toFixed(2), longExpanded: r.longExpanded, walk: r.walk, walk2: r.walk2 }));
  assert(r.real.ms < 150 * load, `(load x${load.toFixed(1)}) real-map nav build ${r.real.ms.toFixed(1)}ms >= 150`);
  assert(r.buildMs < 150 * load, `nav build ${r.buildMs.toFixed(1)}ms >= 150`);
  assert(r.door.n > 0 && r.door.crossX > 3 && r.door.crossX < 4.6, `path must cross the doorway gap, crossX=${r.door.crossX}`);
  assert(r.door.len < 25, 'doorway path should be short (not around the wall)');
  assert(r.around.n > 0 && Math.abs(r.around.cross2) > 6.2, `path must go around the solid wall, cross=${r.around.cross2}`);
  assert(r.alley.n > 0 && Math.abs(r.alley.last[1] + 55) < 1, 'path into the 1.5 m alley');
  assert(r.walk.arrived && r.walk.through, `agent should walk through the doorway: ${JSON.stringify(r.walk)}`);
  assert(r.walk2.arrived, `agent should walk around the wall: ${JSON.stringify(r.walk2)}`);
  await page.close();
}
