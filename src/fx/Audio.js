import * as THREE from 'three';
import { Synth, WEAPON_SOUND, weaponProfile, gunshot, IMPACT, FOOT, footstep, shell, impulseResponse, FOLEY } from './AudioSynth.js';
import { makeRng } from '../core/rng.js';

// Fully synthesized WebAudio engine. Every buffer is generated in JS at unlock(); no audio files.
// Graph: sources -> [voice gain/lowpass/HRTF panner pool] -> sfx bus -> master LPF (hurt muffle) -> limiter -> out
//        each voice also feeds a reverb send -> {street slapback IR | room IR} crossfaded by indoor state.
const SPATIAL_VOICES = 14;      // pooled HRTF panners (no per-shot panner allocation)
const MAX_SOURCES = 48;         // global voice cap
const CAT_CAP = { gun: 14, impact: 10, foot: 6, shell: 5, whiz: 3, foley: 6, ui: 4, amb: 6, misc: 6 };
const VARIANTS = 4;

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();

export class AudioEngine {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.ready = false;
    this.volume = Number(game.params?.get?.('vol') ?? 0.8);
    this.rng = makeRng(Number(game.params?.get?.('seed') ?? 1337) + 7);
    this.buffers = {};
    this.active = 0; this.cat = {};
    this.indoor = 0; this._amb = { t: 0, nextDistant: 6, nextBird: 3 };
    this._heart = 0; this._paused = false;
    this.counters = { played: 0, dropped: 0 };
    const on = (ev, fn) => game.events.on(ev, (e) => { if (this.ready) fn(e ?? {}); });
    on('weapon:fire', (e) => this.onFire(e));
    on('weapon:reload', (e) => this.onReload(e));
    on('weapon:pump', () => this.play2D('fol_pump', { cat: 'foley', gain: 0.7, send: 0.1 }));
    on('weapon:bolt', (e) => this.play2D(weaponProfile(e.weaponId) === 'sniper' ? 'fol_boltHeavy' : 'bolt', { cat: 'foley', gain: 0.7, send: 0.1 }));
    on('weapon:dryfire', () => this.play2D('dry', { cat: 'foley', gain: 0.5 }));
    on('weapon:switch', () => this.play2D('switch', { cat: 'foley', gain: 0.5 }));
    on('weapon:ads', (e) => this.play2D('ads', { cat: 'foley', gain: e.on === false ? 0.18 : 0.28, rate: e.on === false ? 1.15 : 1 }));
    on('weapon:shell', (e) => this.playAt(this.pick('shell_' + this.surfKey(e.surface, true)), e.pos, { cat: 'shell', gain: 0.35, ref: 2, send: 0.05 }));
    on('bullet:impact', (e) => this.onImpact(e));
    on('bullet:whiz', (e) => this.onWhiz(e));
    on('hit:confirm', (e) => this.onHit(e));
    on('player:damaged', (e) => { this.play2D(this.pick('hurt'), { cat: 'misc', gain: 0.55 + Math.min(0.4, (e.amount ?? 10) / 60) }); this._muffle = Math.min(1, (this._muffle ?? 0) + 0.25); });
    on('player:died', () => { this.play2D('hurt0', { cat: 'misc', gain: 0.9, rate: 0.8 }); this._muffle = 1; });
    on('player:respawn', () => { this._muffle = 0; });
    on('player:footstep', (e) => this.onFootstep(e, null));
    on('enemy:footstep', (e) => this.onFootstep(e, e.pos));
    on('player:jump', () => this.play2D('cloth', { cat: 'foley', gain: 0.25 }));
    on('player:land', (e) => this.play2D(this.pick('land'), { cat: 'foley', gain: Math.min(1, 0.3 + (e.impact ?? 3) * 0.08) }));
    on('player:mantle', () => { this.play2D('mantle', { cat: 'foley', gain: 0.55 }); });
    on('player:slide', () => this.play2D('slide', { cat: 'foley', gain: 0.5 }));
    on('enemy:died', (e) => { const p = e.entity?.root?.position ?? e.entity?.position; if (p) this.playAt('bodyfall', p, { cat: 'misc', gain: 0.6, delay: 0.25 }); });
    on('fx:explosion', (e) => this.onExplosion(e));
    game.events.on('game:pause', () => this._duck(true));
    game.events.on('game:resume', () => this._duck(false));
  }

  // ------------------------------------------------------------------------------------------ setup
  /** Call on the first user gesture (browser autoplay policy). Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    const t0 = performance.now();
    this._buildGraph();
    // Synthesis is incremental: the core set (rifle shots, hit markers) is built now, the rest in ~10 ms idle slices
    this._gen = this._bake();
    this._pump(() => Object.keys(this.buffers).length >= 6);
    this.ready = true;
    this.bakeMs = performance.now() - t0;
    const slice = () => { if (!this._gen) return; const t = performance.now(); this._pump(() => performance.now() - t > 10); if (this._gen) setTimeout(slice, 16); };
    setTimeout(slice, 16);
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  _buildGraph() {
    const c = this.ctx;
    this.out = c.createGain(); this.out.gain.value = this.volume;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -10; lim.knee.value = 6; lim.ratio.value = 12; lim.attack.value = 0.002; lim.release.value = 0.18;
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
    this.sfx = c.createGain(); this.sfx.gain.value = 1;
    this.ui = c.createGain(); this.ui.gain.value = 0.9;
    this.ambBus = c.createGain(); this.ambBus.gain.value = 0.55;
    this.sfx.connect(this.muffle); this.ambBus.connect(this.muffle); this.muffle.connect(this.out); this.ui.connect(this.out);
    this.out.connect(lim); lim.connect(c.destination);
    // reverbs
    const S = new Synth(c.sampleRate, 99);
    const mkIR = (cfg) => { const [L, R] = impulseResponse(S, cfg); const b = c.createBuffer(2, L.length, c.sampleRate); b.copyToChannel(L, 0); b.copyToChannel(R, 1); return b; };
    this.revIn = c.createGain();
    this.convOut = c.createConvolver(); this.convOut.buffer = mkIR({ sec: 2.4, tau: 0.42, bright: 5000, predelay: 0.012,
      early: [[0.038, .55, -1], [0.061, .45, 1], [0.105, .5, -1], [0.142, .35, 1], [0.21, .3, 0], [0.33, .2, -1], [0.47, .14, 1]] });
    this.convIn = c.createConvolver(); this.convIn.buffer = mkIR({ sec: 0.8, tau: 0.11, bright: 7000, predelay: 0.002,
      early: [[0.004, .6, -1], [0.007, .5, 1], [0.011, .4, 0], [0.016, .35, -1], [0.023, .3, 1]] });
    this.gOut = c.createGain(); this.gOut.gain.value = 0.55; this.gIn = c.createGain(); this.gIn.gain.value = 0;
    this.revIn.connect(this.convOut); this.convOut.connect(this.gOut); this.gOut.connect(this.muffle);
    this.revIn.connect(this.convIn); this.convIn.connect(this.gIn); this.gIn.connect(this.muffle);
    // spatial voice pool
    this.voices = [];
    for (let i = 0; i < SPATIAL_VOICES; i++) {
      const g = c.createGain(), f = c.createBiquadFilter(), p = c.createPanner(), s = c.createGain();
      f.type = 'lowpass'; f.frequency.value = 20000; f.Q.value = 0.5;
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 3; p.rolloffFactor = 1; p.maxDistance = 2000;
      g.connect(f); f.connect(p); p.connect(this.sfx); f.connect(s); s.connect(this.revIn);
      this.voices.push({ g, f, p, s, until: 0, src: null });
    }
    this._vi = 0;
  }

  _pump(stop) {
    while (this._gen) {
      const r = this._gen.next();
      if (r.done) { this._gen = null; this._startAmbience(); this.bakeTotalMs = performance.now() - this._bakeT0;
        console.info(`[fx] audio: ${Object.keys(this.buffers).length} buffers synthesized (${this.bakeTotalMs.toFixed(0)} ms wall)`); break; }
      if (stop()) break;
    }
  }
  /** Finish all pending synthesis synchronously (tests). */
  bakeAll() { this._pump(() => false); }

  /** Synthesize all buffers (mono unless noted); generator yields between items. */
  *_bake() {
    this._bakeT0 = performance.now();
    const c = this.ctx, S = new Synth(c.sampleRate, 1234);
    const put = (name, data) => { const b = c.createBuffer(1, data.length, c.sampleRate); b.copyToChannel(data, 0); this.buffers[name] = b; };
    for (let i = 0; i < VARIANTS; i++) { put(`gun_ar${i}`, gunshot(S, WEAPON_SOUND.ar)); yield; }
    { const o = S.buf(0.06); S.add(o, S.modal(0.06, 2900, [[1, .6, .012], [1.5, .3, .008]]), 1); S.add(o, S.burst(0.01, 0.0008, { hp: 4000 }), .4); put('hit', S.norm(o, .7)); }
    yield;
    for (const w of Object.keys(WEAPON_SOUND)) for (let i = 0; i < VARIANTS; i++) {
      if (w !== 'ar') { put(`gun_${w}${i}`, gunshot(S, WEAPON_SOUND[w])); yield; }
      if (i < 2) { put(`gunS_${w}${i}`, gunshot(S, WEAPON_SOUND[w], { suppressed: true })); yield; }
    }
    for (const k of Object.keys(IMPACT)) for (let i = 0; i < 3; i++) { put(`imp_${k}${i}`, IMPACT[k](S)); yield; }
    for (const k of Object.keys(FOOT)) for (let i = 0; i < VARIANTS; i++) { put(`foot_${k}${i}`, footstep(S, FOOT[k])); yield; }
    for (const k of ['hard', 'soft', 'metal']) for (let i = 0; i < 3; i++) put(`shell_${k}${i}`, shell(S, k === 'soft' ? 'dirt' : k === 'metal' ? 'metal' : 'concrete'));
    yield;
    for (const k of Object.keys(FOLEY)) { put(`fol_${k}`, FOLEY[k](S)); yield; }
    // whiz/crack: supersonic N-wave snap + doppler whoosh
    for (let i = 0; i < 3; i++) {
      const o = S.buf(0.35);
      const n = Math.floor(0.0012 * S.sr); for (let k = 0; k < n; k++) o[k] = 1 - 2 * k / n;
      S.hp(o, 800);
      const wh = S.noise(o.length); S.bp(wh, (k) => 3200 * Math.exp(-k / S.sr / 0.08) + 500, 2.5);
      for (let k = 0; k < wh.length; k++) { const t = k / S.sr; wh[k] *= Math.exp(-Math.pow((t - 0.03) / 0.035, 2)); }
      S.add(o, wh, 0.8 + i * 0.1);
      put(`whiz${i}`, S.norm(o, 0.85));
    }
    yield;
    { const o = S.buf(0.22); S.add(o, S.modal(0.2, 2400, [[1, .5, .018], [1.5, .3, .012]]), 1); S.add(o, S.modal(0.2, 2200, [[1, .5, .03]]), .8, 0.045);
      S.add(o, S.tone(0.18, 220, 90, .02, .05), .6); put('kill', S.norm(o, .8)); }
    { const o = S.buf(0.45); S.add(o, S.modal(0.45, 3600, [[1, .6, .12], [2.76, .35, .07], [5.4, .2, .04]]), 1); S.add(o, S.burst(0.03, 0.003, { bp: 2000, q: 1 }), .7);
      S.add(o, S.tone(0.15, 180, 80, .02, .04), .5); put('headshot', S.norm(o, .8)); }
    yield;
    // weapon foley
    const click = (f, tau = 0.006) => S.modal(0.08, f, [[1, .5, tau], [1.9, .4, tau * .8], [3.1, .3, tau * .6]]);
    { const o = S.buf(0.35); S.add(o, S.bp(S.env(S.noise(Math.floor(0.2 * S.sr)), 0.02, 0.05), 2400, 1.5), .5); S.add(o, click(2100), 1, 0.12); put('magout', S.norm(o, .7)); }
    { const o = S.buf(0.35); S.add(o, S.lp(S.burst(0.1, 0.012), 900), 1); S.add(o, click(2600), .9, 0.01); S.add(o, click(3300, .004), .7, 0.05); put('magin', S.norm(o, .8)); }
    { const o = S.buf(0.45); S.add(o, click(1900, .01), 1); S.add(o, S.bp(S.env(S.noise(Math.floor(0.1 * S.sr)), .01, .03), 3000, 2), .4, 0.01);
      S.add(o, click(2300, .012), 1, 0.17); S.add(o, S.lp(S.burst(0.05, 0.01), 1200), .6, 0.17); put('bolt', S.norm(o, .8)); }
    { const o = S.buf(0.1); S.add(o, click(3400, .004), 1); put('dry', S.norm(o, .6)); }
    { const o = S.buf(0.4); S.add(o, S.lp(S.env(S.noise(Math.floor(0.35 * S.sr)), 0.05, 0.08), 2500), .6); S.add(o, click(2000, .008), 1, 0.22); put('switch', S.norm(o, .6)); }
    { const o = S.lp(S.env(S.noise(Math.floor(0.25 * S.sr)), 0.04, 0.06), 1800); put('ads', S.norm(o, .5)); }
    { const o = S.lp(S.env(S.noise(Math.floor(0.3 * S.sr)), 0.05, 0.07), 1400); put('cloth', S.norm(o, .5)); }
    for (let i = 0; i < 2; i++) { const o = S.buf(0.3); S.add(o, S.lp(S.burst(0.2, 0.03), 500), 1); S.add(o, S.tone(0.2, 90, 45, .02, .06), .8); S.add(o, S.lp(S.env(S.noise(Math.floor(0.2 * S.sr)), .01, .04), 1800), .3, 0.01); put(`land${i}`, S.norm(o, .8)); }
    { const o = S.buf(0.6); S.add(o, S.lp(S.env(S.noise(Math.floor(0.4 * S.sr)), .04, .1), 1500), .7); S.add(o, S.lp(S.burst(0.15, 0.02), 600), 1, 0.12); S.add(o, S.lp(S.burst(0.15, 0.02), 500), .8, 0.32); put('mantle', S.norm(o, .7)); }
    { const n = Math.floor(0.75 * S.sr); const o = S.noise(n); S.bp(o, (k) => 1500 - 700 * k / n, .7); for (let k = 0; k < n; k++) { const t = k / n; o[k] *= Math.min(1, t * 12) * (1 - t) * (0.7 + 0.3 * Math.sin(k / S.sr * 90)); }
      S.add(o, S.grains(0.75, 30, { f: 4000, q: 2, tau: .0015, decay: .4, gain: .3 }), 1); put('slide', S.norm(o, .6)); }
    { const o = S.buf(0.6); S.add(o, S.lp(S.burst(0.3, 0.05), 400), 1); S.add(o, S.lp(S.burst(0.2, 0.03), 600), .7, 0.18); S.add(o, S.tone(0.3, 80, 40, .03, .08), .8); put('bodyfall', S.norm(o, .8)); }
    for (let i = 0; i < 3; i++) { const o = S.buf(0.4); S.add(o, S.tone(0.3, 90, 40, .03, .08), 1); S.add(o, S.lp(S.burst(0.25, 0.04), 350), .8); put(`hurt${i}`, S.norm(o, .8)); }
    { const o = S.buf(0.6); S.add(o, S.tone(0.2, 62, 45, .02, .05), 1); S.add(o, S.tone(0.2, 55, 40, .02, .06), .75, 0.17); S.lp(o, 200); put('heart', S.norm(o, .9)); }
    yield;
    // explosion
    { const sec = 3.2, o = S.buf(sec); const boom = S.tone(1.5, 90, 28, 0.15, 0.45); S.add(o, S.sat(boom, 2), 1);
      const nz = S.burst(sec, 0.55, { attack: 0.002 }); S.lpSweep(nz, 5000, 120, 0.15); S.add(o, S.sat(S.norm(nz, 1), 2.5), 0.9);
      S.add(o, S.grains(2.5, 60, { f: 2500, q: 1.5, tau: .004, decay: .9, gain: .3 }), 1, 0.15); S.fadeOut(o, .3); put('explosion', S.norm(o, .95)); }
    yield;
    // birds (FM chirps)
    for (let i = 0; i < 3; i++) { const o = S.buf(1.2); let t0 = 0; for (let k = 0; k < 3 + i; k++) { const n = Math.floor(0.09 * S.sr); const ch = new Float32Array(n); let ph = 0; const fb = 2800 + S.rng() * 1800;
        for (let j = 0; j < n; j++) { const t = j / n; const f = fb * (1 + 0.5 * Math.sin(t * Math.PI)) + 400 * Math.sin(j / S.sr * TAU2 * 30); ph += TAU2 * f / S.sr; ch[j] = Math.sin(ph) * Math.sin(t * Math.PI); }
        S.add(o, ch, 0.6, t0); t0 += 0.11 + S.rng() * 0.12; }
      put(`bird${i}`, S.norm(o, .4)); }
    yield;
    // ambience loops (stereo, seamless): wind + distant city/market murmur
    const loop = (sec, fn) => { const n = Math.floor(sec * S.sr), x = Math.floor(0.5 * S.sr); const L = fn(n + x), R = fn(n + x);
      const b = c.createBuffer(2, n, S.sr); for (const [ch, a] of [[0, L], [1, R]]) { const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = a[i]; for (let i = 0; i < x; i++) { const w = i / x; d[i] = a[i] * w + a[n + i] * (1 - w); } b.copyToChannel(d, ch); } return b; };
    this.buffers.wind = loop(8, (n) => { const a = S.noise(n); S.lp(a, 900); S.hp(a, 120); let m = 0; for (let i = 0; i < n; i++) { if ((i & 1023) === 0) m = 0.6 + 0.4 * Math.sin(i / S.sr * 0.9 + Math.sin(i / S.sr * 0.31) * 2); a[i] *= m; } return S.norm(a, .5); });
    yield;
    this.buffers.city = loop(10, (n) => { const a = S.noise(n); S.lp(a, 260); S.lp(a, 260); const hum = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / S.sr; hum[i] = 0.08 * Math.sin(TAU2 * 50 * t) + 0.04 * Math.sin(TAU2 * 100 * t + 1); }
      const babble = S.noise(n); S.bp(babble, (k) => 600 + 300 * Math.sin(k / S.sr * 3.1) + 200 * Math.sin(k / S.sr * 7.3), 3); for (let i = 0; i < n; i++) a[i] = a[i] * 3 + hum[i] + babble[i] * 0.35 * (0.5 + 0.5 * Math.sin(i / S.sr * 1.7)); return S.norm(a, .45); });
  }

  _startAmbience() {
    const c = this.ctx;
    const mk = (buf, gain) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; const g = c.createGain(); g.gain.value = gain; s.connect(g); g.connect(this.ambBus); s.start(); return { s, g }; };
    this.windSrc = mk(this.buffers.wind, 0.35);
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.7;
    this.windSrc.g.disconnect(); this.windSrc.g.connect(this.windF); this.windF.connect(this.ambBus);
    this.citySrc = mk(this.buffers.city, 0.3);
  }

  // ------------------------------------------------------------------------------------------ playback core
  pick(prefix, n) {
    const count = n ?? (this.buffers[prefix + '3'] ? 4 : this.buffers[prefix + '2'] ? 3 : this.buffers[prefix + '1'] ? 2 : 1);
    if (count === 1 && this.buffers[prefix]) return prefix;
    return prefix + Math.floor(this.rng() * count);
  }
  _take(cat) {
    if (this.active >= MAX_SOURCES || (this.cat[cat] ?? 0) >= (CAT_CAP[cat] ?? 6)) { this.counters.dropped++; return false; }
    this.active++; this.cat[cat] = (this.cat[cat] ?? 0) + 1; this.counters.played++;
    return true;
  }
  _release(cat) { this.active--; this.cat[cat]--; }
  _src(name, rate, cat) {
    const b = this.buffers[name]; if (!b) return null;
    if (!this._take(cat)) return null;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    s.onended = () => { this._release(cat); s.disconnect(); };
    return s;
  }

  /** Non-spatial (player-attached) sound. */
  play2D(name, { gain = 1, rate = 1, cat = 'misc', send = 0.15, bus = null, delay = 0 } = {}) {
    if (!this.ready) return null;
    const s = this._src(name, rate * (0.97 + this.rng() * 0.06), cat); if (!s) return null;
    const g = this.ctx.createGain(); g.gain.value = gain;
    s.connect(g); g.connect(bus ?? this.sfx);
    if (send > 0) { const sg = this.ctx.createGain(); sg.gain.value = send; g.connect(sg); sg.connect(this.revIn); }
    s.start(this.ctx.currentTime + delay);
    return s;
  }

  /** Spatial sound through the pooled HRTF voices; distance -> lowpass + more reverb; optional occlusion test. */
  playAt(name, pos, { gain = 1, rate = 1, cat = 'misc', ref = 3, send = 0.2, occlude = false, delay = 0 } = {}) {
    if (!this.ready || !pos) return null;
    const lp = this.game.camera.position;
    const d = Math.sqrt((pos.x - lp.x) ** 2 + (pos.y - lp.y) ** 2 + (pos.z - lp.z) ** 2);
    if (d > 260 || gain * ref / Math.max(ref, d) < 0.004) return null;
    const s = this._src(name, rate * (0.96 + this.rng() * 0.08), cat); if (!s) return null;
    // voice: pick a free one, else steal the one ending soonest
    const now = this.ctx.currentTime;
    let v = null;
    for (let k = 0; k < this.voices.length; k++) { const c = this.voices[(this._vi + k) % this.voices.length]; if (c.until <= now) { v = c; break; } }
    if (!v) { v = this.voices[this._vi % this.voices.length]; try { v.src?.stop(); } catch { /* already stopped */ } }
    this._vi = (this._vi + 1) % this.voices.length;
    let cutoff = 20000 / (1 + d / 30);
    if (occlude && d > 2 && this.game.physics?.hasLineOfSight && !this.game.physics.hasLineOfSight(lp, pos)) { cutoff = Math.min(cutoff, 900); gain *= 0.6; }
    v.f.frequency.setValueAtTime(Math.max(300, cutoff), now);
    v.p.refDistance = ref;
    const P = v.p;
    if (P.positionX) { P.positionX.setValueAtTime(pos.x, now); P.positionY.setValueAtTime(pos.y, now); P.positionZ.setValueAtTime(pos.z, now); } else P.setPosition(pos.x, pos.y, pos.z);
    v.g.gain.setValueAtTime(gain, now);
    v.s.gain.setValueAtTime(Math.min(1.2, send + d / 90), now);
    s.connect(v.g);
    v.src = s; v.until = now + delay + s.buffer.duration / s.playbackRate.value;
    s.start(now + delay);
    return s;
  }

  // ------------------------------------------------------------------------------------------ event handlers
  surfKey(surface, shellMode = false) {
    if (shellMode) return surface === 'metal' ? 'metal' : (surface === 'dirt' || surface === 'fabric' || surface === 'flesh' || surface === 'cardboard') ? 'soft' : 'hard';
    return IMPACT[surface] ? surface : 'concrete';
  }
  onFire(e) {
    const prof = weaponProfile(e.weaponId);
    const name = e.suppressed ? this.pick(`gunS_${prof}`, 2) : this.pick(`gun_${prof}`, VARIANTS);
    if (e.ownerTag === 'player') {
      const send = e.suppressed ? 0.15 : prof === 'sniper' ? 1.0 : prof === 'shotgun' || prof === 'revolver' ? 0.75 : 0.55;
      this.play2D(name, { cat: 'gun', gain: e.suppressed ? 0.5 : 0.9, rate: 0.98 + this.rng() * 0.05, send });
    } else if (e.pos) {
      // enemy shots: delayed by speed of sound for distant shooters, more reverb, occlusion-aware
      const d = e.pos.distanceTo(this.game.camera.position);
      this.playAt(name, e.pos, { cat: 'gun', gain: e.suppressed ? 0.4 : 0.85, ref: 6, send: 0.3, occlude: true, delay: Math.min(0.4, d / 343) });
    }
  }
  onReload(e) {
    if (e.ownerTag && e.ownerTag !== 'player') return;
    const prof = weaponProfile(e.weaponId), st = String(e.stage ?? '').toLowerCase();
    let m = null;
    if (st === 'start') m = 'cloth';
    else if (st === 'end' || st === 'cancel') m = null;
    else if (/pump|rack/.test(st)) m = 'fol_pump';
    else if (/shell|insert|load/.test(st)) m = 'fol_shellIn';
    else if (/bolt|charg/.test(st)) m = prof === 'sniper' ? 'fol_boltHeavy' : prof === 'shotgun' ? 'fol_pump' : 'bolt';
    else if (/lid|cover/.test(st)) m = /close|shut/.test(st) ? 'fol_lidClose' : 'fol_lidOpen';
    else if (/belt/.test(st)) m = 'fol_belt';
    else if (/cyl|swing/.test(st)) m = /close|shut|in/.test(st) ? 'fol_cylClose' : 'fol_cylOpen';
    else if (/eject|dump/.test(st)) m = prof === 'revolver' ? 'fol_cylEject' : 'magout';
    else if (/out/.test(st)) m = prof === 'lmg' ? 'fol_boxOut' : prof === 'revolver' ? 'fol_cylOpen' : prof === 'shotgun' ? 'fol_shellIn' : 'magout';
    else if (/in/.test(st)) m = prof === 'lmg' ? 'fol_boxIn' : prof === 'revolver' ? 'fol_cylClose' : prof === 'shotgun' ? 'fol_shellIn' : 'magin';
    if (m) this.play2D(m, { cat: 'foley', gain: m === 'cloth' ? 0.25 : 0.62, send: 0.08 });
    if (prof === 'lmg' && /in/.test(st)) this.play2D('fol_belt', { cat: 'foley', gain: 0.45, send: 0.05, delay: 0.12 });
  }
  onImpact(e) {
    if (!e.point) return;
    const k = this.surfKey(e.surface);
    const isPlayerNear = e.ownerTag === 'enemy';
    this.playAt(this.pick(`imp_${k}`, 3), e.point, { cat: 'impact', gain: isPlayerNear ? 0.7 : 0.55, ref: 4, send: 0.15 });
  }
  onWhiz(e) { if (e.point) this.playAt(this.pick('whiz', 3), e.point, { cat: 'whiz', gain: 0.9, ref: 2, send: 0.05, rate: 0.9 + this.rng() * 0.2 }); }
  onHit(e) {
    if (e.headshot && e.killed) { this.play2D('headshot', { bus: this.ui, cat: 'ui', send: 0, gain: 0.55 }); this.play2D('kill', { bus: this.ui, cat: 'ui', send: 0, gain: 0.5 }); }
    else if (e.killed) this.play2D('kill', { bus: this.ui, cat: 'ui', send: 0, gain: 0.55 });
    else if (e.headshot) this.play2D('headshot', { bus: this.ui, cat: 'ui', send: 0, gain: 0.4, rate: 1.1 });
    else this.play2D('hit', { bus: this.ui, cat: 'ui', send: 0, gain: 0.45 });
  }
  onFootstep(e, pos) {
    const k = FOOT[e.surface] ? e.surface : (e.surface === 'flesh' ? 'concrete' : e.surface === 'cardboard' || e.surface === 'plastic' ? 'fabric' : 'concrete');
    const name = this.pick(`foot_${k}`, VARIANTS);
    if (!pos) {
      const g = (e.crouch ? 0.12 : e.sprint ? 0.38 : 0.24);
      this.play2D(name, { cat: 'foot', gain: g, rate: e.sprint ? 1.06 : 1, send: 0.05 });
    } else this.playAt(name, pos, { cat: 'foot', gain: 0.55, ref: 2.5, send: 0.08, occlude: true });
  }
  onExplosion(e) {
    if (!e.pos) return;
    const d = e.pos.distanceTo(this.game.camera.position);
    this.playAt('explosion', e.pos, { cat: 'misc', gain: 1.2, ref: 12, send: 0.6, delay: Math.min(0.5, d / 343) });
    if (d < 15) this._muffle = Math.min(1, (this._muffle ?? 0) + (1 - d / 15));
  }
  _duck(paused) {
    if (!this.ready) return;
    this._paused = paused;
    this.sfx.gain.setTargetAtTime(paused ? 0 : 1, this.ctx.currentTime, 0.05);
    this.ambBus.gain.setTargetAtTime(paused ? 0.15 : 0.55, this.ctx.currentTime, 0.2);
  }
  setVolume(v) { this.volume = Math.max(0, Math.min(1, v)); if (this.out) this.out.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02); }
  get masterVolume() { return this.volume; }
  set masterVolume(v) { this.setVolume(v); }

  stats() { return { voices: this.active, played: this.counters.played, dropped: this.counters.dropped, indoor: +this.indoor.toFixed(2), state: this.ctx?.state ?? 'locked' }; }

  // ------------------------------------------------------------------------------------------ per frame
  update(dt) {
    if (!this.ready) return;
    const c = this.ctx, now = c.currentTime, cam = this.game.camera;
    // listener
    cam.getWorldPosition(_v); cam.getWorldDirection(_f); _u.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const L = c.listener;
    if (L.positionX) {
      L.positionX.value = _v.x; L.positionY.value = _v.y; L.positionZ.value = _v.z;
      L.forwardX.value = _f.x; L.forwardY.value = _f.y; L.forwardZ.value = _f.z; L.upX.value = _u.x; L.upY.value = _u.y; L.upZ.value = _u.z;
    } else { L.setPosition(_v.x, _v.y, _v.z); L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }
    // indoor / outdoor reverb crossfade
    let inside = 0;
    const ints = this.game.world?.interiors;
    if (ints) for (let i = 0; i < ints.length; i++) if (ints[i].containsPoint(_v)) { inside = 1; break; }
    this.indoor += (inside - this.indoor) * Math.min(1, dt * 4);
    this.gOut.gain.setTargetAtTime(0.55 * (1 - this.indoor) + 0.08, now, 0.1);
    this.gIn.gain.setTargetAtTime(0.45 * this.indoor, now, 0.1);
    if (this.citySrc) this.citySrc.g.gain.setTargetAtTime(0.3 * (1 - this.indoor * 0.6), now, 0.3);
    // muffle (damage / explosions / low health)
    const p = this.game.player;
    const hp = p && p.maxHealth ? p.health / p.maxHealth : 1;
    this._muffle = Math.max(0, (this._muffle ?? 0) - dt * 0.6);
    const low = Math.max(0, (0.35 - hp) / 0.35);
    const m = Math.min(1, Math.max(this._muffle, low * 0.6));
    this.muffle.frequency.setTargetAtTime(20000 * Math.pow(1 - m, 2.2) + 450, now, 0.05);
    // heartbeat at low health
    if (p?.alive !== false && hp < 0.35) {
      this._heart -= dt;
      if (this._heart <= 0) { this.play2D('heart', { bus: this.ui, cat: 'ui', send: 0, gain: 0.35 + low * 0.5 }); this._heart = 0.55 + hp * 1.2; }
    }
    // ambience: wind gusts + occasional distant gunfire / birds
    const a = this._amb; a.t += dt;
    if (this.windF) this.windF.frequency.setTargetAtTime(380 + 260 * Math.sin(a.t * 0.23) + 120 * Math.sin(a.t * 0.71), now, 0.5);
    if (this.windSrc) this.windSrc.g.gain.setTargetAtTime(0.28 + 0.14 * Math.sin(a.t * 0.37 + 1), now, 0.5);
    if (!this._paused && a.t > a.nextDistant) { a.nextDistant = a.t + 9 + this.rng() * 20; this._distantBurst(); }
    if (!this._paused && a.t > a.nextBird) { a.nextBird = a.t + 6 + this.rng() * 14; this._birds(); }
  }
  _distantBurst() {
    const ang = this.rng() * Math.PI * 2, dist = 180 + this.rng() * 70, base = this.game.camera.position;
    const pos = new THREE.Vector3(base.x + Math.cos(ang) * dist, 20, base.z + Math.sin(ang) * dist);
    const n = 1 + Math.floor(this.rng() * 5), prof = this.rng() < 0.7 ? 'ar' : 'lmg';
    for (let i = 0; i < n; i++) this.playAt(this.pick(`gun_${prof}`, VARIANTS), pos, { cat: 'amb', gain: 4, ref: 6, send: 1, delay: i * (0.09 + this.rng() * 0.03) });
  }
  _birds() {
    const base = this.game.camera.position, ang = this.rng() * Math.PI * 2;
    const pos = new THREE.Vector3(base.x + Math.cos(ang) * 25, 12 + this.rng() * 6, base.z + Math.sin(ang) * 25);
    this.playAt(this.pick('bird', 3), pos, { cat: 'amb', gain: 0.6, ref: 10, send: 0.3 });
  }
}
const TAU2 = Math.PI * 2;
