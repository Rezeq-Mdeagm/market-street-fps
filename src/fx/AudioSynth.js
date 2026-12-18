// Offline DSP: builds every sound as a Float32Array at startup (no audio files). Owner: FX agent.
// All generators are deterministic for a given seed.
import { makeRng } from '../core/rng.js';

const TAU = Math.PI * 2;

export class Synth {
  constructor(sr, seed = 7) { this.sr = sr; this.rng = makeRng(seed); }
  buf(sec) { return new Float32Array(Math.max(1, Math.ceil(sec * this.sr))); }
  noise(n) { const a = new Float32Array(n), r = this.rng; for (let i = 0; i < n; i++) a[i] = r() * 2 - 1; return a; }
  // --- filters (in place)
  lp(a, fc, start = 0, end = a.length) { const k = 1 - Math.exp(-TAU * fc / this.sr); let y = 0; for (let i = start; i < end; i++) { y += k * (a[i] - y); a[i] = y; } return a; }
  hp(a, fc) { const k = 1 - Math.exp(-TAU * fc / this.sr); let y = 0; for (let i = 0; i < a.length; i++) { y += k * (a[i] - y); a[i] -= y; } return a; }
  /** RBJ biquad band-pass (constant 0 dB peak); fc may be a function of sample index for sweeps */
  bp(a, fc, q = 1) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const sr = this.sr; const dyn = typeof fc === 'function';
    let b0, b2, a0, a1, a2;
    const coef = (f) => { const w = TAU * Math.min(f, sr * 0.45) / sr, al = Math.sin(w) / (2 * q); b0 = al; b2 = -al; a0 = 1 + al; a1 = -2 * Math.cos(w); a2 = 1 - al; };
    coef(dyn ? fc(0) : fc);
    for (let i = 0; i < a.length; i++) {
      if (dyn && (i & 31) === 0) coef(fc(i));
      const x = a[i]; const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y;
    }
    return a;
  }
  lpSweep(a, f0, f1, tau) { let y = 0; const sr = this.sr; for (let i = 0; i < a.length; i++) { const f = f1 + (f0 - f1) * Math.exp(-i / sr / tau); const k = 1 - Math.exp(-TAU * f / sr); y += k * (a[i] - y); a[i] = y; } return a; }
  // --- envelopes / mixing
  env(a, attack, tau, offset = 0) {
    const sr = this.sr, o = Math.floor(offset * sr), at = Math.max(1, attack * sr);
    for (let i = 0; i < a.length; i++) { const t = i - o; a[i] *= t < 0 ? 0 : t < at ? t / at : Math.exp(-(t - at) / (tau * sr)); }
    return a;
  }
  add(dst, src, gain = 1, offsetSec = 0) { const o = Math.floor(offsetSec * this.sr); for (let i = 0; i < src.length && i + o < dst.length; i++) if (i + o >= 0) dst[i + o] += src[i] * gain; return dst; }
  sat(a, drive = 2) { const k = Math.tanh(drive); for (let i = 0; i < a.length; i++) a[i] = Math.tanh(a[i] * drive) / k; return a; }
  norm(a, peak = 0.9) { let m = 1e-9; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i])); const g = peak / m; for (let i = 0; i < a.length; i++) a[i] *= g; return a; }
  fadeOut(a, sec = 0.01) { const n = Math.min(a.length, Math.floor(sec * this.sr)); for (let i = 0; i < n; i++) a[a.length - 1 - i] *= i / n; return a; }
  /** sine with exponential pitch glide f0 -> f1 (time constant glide) and amplitude decay tau */
  tone(sec, f0, f1, glide, tau, attack = 0.001) {
    const a = this.buf(sec), sr = this.sr; let ph = 0;
    for (let i = 0; i < a.length; i++) { const t = i / sr; const f = f1 + (f0 - f1) * Math.exp(-t / glide); ph += TAU * f / sr; a[i] = Math.sin(ph) * (t < attack ? t / attack : Math.exp(-(t - attack) / tau)); }
    return a;
  }
  /** inharmonic modal ring: partials [ratio, gain, tau] */
  modal(sec, base, partials, attack = 0.0005) {
    const a = this.buf(sec), sr = this.sr;
    for (const [r, g, tau] of partials) {
      const f = base * r; if (f > sr * 0.45) continue; const ph0 = this.rng() * TAU;
      for (let i = 0; i < a.length; i++) { const t = i / sr; a[i] += Math.sin(ph0 + TAU * f * t) * g * (t < attack ? t / attack : Math.exp(-t / tau)); }
    }
    return a;
  }
  burst(sec, tau, { hp = 0, lp = 0, bp = 0, q = 1, attack = 0.0003 } = {}) {
    const a = this.noise(Math.ceil(sec * this.sr));
    if (bp) this.bp(a, bp, q); if (hp) this.hp(a, hp); if (lp) this.lp(a, lp);
    return this.env(a, attack, tau);
  }
  /** sparse grains (debris, gravel, shatter) */
  grains(sec, count, { f = 3000, q = 4, tau = 0.004, spread = 1, decay = 0.1, gain = 1 } = {}) {
    const out = this.buf(sec), r = this.rng;
    for (let k = 0; k < count; k++) {
      const t = Math.pow(r(), 1.6) * spread * sec;
      const g = gain * Math.exp(-t / decay) * (0.4 + 0.6 * r());
      const gr = this.burst(tau * 6, tau, { bp: f * (0.6 + 0.8 * r()), q });
      this.add(out, gr, g, t);
    }
    return out;
  }
  // stereo helper: returns [L, R] by decorrelating a mono signal
  stereo(m, width = 0.3) { const L = Float32Array.from(m), R = Float32Array.from(m); const d = Math.floor(0.0007 * this.sr); for (let i = m.length - 1; i >= d; i--) R[i] = m[i] * (1 - width) + m[i - d] * width; return [L, R]; }
}

