// Multi-gun showcase capture: the bot swaps loadouts and kills a few enemies with each gun (sniper included).
//   node scripts/film2.mjs --stills 5,12,20 shots/f2      |  node scripts/film2.mjs --video out.mp4
import { launch } from './harness.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const stills = opt('--stills') ? opt('--stills').split(',').map(Number) : null;
const stillPrefix = stills ? args[args.indexOf('--stills') + 2] ?? 'shots/f2' : null;
const videoOut = opt('--video');
const dur = Number(opt('--dur', 40));

const BOT = () => {
  const g = window.__game, I = g.input, V = g.camera.position.constructor;
  const held = new Set(); let pending = [];
  const btn = (b, d) => { const k = 'B' + b; if (d && !held.has(k)) { I.simButton(b, true); held.add(k); } else if (!d && held.has(k)) { I.simButton(b, false); held.delete(k); } };
  const clickTap = (b) => { I.simButton(b, true); pending.push('B' + b); };
  const head = new V(), best = new V();
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // [start s, primary, secondary, enemy distances, fire cadence s (0 = hold), label]
  const PLAN = [
    [0.0, 'ar', 'pistol', [], 0, 'walk'],
    [2.0, 'ar', 'pistol', [24, 30], 0, 'AR'],
    [8.0, 'smg', 'pistol', [10, 14], 0, 'SMG'],
    [15.0, 'shotgun', 'pistol', [6, 9], 0.9, 'Shotgun'],
    [22.0, 'sniper', 'pistol', [58, 66], 1.4, 'Sniper'],
    [31.0, 'pistol', 'revolver', [], 0, 'x'],
    [31.5, 'ar', 'revolver', [10, 14], 0.55, 'Revolver'],
  ].filter((s) => s[5] !== 'x');
  const y0 = g.player.position.y; const RANGE = { ar: 45, smg: 26, shotgun: 15, sniper: 90, revolver: 30 }; const QUOTA = { AR: 1, SMG: 1, Shotgun: 1, Sniper: 2, Revolver: 1 }; let stk = 0, sideOn = false, rT = 0, segT = 0, doneAt = 0, finished = false; let walking = false, t = 0, seg = -1, fireT = 0, segKills = {}, lastKills = 0, hold = 0;
  window.__botInfo = () => ({ done: finished, t: +t.toFixed(1), seg: PLAN[seg]?.[5], gun: g.weapons?.currentId, kills: g.ai?.kills, bySeg: segKills, alive: (g.ai?.enemies ?? []).filter((e) => e.alive).length, en: (g.ai?.enemies ?? []).filter((e) => e.alive).map((e) => [e.position.x.toFixed(0), e.position.z.toFixed(0), e.state ?? e.fsm?.state ?? '?', g.physics.hasLineOfSight(g.camera.position, new V(e.position.x, e.position.y + 1.3, e.position.z))]), pos: [g.player.position.x.toFixed(1), g.player.position.z.toFixed(1)] });
  function findTarget() {
    const eye = g.camera.position; let bd = 1e9, found = false;
    for (const e of g.ai?.enemies ?? []) {
      if (!e.alive) continue;
      if (e.humanoid?.getEye) e.humanoid.getEye(head); else head.copy(e.position).setY(e.position.y + 1.5);
      head.y -= (PLAN[seg][1] === 'sniper' ? 0.15 : 0.3);
      const d = head.distanceTo(eye); if (d > (RANGE[PLAN[seg][1]] ?? 40) || d < 1.5) continue;
      if (!g.physics.hasLineOfSight(eye, head)) continue;
      if (d < bd) { bd = d; best.copy(head); found = true; }
    }
    return found ? best : null;
  }
  function beginSeg(i) {
    seg = i; const [, pri, sec, dists] = PLAN[i];
    if (i > 1) { g.player.teleport(new V(0, y0, 55), 0, 0); }
    for (const e of g.ai.enemies) if (e.alive) e.damage?.(9999, { silent: true }) ?? (e.alive = false);
    g.weapons.setLoadout(pri, sec, { immediate: true }); if (PLAN[i][5] === 'Revolver') g.weapons.switchTo(1);
    const p = g.player, f = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
    dists.forEach((d, k) => {
      const x = p.position.x + (k % 2 ? 1.8 : -1.5) + f.x * d, z = p.position.z + f.z * d;
      g.ai.spawnEnemy(new V(x, p.position.y, z), p.yaw + Math.PI, null);
    });
    lastKills = g.ai.kills; fireT = 0;
  }
  return (dt) => {
    for (const c of pending) { if (c[0] === 'B') I.simButton(+c.slice(1), false); else I.simKey(c, false); }
    pending = []; t += dt;
    const p = g.player;
    if (seg < 0 && t >= 2) { beginSeg(1); segT = t; }
    if (seg < 0) { p.yaw = 0.15 * Math.sin(t * 1.2); return; }
    segKills[PLAN[seg][5]] = g.ai.kills - lastKills;
    if (segKills[PLAN[seg][5]] >= QUOTA[PLAN[seg][5]] && !doneAt) doneAt = t;
    if ((doneAt && t - doneAt > 1.6) || t - segT > 13) {
      doneAt = 0; segT = t;
      if (seg + 1 < PLAN.length) beginSeg(seg + 1); else { finished = true; btn(0, false); btn(2, false); return; }
    }
    if (finished) return;
    const cad = PLAN[seg][4];
    rT += dt; if (rT > 1.2 && (g.weapons?.ammo ?? 9) <= 1 && !String(g.weapons?.state).includes('reload')) { I.simKey('KeyR', true); pending.push('KeyR'); rT = 0; }
    if (walking) { I.simKey('KeyW', false); walking = false; }
    if (sideOn) { I.simKey('KeyD', false); sideOn = false; }
    const tgt = findTarget();
    if (tgt) {
      const eye = g.camera.position, dx = tgt.x - eye.x, dy = tgt.y - eye.y, dz = tgt.z - eye.z;
      const wantYaw = Math.atan2(-dx, -dz), wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
      const ey = wrap(wantYaw - p.yaw), ep = wantPitch - p.pitch, k = Math.min(1, dt * 6);
      p.yaw += ey * k; p.pitch += ep * k;
      btn(2, true);
      const err = Math.hypot(ey, ep); fireT += dt;
      const thr = PLAN[seg][1] === 'sniper' ? 0.006 : 0.05;
      if (cad > 0) { if (err < thr && fireT > cad && hold > 0.35) { clickTap(0); fireT = 0; } hold += dt; }
      else { const cyc = fireT % 0.75; btn(0, err < 0.06 && cyc < 0.42); }
    } else {
      btn(0, false); btn(2, false); hold = 0;
      // enemy ducked behind cover: close guns advance on the nearest one until there is a clear line
      let ne = null, nd = 1e9;
      for (const e of g.ai?.enemies ?? []) if (e.alive) { const d = Math.hypot(e.position.x - p.position.x, e.position.z - p.position.z); if (d < nd) { nd = d; ne = e; } }
      const close = PLAN[seg][1] !== 'sniper';
      if (ne && close && nd > (PLAN[seg][1] === 'shotgun' ? 3.5 : 7)) {
        stk += dt; I.simKey('KeyD', Math.floor(stk / 1.2) % 2 === 1); sideOn = true;
        const wy = Math.atan2(-(ne.position.x - p.position.x), -(ne.position.z - p.position.z));
        p.yaw += wrap(wy - p.yaw) * Math.min(1, dt * 3); I.simKey('KeyW', true); walking = true; return;
      }
      p.yaw += wrap(0 - p.yaw) * Math.min(1, dt * 1.5); p.pitch += (-0.02 - p.pitch) * Math.min(1, dt * 2);
    }
  };
};

