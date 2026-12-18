// Gameplay capture: a scripted bot plays the real game; the clock is stepped at 60 Hz and every 2nd tick is
// rendered (30 fps) and captured as a JPEG page screenshot (includes the DOM HUD), piped into ffmpeg.
//   node scripts/film.mjs --stills 4,8,14,22 shots/film_still      (preview frames)
//   node scripts/film.mjs --video out.mp4 --dur 36                   (full take)
import { launch } from './harness.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const stills = opt('--stills') ? opt('--stills').split(',').map(Number) : null;
const stillPrefix = stills ? args[args.indexOf('--stills') + 2] ?? 'shots/film_still' : null;
const videoOut = opt('--video');
const dur = Number(opt('--dur', 36));
const query = opt('--query', 'god');

const BOT = () => {
  const g = window.__game, I = g.input, V = g.camera.position.constructor;
  const held = new Set(); let pending = [];
  const key = (c, d) => { if (d && !held.has(c)) { I.simKey(c, true); held.add(c); } else if (!d && held.has(c)) { I.simKey(c, false); held.delete(c); } };
  const btn = (b, d) => { const k = 'B' + b; if (d && !held.has(k)) { I.simButton(b, true); held.add(k); } else if (!d && held.has(k)) { I.simButton(b, false); held.delete(k); } };
  const tap = (c) => { I.simKey(c, true); pending.push(c); };
  const clickTap = (b) => { I.simButton(b, true); pending.push('B' + b); };
  const head = new V(), best = new V();
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  let t = 0, fireT = 0, lastTarget = -9, did = {}, chkT = 0, chkZ = 0, strafeUntil = 0;
  const once = (k, at, fn) => { if (!did[k] && t >= at) { did[k] = 1; fn(); } };
  function findTarget() {
    const eye = g.camera.position; let bd = 1e9, found = false;
    for (const e of g.ai?.enemies ?? []) {
      if (!e.alive) continue;
      if (e.humanoid?.getEye) e.humanoid.getEye(head); else head.copy(e.position).setY(e.position.y + 1.5);
      head.y -= 0.3; // upper chest
      const d = head.distanceTo(eye); if (d > 75 || d < 1.5) continue;
      if (!g.physics.hasLineOfSight(eye, head)) continue;
      if (d < bd) { bd = d; best.copy(head); found = true; }
    }
    return found ? best : null;
  }
  window.__botInfo = () => ({ t: +t.toFixed(2), z: +g.player.position.z.toFixed(1), hp: g.player.health, enemies: (g.ai?.enemies ?? []).filter((e) => e.alive).length, kills: g.ai?.kills, ammo: g.weapons?.ammo });
  return (dt) => {
    for (const c of pending) { if (c[0] === 'B') I.simButton(+c.slice(1), false); else I.simKey(c, false); }
    pending = []; t += dt;
    const p = g.player;
    if (t < 1.5) { p.yaw = 0.18 * Math.sin(t * 1.2); return; }
    if (t < 6) { key('KeyW', true); p.yaw = 0.14 * Math.sin((t - 1.5) * 0.9); p.pitch = -0.03; return; }
    if (t < 8.8) {
      key('KeyW', true); key('ShiftLeft', true);
      once('slide', 7.5, () => tap('KeyC'));
      return;
    }
    key('ShiftLeft', false);
    once('stand', 9.0, () => { if (p.state?.crouching) tap('KeyC'); });
    once('pistol', 27.5, () => tap('Digit2'));
    const pistol = t >= 27.5;
    const tgt = findTarget();
    if (tgt) {
      lastTarget = t;
      key('KeyW', false); key('KeyD', false);
      const eye = g.camera.position, dx = tgt.x - eye.x, dy = tgt.y - eye.y, dz = tgt.z - eye.z;
      const wantYaw = Math.atan2(-dx, -dz), wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
      const ey = wrap(wantYaw - p.yaw), ep = wantPitch - p.pitch, k = Math.min(1, dt * 7);
      p.yaw += ey * k; p.pitch += ep * k;
      btn(2, true); // ADS
      const err = Math.hypot(ey, ep);
      fireT += dt;
      if (pistol) { if (err < 0.05 && fireT > 0.22) { clickTap(0); fireT = 0; } }
      else { const cyc = fireT % 0.75; btn(0, err < 0.06 && cyc < 0.42); }
    } else {
      btn(0, false);
      if (t - lastTarget > 0.8) btn(2, false);
      // advance carefully and scan the street
      const advance = t - lastTarget > 1.5;
      key('KeyW', advance);
      // unstick: if pushing forward but not moving, sidestep right for a moment
      chkT += dt; if (chkT > 0.8) { if (advance && Math.abs(p.position.z - chkZ) < 0.4) strafeUntil = t + 0.9; chkT = 0; chkZ = p.position.z; }
      key('KeyD', t < strafeUntil);
      if (!pistol && (g.weapons?.ammo ?? 30) < 12 && t - lastTarget > 0.4 && !g.weapons?.state?.toString().includes('reload')) tap('KeyR');
      p.yaw += wrap(0.2 * Math.sin(t * 0.6) - p.yaw) * Math.min(1, dt * 1.5);
      p.pitch += (-0.02 - p.pitch) * Math.min(1, dt * 2);
      once('reload', 24, () => { if ((g.weapons?.ammo ?? 30) < 30) tap('KeyR'); });
    }
  };
};

const h = await launch({ width: 1280, height: 720 });
let ff = null;
try {
  const page = await h.open(query);
  await page.evaluate(`window.__bot = (${BOT.toString()})();`);
  const tickN = async (n, renderLast) => page.evaluate(([n, r]) => { for (let i = 0; i < n; i++) { window.__bot(1 / 60); window.__game.tick(1 / 60, r && i === n - 1); } }, [n, renderLast]);
  if (stills) {
    let cur = 0;
    for (const s of stills) {
      const n = Math.round((s - cur) * 60); await tickN(n, true); cur = s;
      const f = `${stillPrefix}_${String(s).replace('.', '_')}.jpg`;
      await page.screenshot({ path: f, type: 'jpeg', quality: 92 });
      console.log(f, JSON.stringify(await page.evaluate(() => window.__botInfo())));
    }
  } else {
    const tmp = videoOut.replace(/\.mp4$/, '.tmp.mp4');
    ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-',
      '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    const frames = Math.round(dur * 30), t0 = Date.now();
    for (let f = 0; f < frames; f++) {
      await tickN(2, true);
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      if (f % 150 === 0) console.log(`frame ${f}/${frames} ${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(await page.evaluate(() => window.__botInfo())));
    }
    ff.stdin.end();
    const code = await new Promise((r) => ff.on('close', r));
    if (code !== 0) throw new Error('ffmpeg exit ' + code);
    fs.renameSync(tmp, videoOut);
    console.log('wrote', videoOut);
  }
} catch (e) { console.error('FILM FAILURE:', e.message); process.exitCode = 1; }
if (h.errors.length) { console.log('--- console ---'); for (const e of [...new Set(h.errors)].slice(0, 15)) console.log(e); }
await h.close();
