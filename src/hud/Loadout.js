import * as THREE from 'three';
import { WEAPONS, PRIMARIES, SECONDARIES } from '../weapons/defs.js';
import { createWeaponModel } from '../weapons/models.js';

// CoD-style loadout picker, injected into the start/pause overlay (#overlay .panel).
// Thumbnails: each viewmodel is rendered through the game's own renderer into an offscreen render target
// (read back to a data URL — no dependence on the drawing buffer surviving compositing, i.e. it works with
// preserveDrawingBuffer:false) with a dedicated bright product-shot setup: the in-game grade (PostFX, ACES at
// gameplay exposure, dark weapon albedo on a near-black card) made the guns dark-on-dark and unreadable.
// Rendered once at game:ready as a placeholder (procedural models) and again on game:assetsReady, when the
// real GLB models have swapped in. Opening in game: press B (releases the pointer lock, which pauses the game
// and shows the overlay). A new loadout applies immediately before the first wave / during intermissions,
// otherwise on the next respawn.

const STATS = [['damage', 'DMG'], ['fireRate', 'RPM'], ['range', 'RNG'], ['mobility', 'MOB'], ['control', 'CTRL']];
const THUMB_W = 640, THUMB_H = 280;

/** Warm radial-gradient backdrop so dark guns silhouette against a lit centre instead of a flat near-black. */
function thumbBackdrop() {
  const c = document.createElement('canvas'); c.width = THUMB_W; c.height = THUMB_H;
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(THUMB_W / 2, THUMB_H * 0.42, 40, THUMB_W / 2, THUMB_H * 0.5, THUMB_W * 0.62);
  grad.addColorStop(0, '#75644b');
  grad.addColorStop(0.45, '#49525c');
  grad.addColorStop(1, '#22282f');
  x.fillStyle = grad; x.fillRect(0, 0, THUMB_W, THUMB_H);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Loadout {
  constructor(game) {
    this.game = game;
    this.thumbs = {};
    this.el = null;
    game.events.on('game:ready', () => {
      this.mount();
      if (!game.headless) setTimeout(() => this.renderThumbs(), 0);
    });
    game.events.on('game:assetsReady', () => {
      // Real GLB models have swapped in — the game:ready thumbs are procedural placeholders, re-render.
      // (Headless awaits preloads before game:ready, so this fires before mount there and is skipped;
      // tests call renderThumbs() / re-emit explicitly.)
      if (this.el) this.renderThumbs();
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

  /**
   * Render every weapon to a 640x280 image via an offscreen render target + pixel readback.
   * Bright product-shot lighting (exposure/lights/env well above gameplay) so dark guns pop;
   * renderer state (target, exposure) is restored afterwards. Model geometry/materials are
   * shared with the live viewmodels (real GLBs especially) and must NOT be disposed here.
   */
  renderThumbs(ids = [...PRIMARIES, ...SECONDARIES]) {
    const g = this.game, r = g.renderer;
    const scene = new THREE.Scene();
    const backdrop = thumbBackdrop();
    scene.background = backdrop;
    scene.environment = g.scene.environment ?? g.weapons?._fallbackEnv ?? null;
    if ('environmentIntensity' in scene) scene.environmentIntensity = 1.5;
    scene.add(new THREE.HemisphereLight(0xe8eef7, 0x4a3b28, 1.9));
    const key = new THREE.DirectionalLight(0xfff1dc, 6.0); key.position.set(-1.2, 2, 2.5); scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 3.5); rim.position.set(1.5, 1, -2); scene.add(rim);
    const cam = new THREE.PerspectiveCamera(18, THUMB_W / THUMB_H, 0.05, 50);
    // No MSAA samples: multisampled-RT readback returns the first frame repeatedly on some
    // ANGLE/SwiftShader stacks (verified: all 7 thumbs identical); downscaling to card size hides aliasing.
    const rt = new THREE.WebGLRenderTarget(THUMB_W, THUMB_H);
    rt.texture.colorSpace = THREE.SRGBColorSpace; // readback must be display-encoded, not linear
    const out = document.createElement('canvas'); out.width = THUMB_W; out.height = THUMB_H;
    const ctx = out.getContext('2d');
    const img = ctx.createImageData(THUMB_W, THUMB_H);
    const px = new Uint8Array(THUMB_W * THUMB_H * 4);
    const box = new THREE.Box3(), c = new THREE.Vector3(), sz = new THREE.Vector3();
    const prevTarget = r.getRenderTarget();
    const prevExposure = r.toneMappingExposure;
    try {
      r.toneMappingExposure = 2.8;
      r.setRenderTarget(rt);
      for (const id of ids) {
        const m = createWeaponModel(g, id, { lod: 'view' });
        m.traverse((o) => { if (o.name === 'muzzleflash' || o.name === 'reticle') o.visible = false; });
        m.rotation.set(0.08, Math.PI / 2, 0);
        scene.add(m); m.updateMatrixWorld(true);
        box.setFromObject(m); box.getCenter(c); box.getSize(sz);
        const half = Math.tan((cam.fov * Math.PI) / 360);
        const D = Math.max((sz.x * 1.06) / (2 * half * cam.aspect), (sz.y * 1.18) / (2 * half));
        cam.position.set(c.x - D * 0.1, c.y + D * 0.07, c.z + D); cam.lookAt(c);
        r.render(scene, cam);
        r.readRenderTargetPixels(rt, 0, 0, THUMB_W, THUMB_H, px);
        const row = THUMB_W * 4; // GL readback is bottom-up; flip rows into the canvas
        for (let y = 0; y < THUMB_H; y++) img.data.set(px.subarray((THUMB_H - 1 - y) * row, (THUMB_H - y) * row), y * row);
        ctx.putImageData(img, 0, 0);
        this.thumbs[id] = out.toDataURL('image/png');
        scene.remove(m);
      }
    } finally {
      r.setRenderTarget(prevTarget);
      r.toneMappingExposure = prevExposure;
      rt.dispose();
      backdrop.dispose();
    }
    this.refresh();
    g.events.emit('loadout:thumbs', { ids });
    return this.thumbs;
  }
}
