import * as THREE from 'three';
import './hud.css';

// DOM/CSS HUD: crosshair (bloom-driven), hitmarkers, ammo, health/armor, damage direction arcs, low-health
// vignette + desaturation, killfeed, score/wave, compass, prompts, score popups, death screen.
// Writes to the DOM only when values change (crosshair/compass transforms are cheap compositor-only updates).

const DMG_SLOTS = 6;
const FEED_MAX = 5;

export class HUD {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('hud') ?? Object.assign(document.body.appendChild(document.createElement('div')), { id: 'hud' });
    this.root.innerHTML = `
      <div class="h-layer h-desat"></div>
      <div class="h-layer h-vignette"></div>
      <div class="h-layer h-hitflash"></div>
      <div class="h-dmgs"></div>
      <div class="h-compass"><div class="strip"></div><div class="caret"></div></div>
      <div class="h-heading">000</div>
      <div class="h-score"><div class="wave">WAVE —</div><div class="num">0</div><div class="sub">KILLS <b class="kills">0</b> &nbsp; HOSTILES <b class="left">—</b></div></div>
      <div class="h-banner"><div class="k">INCOMING</div><hr><div class="v">WAVE 1</div><hr><div class="s">HOLD THE STREET</div></div>
      <div class="h-feed"></div>
      <div class="h-cross"><i class="u"></i><i class="d"></i><i class="l"></i><i class="r"></i><b></b></div>
      <div class="h-hit"><i></i><i></i><i></i><i></i><span class="hs"></span></div>
      <div class="h-pops"></div>
      <div class="h-prompt"></div>
      <div class="h-health"><div class="lbl"><span>HEALTH</span><b class="hp">100</b></div><div class="plates"></div><div class="track"><div class="lag"></div><div class="fill"></div><div class="ticks"></div></div></div>
      <div class="h-ammo"><div><span class="wname">—</span><span class="wmode">AUTO</span></div><div class="row"><span class="mag">30</span><span class="res">210</span></div><div class="pips"></div><div class="bar"></div></div>
      <div class="h-layer h-dead"><div class="t">K.I.A.</div><div class="s">REDEPLOYING…</div></div>`;
    const q = (s) => this.root.querySelector(s);
    this.el = {
      desat: q('.h-desat'), vig: q('.h-vignette'), hitflash: q('.h-hitflash'), dmgs: q('.h-dmgs'), strip: q('.h-compass .strip'), heading: q('.h-heading'),
      wave: q('.h-score .wave'), score: q('.h-score .num'), kills: q('.h-score .kills'), left: q('.h-score .left'),
      banner: q('.h-banner'), bannerV: q('.h-banner .v'), bannerS: q('.h-banner .s'),
      feed: q('.h-feed'), cross: q('.h-cross'), crossI: [...this.root.querySelectorAll('.h-cross i')], hit: q('.h-hit'), pops: q('.h-pops'),
      prompt: q('.h-prompt'), health: q('.h-health'), hp: q('.h-health .hp'), plates: q('.h-health .plates'), fill: q('.h-health .fill'), lag: q('.h-health .lag'),
      ammo: q('.h-ammo'), wname: q('.h-ammo .wname'), wmode: q('.h-ammo .wmode'), mag: q('.h-ammo .mag'), res: q('.h-ammo .res'), pips: q('.h-ammo .pips'),
    };
    this._buildCompass();
    // damage indicator pool
    this.dmg = [];
    for (let i = 0; i < DMG_SLOTS; i++) {
      const d = document.createElement('div'); d.className = 'h-dmg'; this.el.dmgs.appendChild(d);
      this.dmg.push({ el: d, t: 99, dir: new THREE.Vector3(), strength: 1 });
    }
    this._dmgNext = 0;
    this.c = {};          // last written values cache
    this.hitT = 99; this.hitFlashT = 99; this.bannerT = 99;
    this.score = 0; this.kills = 0; this.wave = 0; this.waveLeft = null;
    this.lagHealth = 100;
    this.lastDamageT = -99;

