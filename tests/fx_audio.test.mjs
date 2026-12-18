// FX audio: unlock builds the graph + synthesized buffers; events create voices without errors; voice cap holds.
export default async function ({ open, assert, log }) {
  const page = await open('noai');
  const r = await page.evaluate(async () => {
    const g = window.__game, a = g.audio, ev = g.events;
    const ctx = a.unlock(); out0 = { coreMs: a.bakeMs }; a.bakeAll();
    if (!ctx) return { noctx: true };
    const P = (x, y, z) => g.camera.position.clone().set(x, y, z);
    const out = { ...out0, bakeMs: a.bakeTotalMs, buffers: Object.keys(a.buffers).length, state: ctx.state };
    const errs = [];
    const orig = console.error; console.error = (...m) => { errs.push(m.join(' ')); orig(...m); };
    const cp = g.camera.position;
    // spam: 750 RPM player fire for 2s + 10 enemies firing + impacts/footsteps
    for (let i = 0; i < 25; i++) {
      ev.emit('weapon:fire', { pos: cp.clone(), dir: P(0, 0, -1), weaponId: 'ar', ownerTag: 'player' });
      for (let k = 0; k < 10; k++) ev.emit('weapon:fire', { pos: P(k - 5, 1.5, cp.z - 40), dir: P(0, 0, 1), weaponId: 'ar', ownerTag: 'enemy' });
      ev.emit('bullet:impact', { point: P(0, 1, cp.z - 20), normal: P(0, 0, 1), surface: ['concrete', 'metal', 'wood', 'glass', 'dirt', 'flesh'][i % 6], ownerTag: 'player' });
      ev.emit('enemy:footstep', { pos: P(2, 0, cp.z - 10), surface: 'asphalt' });
    }
    const peak = a.stats();
    for (const w of ['ar', 'pistol', 'smg', 'shotgun', 'sniper', 'lmg', 'revolver']) {
      if (!a.buffers['gun_' + (w === 'ar' ? 'ar' : w) + '0']) errs.push('missing gunshot ' + w); }
    for (const st of ['lidopen', 'beltin', 'lidclose', 'cylopen', 'eject', 'cylclose', 'shellinsert', 'pump', 'bolt']) ev.emit('weapon:reload', { stage: st, weaponId: st.startsWith('cyl') || st === 'eject' ? 'revolver' : st.includes('lid') || st.includes('belt') ? 'lmg' : 'shotgun', ownerTag: 'player' });
    ev.emit('weapon:pump', { weaponId: 'shotgun' }); ev.emit('weapon:bolt', { weaponId: 'sniper' });
    for (const k of ['fol_pump', 'fol_boltHeavy', 'fol_belt', 'fol_cylEject', 'fol_shellIn']) if (!a.buffers[k]) errs.push('missing ' + k);
    for (const st of ['start', 'magout', 'magin', 'bolt', 'end']) ev.emit('weapon:reload', { stage: st, weaponId: 'ar', ownerTag: 'player' });
    ev.emit('weapon:dryfire', { weaponId: 'ar' }); ev.emit('weapon:shell', { pos: cp.clone(), surface: 'concrete' });
    ev.emit('bullet:whiz', { point: P(cp.x + 1, cp.y, cp.z), dir: P(0, 0, 1) });
    ev.emit('hit:confirm', { killed: false, headshot: false }); ev.emit('hit:confirm', { killed: true, headshot: true });
    ev.emit('player:footstep', { surface: 'metal', speed: 5 }); ev.emit('player:land', { impact: 6 }); ev.emit('player:slide', {}); ev.emit('player:mantle', {});
    ev.emit('player:damaged', { amount: 30, health: 20 }); ev.emit('fx:explosion', { pos: P(0, 0, cp.z - 8), radius: 6 });
    window.__step(30, 1 / 60, false);
    out.peak = peak; out.after = a.stats(); out.errs = errs;
    out.voicesOK = a.voices.length;
    a.setVolume(0.5); out.vol = a.masterVolume;
    return out;
  });
  log(JSON.stringify(r));
  assert(!r.noctx, 'AudioContext missing');
  assert(r.buffers > 80, 'expected many synthesized buffers');
  assert(r.peak.voices <= 48, 'voice cap exceeded: ' + r.peak.voices);
  assert(r.peak.dropped > 0, 'cap should drop excess voices under spam');
  assert(r.errs.length === 0, 'console errors: ' + r.errs.join('|'));
  assert(r.vol === 0.5, 'master volume');
  await page.close();
}
