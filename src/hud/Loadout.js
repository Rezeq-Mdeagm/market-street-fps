import * as THREE from 'three';
import { WEAPONS, PRIMARIES, SECONDARIES } from '../weapons/defs.js';
import { createWeaponModel } from '../weapons/models.js';

// CoD-style loadout picker, injected into the start/pause overlay (#overlay .panel).
// Thumbnails: each procedural viewmodel is rendered once through the game's own renderer (so materials, env map
// and tone mapping match the game) and copied to an <img>. Opening in game: press B (releases the pointer lock,
// which pauses the game and shows the overlay). A new loadout applies immediately before the first wave / during
// intermissions, otherwise on the next respawn.

const STATS = [['damage', 'DMG'], ['fireRate', 'RPM'], ['range', 'RNG'], ['mobility', 'MOB'], ['control', 'CTRL']];

export class Loadout {
  constructor(game) {
    this.game = game;
    this.thumbs = {};
    this.el = null;
    game.events.on('game:ready', () => {
      this.mount();
      if (!game.headless) setTimeout(() => this.renderThumbs(), 0);
    });
  }

  get canApplyNow() {
    const g = this.game, ph = g.ai?.phase;
    return !g.ai || ph === 'pregame' || ph === 'intermission' || g.frame < 5 || g.player?.alive === false;
  }

  mount() {
    const panel = document.querySelector('#overlay .panel');
    if (!panel || this.el) return;
    const play = panel.querySelector('#play');
    const el = document.createElement('div'); el.className = 'lo'; el.id = 'loadout';
    const card = (id) => {
      const d = WEAPONS[id];
      const bars = STATS.map(([k, l]) => `<div class="st"><span>${l}</span><i><b style="width:${d.stats[k]}%"></b></i></div>`).join('');
      return `<button class="lo-card" data-id="${id}" type="button"><div class="lo-thumb"><img alt=""><em>${d.mode}</em></div>
        <div class="lo-name">${d.name}</div><div class="lo-cls">${d.cls}</div><div class="lo-stats">${bars}</div></button>`;
    };
    el.innerHTML = `<div class="lo-head"><span class="lo-title">LOADOUT</span><span class="lo-status"></span></div>
      <div class="lo-row"><div class="lo-lbl">PRIMARY</div><div class="lo-cards" data-slot="0">${PRIMARIES.map(card).join('')}</div></div>
      <div class="lo-row"><div class="lo-lbl">SECONDARY</div><div class="lo-cards" data-slot="1">${SECONDARIES.map(card).join('')}</div></div>`;
    if (play) panel.insertBefore(el, play); else panel.appendChild(el);
    panel.classList.add('has-loadout');
    const ctr = panel.querySelector('.controls');
    if (ctr && !ctr.querySelector('.lo-key')) ctr.insertAdjacentHTML('beforeend', '<span class="lo-key"><b>B</b> loadout</span><span><b>Shift</b> (scoped) hold breath</span>');
    el.addEventListener('click', (e) => {
      const c = e.target.closest('.lo-card'); if (!c) return;
      this.choose(c.dataset.id);
    });
    this.el = el;
    this.refresh();
  }

  /** pick a weapon for its slot (primary or secondary) */
  choose(id) {
    const w = this.game.weapons; if (!w || !WEAPONS[id]) return;
    const cur = (w.pendingLoadout ?? w.loadout).slice();
    cur[PRIMARIES.includes(id) ? 0 : 1] = id;
    w.setLoadout(cur[0], cur[1], { immediate: this.canApplyNow });
    this.refresh();
  }

  refresh() {
    const w = this.game.weapons; if (!this.el || !w) return;
    const sel = w.pendingLoadout ?? w.loadout;
    for (const c of this.el.querySelectorAll('.lo-card')) {
      c.classList.toggle('sel', sel.includes(c.dataset.id));
      const img = c.querySelector('img');
      if (this.thumbs[c.dataset.id] && img.getAttribute('src') !== this.thumbs[c.dataset.id]) img.src = this.thumbs[c.dataset.id];
    }
    const st = this.el.querySelector('.lo-status');
    st.textContent = w.pendingLoadout ? `${WEAPONS[sel[0]].short} + ${WEAPONS[sel[1]].short} · DEPLOYS ON NEXT RESPAWN` : `${WEAPONS[sel[0]].short} + ${WEAPONS[sel[1]].short} · EQUIPPED`;
    st.classList.toggle('pending', !!w.pendingLoadout);
  }

  /** Render every weapon once to an image (uses the main renderer; restores nothing it doesn't touch). */
  renderThumbs(ids = [...PRIMARIES, ...SECONDARIES]) {
    const g = this.game, r = g.renderer, cv = r.domElement;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1f24);
    scene.environment = g.scene.environment ?? g.weapons?._fallbackEnv ?? null;
    scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x3a3128, 1.1));
    const key = new THREE.DirectionalLight(0xfff1dc, 3.2); key.position.set(-1, 2, 2); scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 2.0); rim.position.set(1, 1, -2); scene.add(rim);
    const cam = new THREE.PerspectiveCamera(18, cv.width / cv.height, 0.05, 50);
    const out = document.createElement('canvas'); out.width = 320; out.height = 140;
    const ctx = out.getContext('2d');
    const box = new THREE.Box3(), c = new THREE.Vector3(), sz = new THREE.Vector3();
    const prevTarget = r.getRenderTarget();
    for (const id of ids) {
      const m = createWeaponModel(g, id, { lod: 'view' });
      m.traverse((o) => { if (o.name === 'muzzleflash') o.visible = false; });
      m.rotation.set(0.08, Math.PI / 2, 0);
      scene.add(m); m.updateMatrixWorld(true);
      box.setFromObject(m); box.getCenter(c); box.getSize(sz);
      const H = cv.height, cw = Math.min(cv.width, H * (out.width / out.height)), ch = cw * (out.height / out.width);
      const half = Math.tan((cam.fov * Math.PI) / 360);
      const D = Math.max((sz.x * 1.12) / ((cw / H) * 2 * half), (sz.y * 1.25) / ((ch / H) * 2 * half));
      cam.aspect = cv.width / cv.height; cam.updateProjectionMatrix();
      cam.position.set(c.x - D * 0.12, c.y + D * 0.1, c.z + D); cam.lookAt(c);
      r.setRenderTarget(null);
      r.render(scene, cam);
      ctx.clearRect(0, 0, out.width, out.height);
      ctx.drawImage(cv, (cv.width - cw) / 2, (H - ch) / 2, cw, ch, 0, 0, out.width, out.height);
      this.thumbs[id] = out.toDataURL('image/png');
      scene.remove(m);
      m.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    }
    r.setRenderTarget(prevTarget);
    this.refresh();
    g.events.emit('loadout:thumbs', { ids });
    return this.thumbs;
  }
}
