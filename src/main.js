import { Game } from './core/Game.js';

const params = new URLSearchParams(location.search);
const overlay = document.getElementById('overlay');
const playBtn = document.getElementById('play');
const loading = document.getElementById('loading');
playBtn.disabled = true;
if (params.has('headless')) document.body.classList.add('headless');

const post = (type, msg) => { try { parent.postMessage({ source: 'market-street-fps', type, msg }, '*'); } catch { /* standalone */ } };
const status = (msg) => { if (loading) loading.textContent = msg; post('status', msg); };
const fail = (err) => {
  const msg = `⚠ Could not start the game: ${err?.message ?? err}. ` +
    'Try reloading; if it persists, your browser may not support WebGL2 or ran out of memory.';
  status(msg);
  if (loading) loading.style.cssText = 'opacity:1;color:#ff9a8a;max-width:520px;margin:14px auto;line-height:1.5';
  playBtn.textContent = 'RELOAD';
  playBtn.disabled = false;
  playBtn.onclick = () => location.reload();
  post('error', msg);
  console.error('[boot]', err);
};
addEventListener('error', (e) => { if (!window.__game) fail(e.error ?? e.message); });
addEventListener('unhandledrejection', (e) => { if (!window.__game) fail(e.reason); });

status('Loading…');
let game;
try {
  // WebGL2 is required by Three.js r187; say so instead of a silent black screen.
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) throw new Error('WebGL2 is not available in this browser');
  game = await Game.create(document.getElementById('app'), params, status);
} catch (err) {
  fail(err);
  throw err;
}
window.__game = game;
status('');
playBtn.disabled = false;
post('ready', 'menu');

if (game.headless) {
  // Harness API: loop is stopped; tests drive simulation explicitly.
  window.__step = (n = 1, dt = 1 / 60, render = false) => { for (let i = 0; i < n; i++) game.tick(dt, render && i === n - 1); };
  window.__render = () => game.render(0);
  window.__ready = true;
} else {
  game.paused = true;
  game.start();
  const touch = matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;
  playBtn.addEventListener('click', () => {
    game.audio.unlock?.();
    if (touch || !game.renderer.domElement.requestPointerLock) {
      // No pointer lock on phones: enter the scene view directly (visuals; no touch controls yet).
      overlay.classList.add('hidden');
      game.paused = false;
      game.events.emit('game:resume', {});
    } else {
      game.input.lock();
    }
  });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === game.renderer.domElement;
    overlay.classList.toggle('hidden', locked);
    game.paused = !locked;
    playBtn.textContent = game.frame > 0 && !locked ? 'RESUME' : 'CLICK TO DEPLOY';
    game.events.emit(locked ? 'game:resume' : 'game:pause', {});
  });
  document.addEventListener('pointerlockerror', () => {
    // Fall back to scene view rather than trapping the player on the menu.
    overlay.classList.add('hidden');
    game.paused = false;
  });
}