// ------------------------------------------------------------------------------------------------ recipes
export const WEAPON_SOUND = {
  // body bandpass, body tau, thump f0/f1, thump tau, crack gain, mech base, tail tau, drive
  ar: { body: 1300, bodyQ: .7, bodyTau: .045, th0: 150, th1: 48, thTau: .09, crack: 1.0, mech: 2600, tail: .28, drive: 3.2, gain: 1 },
  smg: { body: 2300, bodyQ: .9, bodyTau: .024, th0: 190, th1: 75, thTau: .045, crack: 1.1, mech: 3600, tail: .17, drive: 2.6, gain: .8 },
  pistol: { body: 1600, bodyQ: .8, bodyTau: .03, th0: 160, th1: 70, thTau: .05, crack: .9, mech: 3600, tail: .2, drive: 2.6, gain: .8 },
  lmg: { body: 900, bodyQ: .55, bodyTau: .065, th0: 120, th1: 38, thTau: .15, crack: 1.0, mech: 1900, tail: .4, drive: 3.9, gain: 1.1 },
  sniper: { body: 850, bodyQ: .55, bodyTau: .09, th0: 115, th1: 32, thTau: .2, crack: 2.0, mech: 1700, tail: .85, drive: 4.2, gain: 1.2, snap: 1 },
  shotgun: { body: 520, bodyQ: .35, bodyTau: .11, th0: 95, th1: 34, thTau: .2, crack: .6, mech: 1400, tail: .6, drive: 4, gain: 1.15, wide: 1 },
  revolver: { body: 1200, bodyQ: .7, bodyTau: .05, th0: 140, th1: 52, thTau: .1, crack: 1.6, mech: 2900, tail: .4, drive: 3.6, gain: 1.05, snap: .6 },
};
export function weaponProfile(id = 'ar') {
  const s = String(id).toLowerCase();
  if (WEAPON_SOUND[s]) return s;
  if (/smg|mp|uzi|vector|sub/.test(s)) return 'smg';
  if (/revol|magnum|wheel/.test(s)) return 'revolver';
  if (/pist|hand|sidearm|glock|usp|deagle/.test(s)) return 'pistol';
  if (/lmg|mg|saw|pkm|machine/.test(s)) return 'lmg';
  if (/snip|dmr|marks|bolt|rifle_l/.test(s)) return 'sniper';
  if (/shot|sg|pump/.test(s)) return 'shotgun';
  return 'ar';
}