const h = await launch({ width: 1280, height: 720 });
let ff = null;
try {
  const page = await h.open('god&nowaves');
  await page.evaluate(`window.__bot = (${BOT.toString()})();`);
  const tickN = async (n, r) => page.evaluate(([n, r]) => { for (let i = 0; i < n; i++) { window.__bot(1 / 60); window.__game.tick(1 / 60, r && i === n - 1); } }, [n, r]);
  if (stills) {
    let cur = 0;
    for (const s of stills) {
      await tickN(Math.round((s - cur) * 60), true); cur = s;
      const f = `${stillPrefix}_${String(s).replace('.', '_')}.jpg`;
      await page.screenshot({ path: f, type: 'jpeg', quality: 90 });
      console.log(f, JSON.stringify(await page.evaluate(() => window.__botInfo())));
    }
  } else {
    const tmp = videoOut.replace(/\.mp4$/, '.tmp.mp4');
    ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-',
      '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    const frames = Math.round(dur * 30), t0 = Date.now(); let extra = 0;
    for (let f = 0; f < frames; f++) {
      await tickN(2, true);
      if (f % 15 === 0 && (await page.evaluate(() => window.__botInfo().done))) { extra = (extra ?? 0) + 1; }
      if (extra > 3) break;
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      if (f % 150 === 0) console.log(`frame ${f}/${frames} ${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(await page.evaluate(() => window.__botInfo())));
    }
    ff.stdin.end();
    const code = await new Promise((r) => ff.on('close', r));
    if (code !== 0) throw new Error('ffmpeg exit ' + code);
    fs.renameSync(tmp, videoOut); console.log('wrote', videoOut, JSON.stringify(await page.evaluate(() => window.__botInfo())));
  }
} catch (e) { console.error('FILM FAILURE:', e.message); process.exitCode = 1; }
if (h.errors.length) { console.log('--- console ---'); for (const e of [...new Set(h.errors)].slice(0, 10)) console.log(e); }
await h.close();
