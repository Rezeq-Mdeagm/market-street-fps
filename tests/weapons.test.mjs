// Weapons subsystem tests: ballistics travel time + drop + falloff, recoil, reload state machine, ADS, pools, perf.
export default async function ({ open, assert, log }) {
  let page;
  for (let i = 0; i < 4; i++) { try { page = await open('noai'); await page.evaluate(() => window.__game.weapons.def); break; } catch (e) { log('reopen', e.message.slice(0, 60)); await new Promise((r) => setTimeout(r, 4000)); } }
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // ---- 1. travel time, drop and falloff against static targets (high above the map)
  const bal = await ev(() => {
    const g = window.__game, T = g.physics.R; const res = {};
    const mk = (dist) => {
      const ent = { hits: [], takeDamage(info) { this.hits.push({ t: g.time, y: info.point.y, amount: info.amount }); return { killed: false, headshot: false }; } };
      const c = g.physics.addStaticBox({ x: 0, y: 40, z: 50 - dist }, { x: 6, y: 6, z: 0.05 }, { surface: 'metal', entity: ent });
      return { ent, c };
    };
    for (const dist of [20, 100, 300]) {
      const { ent, c } = mk(dist);
      const t0 = g.time;
      g.ballistics.fire({ origin: { x: 0, y: 40, z: 50 }, dir: { x: 0, y: 0, z: -1 }, speed: 880, damage: 30, falloff: g.weapons.def.falloff, owner: null, ownerTag: 'player', weaponId: 'ar' });
      for (let i = 0; i < 60 && !ent.hits.length; i++) window.__step(1, 1 / 60);
      const h = ent.hits[0];
      res[dist] = h ? { dt: h.t - t0, drop: 40 - h.y, amount: h.amount } : null;
      g.physics.removeCollider(c);
    }
    return res;
  });
  log('ballistics', JSON.stringify(bal));
  for (const d of [100, 300]) {
    const r = bal[d]; assert(r, `no hit at ${d} m`);
    const tExp = d / 880; // ~0.114 s / 0.341 s
    assert(Math.abs(r.dt - tExp) < 2.5 / 60, `travel time at ${d} m: ${r.dt.toFixed(3)} vs ${tExp.toFixed(3)}`);
    const dropExp = 0.5 * 9.81 * tExp * tExp;
    assert(r.drop > dropExp * 0.6 && r.drop < dropExp * 1.6, `drop at ${d} m ${r.drop.toFixed(3)} vs ${dropExp.toFixed(3)}`);
  }
  assert(bal[300].drop > bal[100].drop * 4, 'drop grows with distance');
  assert(bal[100].amount < bal[20].amount, 'damage falls off with distance');

  // ---- 2. recoil climbs pitch under sustained fire
  const rec = await ev(() => {
    const g = window.__game, w = g.weapons, p = g.player;
    window.__step(60, 1 / 60);
    const p0 = p.pitch, a0 = w.ammo;
    g.input.simButton(0, true);
    window.__step(24, 1 / 60);
    const p1 = p.pitch, a1 = w.ammo;
    g.input.simButton(0, false); window.__step(2, 1 / 60);
    return { p0, p1, fired: a0 - a1, canFire: p.canFire?.() };
  });
  log('recoil', JSON.stringify(rec));
  assert(rec.fired >= 4, `full auto fired ${rec.fired} rounds in 0.4 s`);
  assert(rec.p1 - rec.p0 > 0.02, `pitch climbed ${(rec.p1 - rec.p0).toFixed(4)} rad`);

  // ---- 3. reload state machine: tactical vs empty
  const rl = await ev(() => {
    const g = window.__game, w = g.weapons, inv = w.inventory.ar, stages = [];
    const off = g.events.on('weapon:reload', (e) => stages.push(e.stage + '@' + (g.time - t0).toFixed(2)));
    let t0 = g.time;
    inv.ammo = 10; inv.reserve = 100;
    g.input.simKey('KeyR', true); window.__step(1, 1 / 60); g.input.simKey('KeyR', false);
    const st0 = w.state;
    window.__step(Math.round(1.0 * 60), 1 / 60);
    const midAmmo = inv.ammo;
    window.__step(Math.round(1.2 * 60), 1 / 60);
    const tac = { st0, midAmmo, ammo: inv.ammo, reserve: inv.reserve, state: w.state, stages: stages.slice() };
    stages.length = 0; t0 = g.time;
    inv.ammo = 0;
    w.startReload();
    window.__step(Math.round(2.2 * 60), 1 / 60);
    const stillReloadingAtTac = w.state === 'reload';
    window.__step(Math.round(0.6 * 60), 1 / 60);
    const emp = { ammo: inv.ammo, reserve: inv.reserve, state: w.state, stillReloadingAtTac, stages: stages.slice() };
    // cancel via switch
    inv.ammo = 5; w.startReload(); window.__step(10, 1 / 60); w.switchTo('pistol'); const canc = stages.includes('cancel') || w.state !== 'reload';
    window.__step(60, 1 / 60); const sw = w.currentId;
    w.switchTo('ar'); window.__step(60, 1 / 60);
    off();
    return { tac, emp, canc, sw };
  });
  log('reload', JSON.stringify(rl));
  assert(rl.tac.st0 === 'reload', 'R starts reload');
  assert(rl.tac.midAmmo === 10, 'ammo not committed before mag-in');
  assert(rl.tac.ammo === 30 && rl.tac.reserve === 80, 'tactical reload refills 20 from reserve');
  assert(rl.tac.state === 'idle', 'tactical reload ends ~2.05 s');
  assert(!rl.tac.stages.some((s) => s.startsWith('bolt')), 'no bolt stage on tactical');
  assert(rl.emp.stillReloadingAtTac, 'empty reload slower than tactical');
  assert(rl.emp.ammo === 30 && rl.emp.state === 'idle', 'empty reload completes');
  assert(rl.emp.stages.some((s) => s.startsWith('bolt')), 'empty reload has bolt stage');
  assert(rl.canc, 'switch cancels reload');
  assert(rl.sw === 'pistol', 'weapon switch works');

  // ---- 4. ADS changes FOV through aim state
  const ads = await ev(() => {
    const g = window.__game, w = g.weapons; window.__step(30, 1 / 60);
    const f0 = g.camera.fov;
    g.input.simButton(2, true); window.__step(30, 1 / 60);
    const f1 = g.camera.fov, a = w.ads, spread = w.spreadDeg;
    g.input.simButton(2, false); window.__step(30, 1 / 60);
    return { f0, f1, a, spread, f2: g.camera.fov };
  });
  log('ads', JSON.stringify(ads));
  assert(ads.a > 0.99, 'ADS reached in 0.5 s');
  assert(ads.f1 < ads.f0 * 0.85, `fov narrowed ${ads.f0.toFixed(1)} -> ${ads.f1.toFixed(1)}`);
  assert(ads.spread < 0.2, 'ADS spread tight');

  // ---- 5. pools stable after 2000 shots; 6. JS cost during full auto
  const pool = await ev(() => {
    const g = window.__game, b = g.ballistics;
    const c = g.physics.addStaticBox({ x: 0, y: 40, z: 20 }, { x: 10, y: 10, z: 0.3 }, { surface: 'concrete' });
    for (let i = 0; i < 2000; i++) {
      b.fire({ origin: { x: (Math.random() - 0.5) * 8, y: 40 + (Math.random() - 0.5) * 8, z: 50 }, dir: { x: 0, y: 0, z: -1 }, speed: 880, damage: 30, ownerTag: 'player', weaponId: 'ar', tracer: i % 3 === 0 });
      if (i % 10 === 9) window.__step(1, 1 / 60);
    }
    window.__step(120, 1 / 60);
    const st = b.stats();
    g.physics.removeCollider(c);
    // full-auto timing
    const w = g.weapons; w.inventory.ar.ammo = 30; w.inventory.ar.reserve = 300;
    g.input.simButton(0, true);
    const t0 = performance.now(); let n = 0;
    for (let i = 0; i < 60; i++) { g.tick(1 / 60, false); n++; }
    const ms = (performance.now() - t0) / n;
    g.input.simButton(0, false);
    return { ...st, ms, geos: g.renderer.info.memory.geometries };
  });
  log('pools', JSON.stringify(pool));
  assert(pool.active === 0, 'all projectiles retired');
  assert(pool.decals <= 150, 'decals capped');
  assert(pool.tracersFree === 48, 'tracer pool fully returned');
  assert(pool.ms < 6, `full-auto tick ${pool.ms.toFixed(2)} ms (whole game, SwiftShader box)`);

  // ---- 7. sustained fire 3 s (auto-reload between mags): viewmodel/arms stay finite and attached
  const sus = await ev(() => {
    const g = window.__game, w = g.weapons, cam = g.camera;
    w.switchTo('ar'); window.__step(60, 1 / 60);
    w.inventory.ar.ammo = 30; w.inventory.ar.reserve = 210;
    const T = w._THREE, c = new T.Vector3(), q = new T.Vector3();
    let bad = 0, far = 0, maxD = 0, reloads = 0;
    const off = g.events.on('weapon:reload', (e) => { if (e.stage === 'start') reloads++; });
    g.input.simButton(0, true);
    for (let i = 0; i < 180 + 150; i++) {
      window.__step(1, 1 / 60);
      cam.getWorldPosition(c);
      w.root.traverse((o) => {
        if (!o.matrixWorld.elements.every(Number.isFinite)) bad++;
        if (o.isMesh && o.visible) { q.setFromMatrixPosition(o.matrixWorld); const d = q.distanceTo(c); maxD = Math.max(maxD, d); if (d > 0.6) far++; }
      });
      for (const a of [w.armL, w.armR]) if (!a.elbow.toArray().every(Number.isFinite)) bad++;
    }
    g.input.simButton(0, false); off();
    const shells = g.ballistics.fx.shells.filter((s) => s.alive && !s.p.toArray().every(Number.isFinite)).length;
    return { bad, far, maxD, reloads, ammo: w.ammo, reserve: w.reserve, shells };
  });
  log('sustained', JSON.stringify(sus));
  assert(sus.bad === 0, 'non-finite viewmodel matrices');
  assert(sus.far === 0, `viewmodel part drifted ${sus.maxD.toFixed(2)} m from the eye`);
  assert(sus.reloads >= 1 && sus.reserve < 210, 'auto-reload while holding the trigger');
  assert(sus.shells === 0, 'non-finite shells');
  await page.close();
}