export function gunshot(S, p, { suppressed = false } = {}) {
  const sec = 0.9 + p.tail;
  const out = S.buf(sec);
  const j = (v, r = 0.06) => v * (1 + (S.rng() * 2 - 1) * r);
  // 1. muzzle crack transient
  S.add(out, S.burst(0.012, 0.0009, { hp: 2500 }), p.crack * (suppressed ? 0.15 : 1.4));
  out[0] += 0.8 * (suppressed ? 0.2 : 1);
  // 2. body (saturated filtered noise)
  const body = S.burst(0.35, j(p.bodyTau) * (suppressed ? 0.6 : 1), { bp: j(p.body * (suppressed ? 0.7 : 1)), q: p.bodyQ });
  S.lp(body, suppressed ? 2200 : 6000);
  S.add(out, S.sat(S.norm(body, 1), p.drive), suppressed ? 0.35 : 0.85);
  if (p.wide) {  // shotgun: several detuned bodies -> wide, boomy, smeared report
    for (const k of [0.6, 1.45]) { const b2 = S.burst(0.4, j(p.bodyTau) * 1.2, { bp: p.body * k, q: .4 }); S.lp(b2, 3500); S.add(out, S.sat(S.norm(b2, 1), 3), 0.45, 0.002 * k); }
  }
  if (p.snap) {  // supersonic snap / sharp report: N-wave + bright crack layer
    const n = Math.floor(0.0009 * S.sr); const nw = S.buf(0.01); for (let k = 0; k < n; k++) nw[k] = 1 - 2 * k / n;
    S.add(out, nw, 0.9 * p.snap); S.add(out, S.burst(0.03, 0.003, { hp: 3500 }), 0.8 * p.snap);
  }
  // 3. low thump (pressure wave)
  const th = S.tone(0.5, j(p.th0), j(p.th1), 0.025, j(p.thTau) * (suppressed ? 0.6 : 1));
  S.add(out, S.sat(th, 1.8), suppressed ? 0.45 : 0.95);
  // 4. mechanism (bolt carrier clack ~ 10-30 ms later)
  const mech = S.modal(0.08, j(p.mech, .1), [[1, .5, .010], [1.73, .35, .008], [2.61, .25, .006], [3.9, .2, .004]]);
  S.add(mech, S.burst(0.03, 0.004, { bp: p.mech * 1.4, q: 2 }), 0.5);
  S.add(out, mech, suppressed ? 0.5 : 0.22, j(0.014, .2));
  // 5. dry tail (rumble, convolver adds the space)
  const tail = S.burst(sec, j(p.tail), { attack: 0.004 });
  S.lpSweep(tail, 1800, 250, 0.12);
  S.add(out, tail, suppressed ? 0.12 : 0.5, 0.004);
  S.fadeOut(out, 0.05);
  return S.norm(out, 0.95 * p.gain);
}

