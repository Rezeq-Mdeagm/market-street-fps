// Map & environment tests: collision coverage, doorways, stairs, cover points, spawn LOS, surfaces, draw-call budget.
export default async function ({ open, assert, log }) {
  const page = await open('noai&cam=0,0,55,0,-2');
  const res = await page.evaluate(() => {
    const g = window.__game, w = g.world, P = g.physics, V = g.camera.position.constructor;
    window.__step(2, 1 / 60, false); // broadphase update
    const out = { errors: [] };
    const down = new V(0, -1, 0);
    const ray = (o, d, len, solid = true) => P.raycast(o, d.clone().normalize(), len, { mask: 1, includeSensors: false, solid });

    // 1. ground everywhere in navBounds
    let miss = 0, n = 0;
    for (let x = w.navBounds.min.x + 0.5; x < w.navBounds.max.x; x += 1) for (let z = w.navBounds.min.z + 0.5; z < w.navBounds.max.z; z += 1) {
      n++; if (!ray(new V(x, 30, z), down, 40)) miss++;
    }
    out.groundMiss = miss; out.groundN = n;

    // 2. rays from street into every facade hit a wall before the building back
    let facadeMiss = [];
    for (let z = -58; z <= 58; z += 2) for (const s of [-1, 1]) for (const y of [1.0, 5.5]) {
      const h = ray(new V(0, y, z), new V(s, 0, 0), 30);
      if (y > 4 && [[1, 42, 46], [1, 0, 4], [1, -34, -30], [-1, 30, 34], [-1, -2, 2], [-1, -54, -50]].some(([as, a, b]) => as === s && z > a + 0.3 && z < b - 0.3)) continue; // open sky over alley
      const inAlley = [[1, 42, 46], [1, 0, 4], [1, -34, -30], [-1, 30, 34], [-1, -2, 2], [-1, -54, -50]].some(([as, a, b]) => as === s && z >= a - 0.3 && z <= b + 0.3);
      if (!h || Math.abs(h.point.x) > (inAlley ? 24.6 : 20.1)) facadeMiss.push([s, y, z, h && +h.point.x.toFixed(2)]);
    }
    // from back alleys inward too
    for (let z = -58; z <= 58; z += 3) for (const s of [-1, 1]) {
      const h = ray(new V(s * 22, 1.2, z), new V(-s, 0, 0), 50);
      if (s < 0 && z > 40 && z < 42) continue; // W2 through-route (open doors front & back)
      if (!h || Math.abs(h.point.x) < 7.9) facadeMiss.push(['back', s, z, h && +h.point.x.toFixed(2)]);
    }
    out.facadeMiss = facadeMiss;

    // 3. doorways passable (box clearance)
    const doors = [
      { name: 'cafe', x0: 6.5, x1: 10.5, zc: 36.0 },
      { name: 'shop-front', x0: -6.5, x1: -10.5, zc: 41.0 },
      { name: 'shop-back', x0: -18.0, x1: -22.0, zc: 41.0 },
      { name: 'workshop-door', x0: -6.5, x1: -10.5, zc: 7.6 },
      { name: 'workshop-garage', x0: -6.5, x1: -9.5, zc: 12.6 },
    ];
    out.doorBlocked = [];
    for (const d of doors) for (const dz of [-0.5, 0, 0.5]) for (const y of [0.35, 1.0, 1.7, 2.1]) {
      const o = new V(d.x0, y + 0.15, d.zc + dz), dir = new V(Math.sign(d.x1 - d.x0), 0, 0);
      const h = ray(o, dir, Math.abs(d.x1 - d.x0));
      if (h) out.doorBlocked.push([d.name, dz, y, +h.point.x.toFixed(2), h.meta?.surface]);
    }
    // through-building flank route: street -> back alley through W2
    out.throughBlocked = [];
    for (const y of [0.5, 1.2, 1.9]) { const h = ray(new V(-6, y, 41.0), new V(-1, 0, 0), 16); if (h) out.throughBlocked.push([y, +h.point.x.toFixed(2)]); }

    // 4. stairs: ramp rises monotonically, upper floor walkable
    const st = w.stairs[0]; out.stair = [];
    for (let z = st.z0 + 0.3; z < st.z1 - 0.3; z += 0.75) { const h = ray(new V(st.x, 6.5, z), down, 10); out.stair.push(h ? +h.point.y.toFixed(2) : null); }
    const uf = w.upperFloor; const hu = ray(new V(uf.x, uf.y + 1.5, uf.z), down, 3); out.upperY = hu ? +hu.point.y.toFixed(2) : null;

    // 5. cover points
    out.coverN = w.coverPoints.length; out.coverBad = [];
    let hi = 0, lo = 0;
    for (const c of w.coverPoints) {
      c.height === 'high' ? hi++ : lo++;
      const g0 = ray(new V(c.pos.x, c.pos.y + 0.5, c.pos.z), down, 0.8);
      if (!g0 || Math.abs(g0.point.y - c.pos.y) > 0.08) { out.coverBad.push(['ground', c.pos.toArray().map((v) => +v.toFixed(2)), g0 && +g0.point.y.toFixed(2)]); continue; }
      let inside = false;
      for (const y of [0.3, 0.9, 1.5]) { const o = new V(c.pos.x, c.pos.y + y, c.pos.z); if (ray(o, new V(1, 0, 0), 0.3) && ray(o, new V(-1, 0, 0), 0.3) || ray(o, new V(0, 0, 1), 0.3) && ray(o, new V(0, 0, -1), 0.3)) inside = true; const h = ray(o, new V(1, 0, 0), 0.001); if (h && h.toi === 0) inside = true; }
      if (inside) { out.coverBad.push(['inside', c.pos.toArray().map((v) => +v.toFixed(2))]); continue; }
      const hc = ray(new V(c.pos.x, c.pos.y + 0.55, c.pos.z), c.normal, 1.4);
      if (!hc) out.coverBad.push(['nocover', c.pos.toArray().map((v) => +v.toFixed(2)), c.normal.toArray().map((v) => +v.toFixed(2))]);
    }
    out.coverHi = hi; out.coverLo = lo;

    // 6. enemy spawns hidden from the player spawn eye
    const eye = w.playerSpawn.pos.clone(); eye.y += 1.62;
    out.spawnVisible = w.enemySpawns.filter((s) => P.hasLineOfSight(eye, s.pos.clone().setY(s.pos.y + 1.6)) || P.hasLineOfSight(eye, s.pos.clone().setY(s.pos.y + 0.9))).map((s) => s.pos.toArray());
    out.spawnN = w.enemySpawns.length;

    // 7. surfaces
    out.surf = { road: w.surfaceAt(new V(0, 0, 10)), side: w.surfaceAt(new V(6, 0.15, 10)), cafe: w.surfaceAt(new V(12, 0.15, 36)), back: w.surfaceAt(new V(21, 0.15, 8)), workshop: w.surfaceAt(new V(-12, 0.15, 12)) };
    out.interiors = w.interiors.length;

    // 8. map-only draw-call budget at spawn view (shadow pass included)
    const hidden = [];
    for (const c of g.scene.children) if (c !== w.root && !c.isLight && c !== g.camera && c.visible) { hidden.push(c); c.visible = false; }
    const camKids = g.camera.children.filter((c) => c.visible); camKids.forEach((c) => (c.visible = false));
    g.camera.updateMatrixWorld(true); w.update(0);
    g.renderer.info.reset(); g.renderer.shadowMap.needsUpdate = true; g.renderer.render(g.scene, g.camera);
    out.mapCalls = g.renderer.info.render.calls; out.mapTris = g.renderer.info.render.triangles;
    g.renderer.info.reset(); g.renderer.shadowMap.autoUpdate = false; g.renderer.render(g.scene, g.camera); g.renderer.shadowMap.autoUpdate = true;
    out.mapCallsNoShadow = g.renderer.info.render.calls; out.mapTrisNoShadow = g.renderer.info.render.triangles;
    hidden.forEach((c) => (c.visible = true)); camKids.forEach((c) => (c.visible = true));
    out.stats = w.stats;
    const t0 = performance.now(); for (let i = 0; i < 200; i++) w.update(1 / 60); out.updMs = (performance.now() - t0) / 200;
    return out;
  });
  log(JSON.stringify({ ground: `${res.groundMiss}/${res.groundN}`, cover: res.coverN, hi: res.coverHi, lo: res.coverLo, spawns: res.spawnN, interiors: res.interiors, surf: res.surf, stair: res.stair, upperY: res.upperY, mapCalls: res.mapCalls, mapTris: res.mapTris, noShadow: [res.mapCallsNoShadow, res.mapTrisNoShadow], stats: res.stats, updMs: res.updMs.toFixed(4) }));
  if (res.facadeMiss.length) log('facadeMiss', JSON.stringify(res.facadeMiss.slice(0, 12)));
  if (res.doorBlocked.length) log('doorBlocked', JSON.stringify(res.doorBlocked.slice(0, 12)));
  if (res.throughBlocked.length) log('throughBlocked', JSON.stringify(res.throughBlocked));
  if (res.coverBad.length) log('coverBad', res.coverBad.length, JSON.stringify(res.coverBad.slice(0, 12)));
  if (res.spawnVisible.length) log('spawnVisible', JSON.stringify(res.spawnVisible));
  assert(res.groundMiss === 0, 'ground missing under ' + res.groundMiss + ' grid cells');
  assert(res.facadeMiss.length === 0, 'facade rays missed walls');
  assert(res.doorBlocked.length === 0, 'doorways blocked');
  assert(res.throughBlocked.length === 0, 'through-building route blocked');
  assert(res.stair.every((y, i, a) => y !== null && (i === 0 || y >= a[i - 1] - 0.01)) && res.stair[0] < 1 && res.stair[res.stair.length - 1] > 3.2, 'stair not monotonic ramp');
  assert(res.upperY && Math.abs(res.upperY - 4.15) < 0.1, 'upper floor not walkable');
  assert(res.coverN >= 40, 'need >= 40 cover points');
  assert(res.coverBad.length === 0, 'bad cover points');
  assert(res.spawnN >= 6 && res.spawnVisible.length === 0, 'enemy spawns visible from player spawn');
  assert(res.surf.road === 'asphalt' && res.surf.side === 'concrete' && res.surf.cafe === 'tile' && res.surf.back === 'dirt', 'surfaceAt wrong');
  assert(res.interiors >= 4, 'interiors');
  assert(res.mapCalls <= 180, 'map draw calls ' + res.mapCalls + ' > 180');
  assert(res.mapTris <= 800000, 'map tris ' + res.mapTris + ' > 800k');
  await page.close();
  // ULTRA tier budget (extra set dressing)
  const pu = await open('noai&quality=ultra&cam=0,0,55,0,-2');
  const u = await pu.evaluate(() => {
    const g = window.__game, w = g.world; window.__step(1, 1 / 60, false);
    for (const c of g.scene.children) if (c !== w.root && !c.isLight && c !== g.camera) c.visible = false;
    g.camera.children.forEach((c) => (c.visible = false)); w.update(0);
    g.renderer.info.reset(); g.renderer.shadowMap.needsUpdate = true; g.renderer.render(g.scene, g.camera);
    return { ultra: w.stats.ultra, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, cover: w.coverPoints.length };
  });
  log('ultra', JSON.stringify(u));
  assert(u.ultra && u.calls <= 260 && u.tris <= 1600000, 'ultra budget ' + JSON.stringify(u));
  await pu.close();
}
