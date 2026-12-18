import { Game } from './core/Game.js';

const params = new URLSearchParams(location.search);
const overlay = document.getElementById('overlay');
const playBtn = document.getElementById('play');
const loading = document.getElementById('loading');
playBtn.disabled = true;
if (params.has('headless')) document.body.classList.add('headless');

const game = await Game.create(document.getElementById('app'), params);
window.__game = game;
loading.textContent = '';
playBtn.disabled = false;

if (game.headless) {
  // Harness API: loop is stopped; tests drive simulation explicitly.
  window.__step = (n = 1, dt = 1 / 60, render = false) => { for (let i = 0; i < n; i++) game.tick(dt, render && i === n - 1); };
  window.__render = () => game.render(0);
  window.__ready = true;
} else {
  game.paused = true;
  game.start();
  playBtn.addEventListener('click', () => { game.audio.unlock?.(); game.input.lock(); });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === game.renderer.domElement;
    overlay.classList.toggle('hidden', locked);
    game.paused = !locked;
    playBtn.textContent = game.frame > 0 && !locked ? 'RESUME' : 'CLICK TO DEPLOY';
    game.events.emit(locked ? 'game:resume' : 'game:pause', {});
  });
}