export const IMPACT = {
  concrete(S) { const o = S.buf(0.45); S.add(o, S.burst(0.05, 0.005, { bp: 2200, q: .8 }), 1); S.add(o, S.tone(0.08, 400, 180, .01, .015), .4);
    S.add(o, S.grains(0.4, 18, { f: 3500, q: 3, tau: 0.002, decay: 0.09, gain: .35 }), 1, 0.01); return S.norm(o, .9); },
  plaster(S) { const o = S.buf(0.4); S.add(o, S.burst(0.05, 0.006, { bp: 1500, q: .7 }), 1); S.add(o, S.lp(S.burst(0.3, 0.06), 2500), .35);
    S.add(o, S.grains(0.35, 14, { f: 2400, q: 2, tau: 0.003, decay: 0.08, gain: .3 }), 1, 0.01); return S.norm(o, .85); },
  metal(S) { const o = S.buf(0.7); const b = 700 + S.rng() * 900; S.add(o, S.burst(0.02, 0.0015, { hp: 2000 }), .8);
    S.add(o, S.modal(0.7, b, [[1, .6, .25], [2.32, .45, .16], [3.91, .35, .1], [5.6, .25, .07], [8.1, .2, .04]]), .7); return S.norm(o, .85); },
  wood(S) { const o = S.buf(0.3); S.add(o, S.burst(0.1, 0.018, { bp: 650, q: 1.2 }), 1); S.add(o, S.tone(0.12, 240, 150, .02, .035), .6);
    S.add(o, S.grains(0.25, 8, { f: 2500, q: 3, tau: 0.002, decay: 0.05, gain: .25 }), 1, 0.005); return S.norm(o, .85); },
  glass(S) { const o = S.buf(0.8); S.add(o, S.burst(0.02, 0.002, { hp: 3000 }), .8); S.add(o, S.modal(0.3, 2800, [[1, .3, .05], [2.7, .3, .04], [4.3, .2, .03]]), .4);
    S.add(o, S.grains(0.75, 55, { f: 6000, q: 6, tau: 0.0025, decay: 0.25, spread: 1, gain: .5 }), 1, 0.01); return S.norm(o, .85); },
  dirt(S) { const o = S.buf(0.35); S.add(o, S.lp(S.burst(0.15, 0.025), 700), 1); S.add(o, S.grains(0.3, 25, { f: 4000, q: 1, tau: 0.002, decay: 0.08, gain: .25 }), 1, 0.01); return S.norm(o, .8); },
  flesh(S) { const o = S.buf(0.25); S.add(o, S.lp(S.burst(0.12, 0.02), 500), 1); S.add(o, S.burst(0.04, 0.006, { bp: 1300, q: 1.5 }), .5); S.add(o, S.tone(0.1, 120, 70, .02, .03), .5); return S.norm(o, .8); },
  fabric(S) { const o = S.buf(0.2); S.add(o, S.lp(S.burst(0.1, 0.012), 1500), 1); return S.norm(o, .6); },
};
IMPACT.asphalt = IMPACT.concrete; IMPACT.tile = (S) => { const o = IMPACT.concrete(S); S.add(o, S.modal(0.1, 3000, [[1, .2, .02], [2.4, .15, .015]]), 1); return S.norm(o, .9); };
IMPACT.cardboard = IMPACT.fabric; IMPACT.plastic = (S) => { const o = S.buf(0.2); S.add(o, S.burst(0.08, 0.008, { bp: 1100, q: 2 }), 1); return S.norm(o, .7); };

