// Frame timing, ?perf=1 overlay and adaptive quality (high -> medium -> low when frame time stays high).
const QUALITIES = ['low', 'medium', 'high', 'ultra'];
const N = 240;

export class Perf {
  constructor(game) {
    this.game = game;
    const p = game.params;
    const q = p?.get?.('quality');
    // Phones/tablets (touch + small screen) start on low: high/ultra post + shadows can
    // stall or OOM a mobile GPU before the first frame. Adaptive scaling can climb later.
    const touchSmall = typeof matchMedia !== 'undefined' &&
      (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) &&
      Math.min(innerWidth || 9999, innerHeight || 9999) < 900;
    this.quality = QUALITIES.includes(q) ? q
      : touchSmall && !game.headless ? 'low'
      : (!game.headless && Perf.capable(game.renderer) ? 'ultra' : 'high');
    // Apply the preset's pixel ratio immediately (previously only setQuality() did,
    // so the first frames rendered at the renderer's 1.5x default even on low).
    const dpr0 = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    game.renderer?.setPixelRatio?.(Perf.basePixelRatio(this.quality, dpr0));
    // adaptivity only when the user did not force a preset, and never in the harness (software GL)
    this._ultraOk = this.quality === 'ultra';
    this.adaptive = p?.get?.('adaptive') === '1' || (!QUALITIES.includes(q) && !game.headless && p?.get?.('adaptive') !== '0');
    this.frameMs = new Float32Array(N);   // wall-clock frame intervals
    this.cpuMs = new Float32Array(N);     // JS tick (update) time
    this.renderMs = new Float32Array(N);  // JS-side render submit time
    this.i = 0; this.count = 0;
    this._acc = 0; this._slowSecs = 0; this._fastSecs = 0; this._lastSwitch = 0;
    this.renderScale = 1; this._scaleCooldown = 0;   // dynamic resolution: first line of defence before preset drops
    this.overlay = null;
    if (p?.get?.('perf') === '1' && typeof document !== 'undefined') {
      const el = document.createElement('div');
      el.id = 'perf-overlay';
      el.style.cssText = 'position:fixed;top:6px;right:8px;z-index:50;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;' +
        'color:#cfe8c8;background:rgba(0,0,0,.55);padding:5px 8px;border-radius:3px;white-space:pre;pointer-events:none';
      document.body.appendChild(el); this.overlay = el;
    }
    this._ovT = 0;
    this._listeners = [];
  }

