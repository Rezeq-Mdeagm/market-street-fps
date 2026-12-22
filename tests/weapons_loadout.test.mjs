// Multi-weapon tests: per-weapon fire rate & ammo, shotgun pellets/spread + interruptible shell reload,
// sniper one-shot torso kill (real enemy), scope overlay, loadout persistence & deferred apply,
// loadout thumbnail visibility (luminance thresholds for all 7, refreshed on game:assetsReady).
export default async function ({ open, assert, log }) {
  let page;
  const openRetry = async (q) => { for (let i = 0; i < 4; i++) { try { const p = await open(q); await p.evaluate(() => window.__game.weapons.def); return p; } catch (e) { log('reopen', e.message.slice(0, 60)); await new Promise((r) => setTimeout(r, 4000)); } } };
  page = await openRetry('noai');
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // ---- 1. fire rate + ammo per weapon
  const rates = await ev(() => {
    const g = window.__game, W = g.weapons, out = {};
    const cases = { ar: [0, 'pistol'], smg: [0, 'pistol'], lmg: [0, 'pistol'], shotgun: [0, 'pistol'], sniper: [0, 'pistol'], revolver: [1, 'ar'], pistol: [1, 'ar'] };
    for (const [id, [slot, other]] of Object.entries(cases)) {
      if (slot === 0) W.setLoadout(id, other, { immediate: true }); else W.setLoadout(other, id, { immediate: true });
      W.switchTo(slot); window.__step(90, 1 / 60);
      let shots = 0; const off = g.events.on('weapon:fire', (e) => { if (e.weaponId === id) shots++; });
      const a0 = W.ammo, d = W.def;
      const secs = d.auto ? 1.0 : 2.0;
      for (let i = 0; i < secs * 60; i++) { // auto: hold; semi/pump/bolt: tap every frame pair
        g.input.simButton(0, d.auto ? true : i % 2 === 0); window.__step(1, 1 / 60);
      }
      g.input.simButton(0, false); window.__step(2, 1 / 60); off();
      out[id] = { shots, used: a0 - W.ammo, secs, rpm: d.rpm, auto: d.auto, cycle: d.cycle ?? 0, mag: d.mag, id: W.currentId };
    }
    return out;
  });
  log('rates', JSON.stringify(rates));
  for (const [id, r] of Object.entries(rates)) {
    assert(r.id === id, `${id} equipped`);
    assert(r.used === r.shots, `${id} ammo decrements per shot`);
    const exp = Math.min(r.mag, r.cycle ? Math.ceil(r.secs / r.cycle) : Math.floor((r.rpm / 60) * r.secs) + 1);
    assert(Math.abs(r.shots - exp) <= Math.max(2, exp * 0.12), `${id} fired ${r.shots} in ${r.secs}s, expected ~${exp}`);
  }

  // ---- 2. shotgun pellets & spread; interruptible shell reload
  const sg = await ev(() => {
    const g = window.__game, W = g.weapons, B = g.ballistics;
    W.setLoadout('shotgun', 'pistol', { immediate: true }); window.__step(60, 1 / 60);
    const f0 = B.shotsFired, cam = g.camera; cam.updateMatrixWorld();
    const fw = cam.getWorldDirection(new cam.position.constructor());
    g.input.simButton(0, true); window.__step(1, 1 / 60); g.input.simButton(0, false);
    const pellets = B.shotsFired - f0;
    const angs = B.active.slice(-pellets).map((p) => (Math.acos(Math.min(1, p.dir.dot(fw))) * 180) / Math.PI);
    window.__step(60, 1 / 60);
    // shell reload: from 3 shells, interrupt by firing after ~2 inserts
    W.inventory.shotgun.ammo = 3; W.inventory.shotgun.reserve = 20;
    const stages = []; const off = g.events.on('weapon:reload', (e) => stages.push(e.stage));
    let fired = 0; const off2 = g.events.on('weapon:fire', () => fired++);
    W.startReload(); window.__step(Math.round((0.38 + 0.52 * 2 + 0.1) * 60), 1 / 60);
    const midAmmo = W.ammo;
    g.input.simButton(0, true); window.__step(30, 1 / 60); g.input.simButton(0, false); window.__step(5, 1 / 60);
    off(); off2();
    return { pellets, maxAng: Math.max(...angs), minAng: Math.min(...angs), midAmmo, stages, fired, state: W.state };
  });
  log('shotgun', JSON.stringify(sg));
  assert(sg.pellets === 9, `9 pellets per shot (${sg.pellets})`);
  assert(sg.maxAng <= 4.3 && sg.maxAng > 1.2, `pellet cone ${sg.maxAng.toFixed(2)}°`);
  assert(sg.midAmmo === 5, `two shells loaded one at a time (${sg.midAmmo})`);
  assert(sg.stages.filter((s) => s === 'magin').length === 2 && sg.stages.includes('end'), 'per-shell magin stages, then end');
  assert(sg.fired >= 1 && sg.state === 'idle', 'firing interrupts the shell reload');

  // ---- 3. sniper: one-shot torso kill on a real enemy, bolt cycle event, scope overlay
  const sn = await ev(() => {
    const g = window.__game, W = g.weapons, p = g.player, T = W._THREE;
    W.setLoadout('sniper', 'pistol', { immediate: true }); window.__step(80, 1 / 60);
    const e = g.ai.spawnEnemy(p.position.clone().add(new T.Vector3(-Math.sin(p.yaw) * 25, 0, -Math.cos(p.yaw) * 25)), p.yaw + Math.PI, null, { alert: false });
    window.__step(3, 1 / 60);
    e.update?.(0);
    // aim at the chest
    const chest = e.position.clone(); chest.y += 1.3;
    const eye = p.eye.clone(), d = chest.sub(eye);
    p.yaw = Math.atan2(-d.x, -d.z); p.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    let bolts = 0; const off = g.events.on('weapon:bolt', () => bolts++);
    let conf = null; const off2 = g.events.on('hit:confirm', (h) => { conf ??= h; });
    g.input.simButton(2, true); window.__step(40, 1 / 60);
    const scoped = W.scoped, scopeOn = document.querySelector('.h-scope').classList.contains('on'), vmHidden = !W.root.visible;
    const aim = () => { const c = e.position.clone(); c.y += 1.3; const dd = c.sub(p.eye.clone()); p.yaw = Math.atan2(-dd.x, -dd.z); p.pitch = Math.atan2(dd.y, Math.hypot(dd.x, dd.z)); };
    aim(); window.__step(1, 1 / 60); aim();
    W.scopeSway.set(0, 0); W._scope = () => {}; // freeze sway for a deterministic shot
    g.input.simButton(0, true); window.__step(1, 1 / 60); g.input.simButton(0, false);
    window.__step(80, 1 / 60);
    delete W._scope;
    g.input.simButton(2, false); window.__step(30, 1 / 60);
    const scopeOff = !document.querySelector('.h-scope').classList.contains('on');
    off(); off2();
    return { scoped, scopeOn, vmHidden, scopeOff, bolts, conf: conf && { part: conf.part, killed: conf.killed, damage: conf.damage }, alive: e.alive, health: e.health };
  });
  log('sniper', JSON.stringify(sn));
  assert(sn.scoped && sn.scopeOn && sn.vmHidden, 'scope overlay on & viewmodel hidden when ADS');
  assert(sn.scopeOff, 'scope overlay off after ADS released');
  assert(sn.bolts === 1, 'bolt cycle event after the shot');
  assert(sn.conf && ['torso', 'pelvis', 'neck', 'head'].includes(sn.conf.part), `hit upper body (${JSON.stringify(sn.conf)})`);
  assert(sn.conf.killed && !sn.alive, 'one-shot kill');

  // ---- 4. loadout: deferred during a wave, applied on respawn, persisted across reloads
  const lo = await ev(() => {
    const g = window.__game, W = g.weapons, L = g.hud.loadout;
    W.setLoadout('ar', 'pistol', { immediate: true });
    window.__step(10, 1 / 60);
    g.ai.phase = 'active';
    L.choose('lmg'); L.choose('revolver');
    const pending = W.pendingLoadout?.slice(), active = W.loadout.slice();
    g.player.respawn?.(); window.__step(60, 1 / 60);
    return { pending, active, after: W.loadout.slice(), cur: W.currentId };
  });
  log('loadout', JSON.stringify(lo));
  assert(lo.pending?.join() === 'lmg,revolver' && lo.active.join() === 'ar,pistol', 'choice deferred mid-wave');
  assert(lo.after.join() === 'lmg,revolver' && lo.cur === 'lmg', 'applied on respawn');
  await page.close();
  page = await openRetry('noai');
  const persisted = await page.evaluate(() => window.__game.weapons.loadout.join());
  log('persisted', persisted);
  assert(persisted === 'lmg,revolver', 'loadout persisted in localStorage');
  await page.evaluate(() => window.__game.weapons.setLoadout('ar', 'pistol', { immediate: true }));

  // ---- 5. loadout thumbnails: guns must pop, not render dark-on-dark (mean lum ~30-37 regression);
  // every weapon's 640x280 thumb needs mean luminance >= 55 and >15% of pixels brighter than 90.
  // Also: thumbs re-render on game:assetsReady (real GLBs swap in after the procedural placeholder).
  const thumbs = await page.evaluate(async () => {
    const g = window.__game, L = g.hud.loadout;
    const ids = ['ar', 'smg', 'shotgun', 'sniper', 'lmg', 'pistol', 'revolver'];
    const measure = async (src) => {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let sum = 0, bright = 0; const n = c.width * c.height;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        sum += lum; if (lum > 90) bright++;
      }
      return { w: c.width, h: c.height, mean: +(sum / n).toFixed(1), brightFrac: +(bright / n).toFixed(3) };
    };
    L.renderThumbs();
    const out = {};
    for (const id of ids) out[id] = L.thumbs[id]?.startsWith('data:image/png') ? await measure(L.thumbs[id]) : null;
    L.thumbs = {}; g.events.emit('game:assetsReady', {}); // must re-render, not stay wiped/placeholder
    out._refreshed = ids.every((id) => !!L.thumbs[id]);
    out._cardImgs = [...document.querySelectorAll('.lo-card img')]
      .filter((i) => i.getAttribute('src')?.startsWith('data:image/png')).length;
    return out;
  });
  log('thumbs', JSON.stringify(thumbs));
  for (const id of ['ar', 'smg', 'shotgun', 'sniper', 'lmg', 'pistol', 'revolver']) {
    const t = thumbs[id];
    assert(t && t.w === 640 && t.h === 280, `${id} thumb is a 640x280 PNG (${JSON.stringify(t)})`);
    assert(t.mean >= 55, `${id} thumb mean luminance ${t.mean} >= 55`);
    assert(t.brightFrac > 0.15, `${id} thumb bright-pixel fraction ${t.brightFrac} > 0.15`);
  }
  assert(thumbs._refreshed, 'thumbs re-rendered on game:assetsReady');
  assert(thumbs._cardImgs === 7, `all 7 loadout cards show a thumbnail (${thumbs._cardImgs})`);
  await page.close();
}
