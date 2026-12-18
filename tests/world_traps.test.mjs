// Capsule-trap sweep: the player must never be wedged where only one way out exists.
// Found while filming: an upright tyre beside the burnt car formed a V-notch that pinned the player at z≈25.
export default async ({ open, assert, log }) => {
  const page = await open('god&noai');
  const res = await page.evaluate(() => {
    const g = window.__game, I = g.input, p = g.player, V = p.position.constructor, w = g.physics.world;
    const dirs = ['KeyW', 'KeyS', 'KeyA', 'KeyD'], traps = [];
    let tested = 0;
    for (let z = 52; z >= -56; z -= 1.5) for (let x = -7; x <= 7; x += 1.5) {
      p.teleport(new V(x, 0.05, z), 0, 0);
      // skip spots inside geometry
      let inside = false;
      w.intersectionsWithShape(p.collider.translation(), p.collider.rotation(), p.collider.shape, (o) => { if (o.handle !== p.collider.handle && (o.collisionGroups() >>> 16) & 1) { const m = g.physics.getMeta(o); if (m?.surface !== 'asphalt' && m?.surface !== 'concrete' || o.translation().y > 0.2) inside = true; } return !inside; });
      if (inside) continue;
      tested++;
      let free = 0;
      for (const d of dirs) {
        p.teleport(new V(x, 0.05, z), 0, 0);
        const s = p.position.clone();
        I.simKey(d, true); for (let i = 0; i < 20; i++) g.tick(1 / 60, false); I.simKey(d, false); g.tick(1 / 60, false);
        if (p.position.distanceTo(s) > 0.25) free++;
      }
      if (free === 0 || (free <= 1 && Math.abs(x) < 4.5)) traps.push(`(${x},${z}) free=${free}`); // 0 exits anywhere, or a single-exit wedge in the open road
    }
    return { tested, traps };
  });
  log(`tested ${res.tested} free cells; traps: ${res.traps.length ? res.traps.join(' ') : 'none'}`);
  assert(res.tested > 300, 'sweep covered too few cells');
  assert(res.traps.length === 0, `capsule traps found: ${res.traps.join(' ')}`);
};