export const FOOT = {
  concrete: { bp: 1400, q: .8, tau: .012, grit: 6, gf: 4500, thump: .5 },
  asphalt: { bp: 1100, q: .7, tau: .014, grit: 10, gf: 4000, thump: .55 },
  plaster: { bp: 1200, q: .7, tau: .014, grit: 8, gf: 4200, thump: .5 },
  tile: { bp: 2400, q: 1.4, tau: .008, grit: 2, gf: 5000, thump: .35 },
  wood: { bp: 500, q: 1.2, tau: .025, grit: 2, gf: 2500, thump: .9 },
  metal: { bp: 900, q: 2, tau: .02, grit: 0, gf: 3000, thump: .4, ring: 1 },
  dirt: { bp: 700, q: .6, tau: .02, grit: 26, gf: 3500, thump: .6 },
  glass: { bp: 2000, q: 1, tau: .01, grit: 30, gf: 6500, thump: .3 },
  fabric: { bp: 600, q: .6, tau: .02, grit: 0, gf: 2000, thump: .5 },
};
export function footstep(S, f) {
  const o = S.buf(0.32);
  const heel = S.burst(0.12, f.tau, { bp: f.bp * (0.9 + S.rng() * 0.2), q: f.q });
  S.add(o, heel, 1);
  S.add(o, S.tone(0.08, 110, 60, .01, .02), f.thump * 0.6);
  const toe = S.burst(0.1, f.tau * 0.8, { bp: f.bp * 1.3, q: f.q });
  S.add(o, toe, 0.55, 0.035 + S.rng() * 0.02);
  if (f.grit) S.add(o, S.grains(0.25, f.grit, { f: f.gf, q: 2, tau: 0.0015, decay: 0.06, gain: 0.35 }), 1, 0.005);
  if (f.ring) S.add(o, S.modal(0.3, 420 + S.rng() * 200, [[1, .3, .08], [2.4, .2, .05], [4.1, .12, .03]]), 0.6);
  S.fadeOut(o, 0.02);
  return S.norm(o, 0.8);
}

export function shell(S, surface) {
  const soft = surface === 'dirt' || surface === 'fabric' || surface === 'flesh' || surface === 'cardboard';
  const o = S.buf(0.5);
  const base = 3000 + S.rng() * 900;
  const bounces = soft ? [[0, 1]] : [[0, 1], [0.09 + S.rng() * 0.04, 0.45], [0.17 + S.rng() * 0.05, 0.22], [0.23 + S.rng() * 0.04, 0.1]];
  for (const [t, g] of bounces) {
    const ring = soft ? S.burst(0.05, 0.006, { bp: 1500, q: 1 })
      : S.modal(0.2, base * (1 + (S.rng() - .5) * .04), [[1, .5, .06], [1.52, .35, .045], [2.31, .3, .03], [3.17, .2, .02]]);
    S.add(o, ring, g, t);
  }
  return S.norm(o, soft ? 0.4 : 0.7);
}

export function impulseResponse(S, { sec, tau, early, bright = 6000, predelay = 0.005 }) {
  const n = Math.ceil(sec * S.sr); const L = new Float32Array(n), R = new Float32Array(n);
  for (const ch of [L, R]) {
    const nz = S.noise(n);
    for (let i = 0; i < n; i++) { const t = i / S.sr - predelay; nz[i] *= t < 0 ? 0 : Math.exp(-t / tau) * Math.min(1, t / 0.008); }
    S.lpSweep(nz, bright, bright * 0.12, tau * 1.5);
    for (let i = 0; i < n; i++) ch[i] = nz[i];
  }
  // discrete early reflections / slapbacks (alternating sides)
  for (const [t, g, side] of early) {
    const ch = side < 0 ? L : side > 0 ? R : null; const i = Math.floor(t * S.sr);
    const tap = S.burst(0.02, 0.0025, { lp: bright * 0.6 });
    if (!ch || side === 0) { S.add(L, tap, g, t); S.add(R, tap, g * 0.8, t + 0.0013); } else S.add(ch, tap, g, t);
    void i;
  }
  S.norm(L, 0.9); S.norm(R, 0.9);
  return [L, R];
}

