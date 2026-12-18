// FX: a player shot warms the viewmodel region by a visible but non-saturating amount for 1-2 frames, and 3 s of
// sustained real fire never clips the gun/sleeve region to white. Region = lower-right 45% of the frame (gun + hands).
export default async function ({ open, shot, assert, log }) {
  const page = await open('cam=0,0,30,0,-2&noai&god');
  const r = await page.evaluate(() => {
    const g = window.__game; window.__step(25, 1 / 60, true);
    const gl = g.renderer.getContext(), c = g.renderer.domElement;
    const reg = () => { const W = Math.floor(c.width * 0.45), H = Math.floor(c.height * 0.45); const px = new Uint8Array(4 * W * H);
      gl.readPixels(c.width - W, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = 0, n = 0, white = 0;
      for (let i = 0; i < px.length; i += 4) { s += px[i] + px[i + 1] + px[i + 2]; if (px[i] > 248 && px[i + 1] > 248 && px[i + 2] > 248) white++; n++; }
      return { lum: s / n / 3, white: white / n * 100 }; };
    g.render(0); const base = reg();
    const d = g.camera.getWorldDirection(g.camera.position.clone());
    g.events.emit('weapon:fire', { pos: g.camera.position.clone().addScaledVector(d, 1.2), dir: d, weaponId: 'ar', ownerTag: 'player' });
    const f = []; for (let i = 0; i < 4; i++) { g.tick(1 / 60, true); f.push(reg()); }
    // sustained real fire for 3 s (trigger held); track worst white-clip fraction on rendered frames
    let worst = 0; g.input.simButton(0, true);
    for (let i = 0; i < 180; i++) { const rnd = i % 3 === 0; g.tick(1 / 60, rnd); if (rnd) worst = Math.max(worst, reg().white); }
    return { base, f, worst, baseWhite: base.white };
  });
  const lift = r.f.map((x) => +(x.lum / r.base.lum - 1).toFixed(3));
  log('base', r.base.lum.toFixed(1), 'lift per frame', lift.join(' '), 'worst white% during 3s fire', r.worst.toFixed(2), 'base white%', r.baseWhite.toFixed(2));
  assert(lift[0] >= 0.08 && lift[0] <= 0.25, 'flash frame lift should be visible but not saturating (+8..25%): ' + lift[0]);
  assert(lift[3] < 0.04, 'flash must decay within ~4 frames');
  assert(r.worst - r.baseWhite < 1.0, 'sustained fire must not clip the viewmodel to white: ' + r.worst);
  await shot(page, 'shots/fx_sustained_fire.png', { steps: 0 });
  await page.close();
}