  /** Heuristic for defaulting to ultra: hardware GPU (not software GL / old iGPU), large textures, enough cores. */
  static capable(renderer) {
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
      if (/swiftshader|llvmpipe|software|basic render|mali-[gt][0-9]|adreno \(tm\) [3-5]|intel\(r\) (hd|uhd) graphics [0-9]{3}\b/.test(name)) return false;
      const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
      return gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 16384 && cores >= 6;
    } catch { return false; }
  }

  /** Called by Game.tick: JS update ms and render ms of the last frame. */
  record(updateMs, renderMs) {
    const i = this.i;
    this.cpuMs[i] = updateMs; this.renderMs[i] = renderMs;
    this.i = (i + 1) % N; if (this.count < N) this.count++;
    // snapshot render counters right after the frame was submitted (renderer.info is reset at frame start)
    const r = this.game.renderer.info.render;
    if (renderMs > 0 && r.calls > 0) { this.lastCalls = r.calls; this.lastTris = r.triangles; }
  }

  update(dt) {
    this.frameMs[(this.i + N - 1) % N] = dt * 1000;
    if (this.adaptive) this._adapt(dt);
    if (this.overlay && (this._ovT += dt) > 0.25) { this._ovT = 0; this._drawOverlay(); }
  }

  _avg(arr, n = Math.min(this.count, 120)) {
    if (!n) return 0;
    let s = 0;
    for (let k = 1; k <= n; k++) s += arr[(this.i - k + N * 2) % N];
    return s / n;
  }

  _adapt(dt) {
    this._acc += dt;
    if (this._acc < 1) return;
    this._acc = 0;
    const ms = this._avg(this.frameMs, Math.min(this.count, 60));
    this._lastSwitch += 1;
    if (ms > 19.5) { this._slowSecs++; this._fastSecs = 0; } else if (ms < 11) { this._fastSecs++; this._slowSecs = 0; } else { this._slowSecs = 0; this._fastSecs = 0; }
    const qi = QUALITIES.indexOf(this.quality);
    this._scaleCooldown = Math.max(0, this._scaleCooldown - 1);
    if (this._slowSecs >= 2 && this.renderScale > 0.7 && this._scaleCooldown === 0) {
      this._setRenderScale(Math.max(0.7, this.renderScale - 0.15)); this._slowSecs = 0; this._scaleCooldown = 3;
    } else if (this._slowSecs >= (this.renderScale <= 0.71 ? 3 : 4) && qi > 0 && this._lastSwitch > 5) { this.setQuality(QUALITIES[qi - 1]); this._slowSecs = 0; this._lastSwitch = 0; }
    else if (this._fastSecs >= 8 && this.renderScale < 1 && this._scaleCooldown === 0) {
      this._setRenderScale(Math.min(1, this.renderScale + 0.15)); this._fastSecs = 0; this._scaleCooldown = 5;
    }
    // only climb back if we are very fast for a long time (avoid oscillation)
    else if (this._fastSecs >= 20 && qi < QUALITIES.length - 1 && this._lastSwitch > 20 && (QUALITIES[qi + 1] !== 'ultra' || this._ultraOk)) { this.setQuality(QUALITIES[qi + 1]); this._fastSecs = 0; this._lastSwitch = 0; }
  }

  setQuality(q) {
    if (!QUALITIES.includes(q) || q === this.quality) return;
    this.quality = q;
    this.renderScale = 1;   // fresh preset starts at full resolution; dynamic scaling re-engages if needed
    const g = this.game;
    const dpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    g.renderer.setPixelRatio(Perf.basePixelRatio(q, dpr) * this.renderScale);
    g.lighting?.setQuality?.(q);
    g.post?.setQuality?.(q);
    g.resize?.();
    console.info(`[fx] quality -> ${q}`);
    for (const fn of this._listeners) fn(q);
  }
  static basePixelRatio(q, dpr) { return q === 'ultra' ? Math.min(dpr, 2) : q === 'high' ? Math.min(dpr, 1.5) : q === 'medium' ? Math.min(dpr, 1) : Math.min(dpr, 1) * 0.8; }
  _setRenderScale(v) {
    if (Math.abs(v - this.renderScale) < 0.001) return;
    this.renderScale = v;
    const dpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    this.game.renderer.setPixelRatio(Perf.basePixelRatio(this.quality, dpr) * v);
    this.game.resize?.();
    console.info(`[fx] render scale -> ${v.toFixed(2)}`);
  }
  onQuality(fn) { this._listeners.push(fn); }

  stats() {
    const r = this.game.renderer.info;
    const frame = this._avg(this.frameMs);
    return {
      fps: frame > 0 ? +(1000 / frame).toFixed(1) : 0,
      frameMs: +frame.toFixed(2),
      cpuMs: +this._avg(this.cpuMs).toFixed(2),
      renderMs: +this._avg(this.renderMs).toFixed(2),
      calls: this.lastCalls ?? r.render.calls, tris: this.lastTris ?? r.render.triangles,
      geometries: r.memory.geometries, textures: r.memory.textures, programs: r.programs?.length ?? 0,
      quality: this.quality, adaptive: this.adaptive, renderScale: +this.renderScale.toFixed(2),
    };
  }

  _drawOverlay() {
    const s = this.stats();
    const a = this.game.audio?.stats?.();
    this.overlay.textContent =
      `${s.fps.toFixed(0).padStart(3)} fps  ${s.frameMs.toFixed(1)} ms\n` +
      `cpu ${s.cpuMs.toFixed(2)} ms  submit ${s.renderMs.toFixed(2)} ms\n` +
      `calls ${s.calls}  tris ${(s.tris / 1000).toFixed(0)}k\n` +
      `tex ${s.textures}  geo ${s.geometries}  prog ${s.programs}\n` +
      `quality ${s.quality}${s.adaptive ? ' (auto)' : ''}` + (a ? `\naudio voices ${a.voices}` : '');
  }
}