// ------------------------------------------------------------------------------------------------ weapon foley
const clickM = (S, f, tau = 0.006) => S.modal(0.08, f, [[1, .5, tau], [1.9, .4, tau * .8], [3.1, .3, tau * .6]]);
const scrape = (S, sec, f, q = 1.5) => S.bp(S.env(S.noise(Math.floor(sec * S.sr)), sec * .3, sec * .35), f, q);
export const FOLEY = {
  pump(S) { const o = S.buf(0.5); S.add(o, scrape(S, .12, 1800), .5); S.add(o, clickM(S, 1500, .012), 1, .1); S.add(o, S.lp(S.burst(.06, .01), 900), .8, .1);
    S.add(o, scrape(S, .1, 2100), .45, .19); S.add(o, clickM(S, 1900, .01), 1, .29); S.add(o, S.lp(S.burst(.05, .01), 1100), .7, .29); return S.norm(o, .85); },
  boltHeavy(S) { const o = S.buf(0.75); S.add(o, clickM(S, 1600, .014), 1); S.add(o, scrape(S, .14, 2600, 2), .45, .03); S.add(o, clickM(S, 2100, .01), .8, .2);
    S.add(o, scrape(S, .12, 2300, 2), .4, .36); S.add(o, clickM(S, 1800, .016), 1, .48); S.add(o, S.lp(S.burst(.08, .015), 800), .7, .48); return S.norm(o, .85); },
  shellIn(S) { const o = S.buf(0.25); S.add(o, S.lp(S.burst(.05, .008), 1400), .8); S.add(o, clickM(S, 2400, .006), .8, .03); S.add(o, S.modal(.15, 3300, [[1, .3, .03], [2.2, .2, .02]]), .3, .01); return S.norm(o, .7); },
  lidOpen(S) { const o = S.buf(0.35); S.add(o, clickM(S, 1300, .02), 1); S.add(o, S.modal(.3, 700, [[1, .4, .06], [2.6, .3, .04]]), .5, .01); return S.norm(o, .8); },
  lidClose(S) { const o = S.buf(0.35); S.add(o, S.lp(S.burst(.1, .02), 700), 1); S.add(o, clickM(S, 1700, .015), .9, .01); S.add(o, S.modal(.3, 600, [[1, .4, .08], [2.4, .3, .05]]), .5, .01); return S.norm(o, .85); },
  belt(S) { const o = S.buf(0.6); S.add(o, S.grains(.55, 40, { f: 3800, q: 5, tau: .003, decay: .25, spread: .9, gain: .6 }), 1);
    S.add(o, S.modal(.4, 2700, [[1, .2, .05], [1.6, .15, .04]]), .3, .05); return S.norm(o, .75); },
  boxOut(S) { const o = S.buf(0.45); S.add(o, scrape(S, .2, 1500), .6); S.add(o, clickM(S, 1400, .012), 1, .15); S.add(o, S.grains(.3, 12, { f: 3500, q: 4, tau: .003, decay: .1, gain: .4 }), 1, .17); return S.norm(o, .8); },
  boxIn(S) { const o = S.buf(0.45); S.add(o, S.lp(S.burst(.12, .02), 600), 1); S.add(o, clickM(S, 1900, .012), 1, .03); S.add(o, S.grains(.3, 10, { f: 3500, q: 4, tau: .003, decay: .08, gain: .35 }), 1, .04); return S.norm(o, .85); },
  cylOpen(S) { const o = S.buf(0.4); S.add(o, clickM(S, 2600, .008), 1); S.add(o, scrape(S, .08, 3000, 3), .4, .02);
    for (let k = 0; k < 4; k++) S.add(o, clickM(S, 3800 + k * 120, .003), .35, .08 + k * .035); return S.norm(o, .75); },
  cylEject(S) { const o = S.buf(0.8); for (let k = 0; k < 6; k++) { const t = .02 + S.rng() * .08; S.add(o, S.modal(.4, 3100 + S.rng() * 600, [[1, .5, .07], [1.5, .3, .05], [2.3, .25, .03]]), .5, t); S.add(o, S.modal(.3, 3000 + S.rng() * 600, [[1, .3, .05], [2.1, .2, .03]]), .25, t + .2 + S.rng() * .15); } return S.norm(o, .7); },
  cylClose(S) { const o = S.buf(0.35); S.add(o, S.lp(S.burst(.06, .01), 1200), .8); S.add(o, clickM(S, 2200, .012), 1, .005);
    for (let k = 0; k < 3; k++) S.add(o, clickM(S, 3500, .003), .3, .06 + k * .03); return S.norm(o, .8); },
};