    const ev = game.events;
    ev.on('hit:confirm', (e) => this.onHit(e));
    ev.on('player:damaged', (e) => this.onDamaged(e));
    ev.on('enemy:died', (e) => this.onKill(e));
    ev.on('game:score', (e) => { this._gotScore = true; this.score = e.score ?? this.score; this.kills = e.kills ?? this.kills; });
    ev.on('game:wave', (e) => this.onWave(e));
    ev.on('player:died', () => this.root.classList.add('dead'));
    ev.on('player:respawn', () => { this.root.classList.remove('dead'); for (const d of this.dmg) d.t = 99; });
  }

  _buildCompass() {
    const PX = 3.2; // px per degree
    this.compassPx = PX;
    const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    let html = '';
    for (let d = -180; d <= 540; d += 5) {
      const x = (d + 180) * PX, dd = ((d % 360) + 360) % 360;
      html += `<i class="t${dd % 15 === 0 ? ' big' : ''}" style="left:${x}px"></i>`;
      if (names[dd] !== undefined) html += `<span class="c card${dd === 0 ? ' n' : ''}" style="left:${x}px">${names[dd]}</span>`;
      else if (dd % 15 === 0) html += `<span class="c" style="left:${x}px">${dd}</span>`;
    }
    this.el.strip.innerHTML = html;
  }

  // ------------------------------------------------------------------ events
  onHit(e) {
    const h = this.el.hit;
    h.className = 'h-hit' + (e.killed ? ' kill' : '') + (e.headshot ? ' head' : '');
    this.hitT = 0; this.hitKill = !!e.killed;
    if (e.killed) this.popup(e.headshot ? 150 : 100, e.headshot ? 'HEADSHOT' : 'ELIMINATED');
  }
  popup(points, label) {
    const p = document.createElement('div'); p.className = 'p';
    p.innerHTML = `+${points}<small>${label}</small>`;
    this.el.pops.prepend(p);
    p.animate([{ opacity: 0, transform: 'translateY(6px) scale(1.25)' }, { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.12 }, { opacity: 1, offset: 0.75 }, { opacity: 0, transform: 'translateY(-8px)' }],
      { duration: 1500, easing: 'ease-out' }).onfinish = () => p.remove();
    while (this.el.pops.children.length > 3) this.el.pops.lastChild.remove();
  }
  onDamaged(e) {
    this.lastDamageT = this.game.time;
    this.hitFlashT = 0;
    const fd = e?.fromDir;
    if (!fd) return;
    const d = this.dmg[this._dmgNext]; this._dmgNext = (this._dmgNext + 1) % DMG_SLOTS;
    d.dir.set(fd.x, 0, fd.z);
    if (d.dir.lengthSq() < 1e-6) d.dir.set(0, 0, -1);
    d.dir.normalize();
    d.t = 0; d.strength = Math.min(1, 0.55 + (e.amount ?? 20) / 40);
  }
  onKill(e) {
    const byPlayer = e?.by === this.game.player || e?.by === 'player' || e?.by?.isPlayer;
    if (byPlayer && !this._gotScore) { this.kills++; this.score += e?.headshot ? 150 : 100; } // until the game reports score
    if (this.waveLeft != null) this.waveLeft = Math.max(0, this.waveLeft - 1);
    const row = document.createElement('div'); row.className = 'e';
    const name = (e?.entity?.name ?? e?.entity?.callsign ?? 'HOSTILE').toString().toUpperCase();
    const wpn = byPlayer ? (this.game.weapons?.def?.short ?? '') : '';
    row.innerHTML = byPlayer
      ? `<span class="you">YOU</span><span class="wpn">${wpn}</span>${e?.headshot ? '<span class="hs"></span>' : ''}<span class="foe">${name}</span>`
      : `<span class="foe">${name}</span><span class="wpn">KIA</span>`;
    this.el.feed.appendChild(row);
    row.animate([{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none', offset: 0.05 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 5500 }).onfinish = () => row.remove();
    while (this.el.feed.children.length > FEED_MAX) this.el.feed.firstChild.remove();
  }
  onWave(e) {
    this.wave = e?.wave ?? this.wave + 1;
    this.waveLeft = e?.enemies ?? null;
    this.el.bannerV.textContent = `WAVE ${this.wave}`;
    this.el.bannerS.textContent = e?.enemies ? `${e.enemies} HOSTILES INBOUND` : 'HOLD THE STREET';
    this.bannerT = 0;
  }

  // ------------------------------------------------------------------ helpers
  _set(key, el, prop, val) { if (this.c[key] !== val) { this.c[key] = val; if (prop === 'text') el.textContent = val; else if (prop === 'class') el.className = val; else if (prop === 'html') el.innerHTML = val; else el.style[prop] = val; } }

  update(dt) {
    const g = this.game, w = g.weapons, p = g.player, el = this.el;
    const t = g.time;
    // ---- crosshair
    const H = g.renderer.domElement.clientHeight || innerHeight;
    const fov = (g.camera.fov * Math.PI) / 180;
    const spread = ((w?.spreadDeg ?? 2) * Math.PI) / 180;
    const gap = Math.max(4, (Math.tan(spread) / Math.tan(fov / 2)) * (H / 2));
    const ads = w?.ads ?? 0, sprint = w?.sprint ?? 0;
    const busy = w && (w.state === 'lower' || w.state === 'raise');
    const vis = Math.max(0, 1 - ads * 3) * (1 - sprint) * (busy ? 0.35 : 1);
    const gk = Math.round(gap * 2) / 2;
    if (this.c.gap !== gk) {
      this.c.gap = gk;
      const [u, d, l, r] = el.crossI;
      u.style.transform = `translateY(${-gk}px)`; d.style.transform = `translateY(${gk}px)`;
      l.style.transform = `translateX(${-gk}px)`; r.style.transform = `translateX(${gk}px)`;
    }
    this._set('cvis', el.cross, 'opacity', vis.toFixed(2));
    // ---- hitmarker
    this.hitT += dt;
    if (this.hitT < 0.4) {
      const k = this.hitT / (this.hitKill ? 0.4 : 0.26);
      const op = Math.max(0, 1 - k * k);
      const sc = 1.35 - Math.min(1, this.hitT / 0.06) * 0.35 + (this.hitKill ? 0.15 : 0);
      el.hit.style.opacity = op.toFixed(3); el.hit.style.transform = `scale(${sc.toFixed(3)})`;
    } else this._set('hitop', el.hit, 'opacity', '0');
    // ---- health
    const hp = Math.max(0, p?.health ?? 100), mhp = p?.maxHealth ?? 100, frac = hp / mhp;
    if (hp < this.lagHealth) { if (t - this.lastDamageT > 0.45) this.lagHealth = Math.max(hp, this.lagHealth - dt * 60); } else this.lagHealth = hp;
    this._set('hp', el.hp, 'text', String(Math.ceil(hp)));
    this._set('hpf', el.fill, 'transform', `scaleX(${frac.toFixed(3)})`);
    this._set('hpl', el.lag, 'transform', `scaleX(${(this.lagHealth / mhp).toFixed(3)})`);
    this._set('hpc', el.health, 'class', 'h-health' + (frac < 0.35 ? ' low' : ''));
    const armor = p?.armor, maxArmor = p?.maxArmor ?? 150;
    const plates = armor == null ? 0 : 3, full = armor == null ? 0 : Math.ceil((armor / maxArmor) * 3 - 1e-6);
    const ph = plates ? Array.from({ length: plates }, (_, i) => `<i class="${i < full ? '' : 'e'}"></i>`).join('') : '';
    this._set('plates', el.plates, 'html', ph);
    // ---- low health vignette & desaturation (+ pulse)
    const low = Math.max(0, Math.min(1, (0.6 - frac) / 0.6));
    const pulse = low > 0.5 ? 0.85 + 0.15 * Math.sin(t * 7) : 1;
    this.hitFlashT += dt;
    const flash = Math.max(0, 1 - this.hitFlashT / 0.35);
    this._set('vig', el.vig, 'opacity', Math.min(1, low * pulse + flash * 0.25).toFixed(2));
    this._set('desat', el.desat, 'opacity', '0'); // PostFX owns centre desaturation (avoids full-screen grey wash)
    this._set('hflash', el.hitflash, 'opacity', (flash * 0.8).toFixed(2));
    // ---- damage arcs
    const yaw = p?.yaw ?? 0;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    for (let i = 0; i < DMG_SLOTS; i++) {
      const d = this.dmg[i];
      if (d.t > 2) { if (d.shown) { d.el.style.opacity = '0'; d.shown = false; } continue; }
      d.t += dt;
      const ang = Math.atan2(d.dir.x * rx + d.dir.z * rz, d.dir.x * fx + d.dir.z * fz);
      const op = d.strength * (d.t < 0.08 ? d.t / 0.08 : Math.max(0, 1 - (d.t - 0.6) / 1.4));
      d.el.style.transform = `rotate(${(ang * 180 / Math.PI).toFixed(1)}deg)`;
      d.el.style.opacity = Math.min(1, op).toFixed(2);
      d.shown = true;
    }
    // ---- compass
    const hdg = ((((-yaw * 180) / Math.PI) % 360) + 360) % 360;
    const cx = -((hdg + 180) * this.compassPx) + 260;
    this._set('cmp', el.strip, 'transform', `translateX(${cx.toFixed(1)}px)`);
    this._set('hdg', el.heading, 'text', String(Math.round(hdg) % 360).padStart(3, '0'));
    // ---- score / wave
    this._set('score', el.score, 'text', this.score.toLocaleString('en-US'));
    this._set('kills', el.kills, 'text', String(this.kills));
    this._set('wave', el.wave, 'text', this.wave ? `WAVE ${this.wave}` : 'STANDBY');
    this._set('left', el.left, 'text', this.waveLeft == null ? '—' : String(this.waveLeft));
    this.bannerT += dt;
    const bo = this.bannerT < 0.3 ? this.bannerT / 0.3 : this.bannerT < 2.6 ? 1 : Math.max(0, 1 - (this.bannerT - 2.6) / 0.6);
    this._set('ban', el.banner, 'opacity', bo.toFixed(2));
    // ---- ammo
    if (w) {
      const d = w.def, ammo = w.ammo, res = w.reserve;
      this._set('wn', el.wname, 'text', d.name);
      this._set('wm', el.wmode, 'text', d.mode);
      this._set('mag', el.mag, 'text', String(ammo));
      this._set('res', el.res, 'text', String(res));
      const lowAmmo = ammo <= Math.ceil(d.mag * 0.25);
      this._set('ac', el.ammo, 'class', 'h-ammo' + (lowAmmo ? ' low' : '') + (res === 0 ? ' noreserve' : ''));
      const pk = `${d.id}:${ammo}`;
      if (this.c.pips !== pk) {
        this.c.pips = pk;
        let s = ''; for (let i = 0; i < d.mag; i++) s += i < ammo ? '<i></i>' : '<i class="e"></i>';
        el.pips.innerHTML = s;
      }
      // prompts
      let prompt = '', warn = false;
      if (w.state === 'reload') prompt = '';
      else if (ammo === 0 && res === 0) { prompt = 'NO AMMO'; warn = true; }
      else if (ammo === 0) { prompt = '<kbd>R</kbd>RELOAD'; warn = true; }
      else if (lowAmmo && res > 0) prompt = '<kbd>R</kbd>RELOAD';
      else if (res < d.mag && lowAmmo) { prompt = 'LOW AMMO'; warn = true; }
      else if (res === 0 && lowAmmo) { prompt = 'LOW AMMO'; warn = true; }
      this._set('pr', el.prompt, 'html', prompt);
      this._set('prc', el.prompt, 'class', 'h-prompt' + (warn ? ' warn' : ''));
      this._set('pro', el.prompt, 'opacity', prompt && ads < 0.5 ? '1' : '0');
    }
  }
}
