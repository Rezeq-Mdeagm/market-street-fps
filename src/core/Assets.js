import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const GLB_TIMEOUT_MS = 30000;

const withTimeout = (p, ms, label) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/**
 * Shared, cached asset loader. Files live in public/ (served next to index.html, so paths are relative).
 *   const gltf = await game.assets.gltf('models/ar.glb');   // same promise for every caller
 * Models in public/models are pre-normalised: guns point down -Z at real-world length, centred on their
 * bounding box; the soldier faces -Z, 1.80 m tall, feet at y = 0. Licences: public/models/licenses/*.txt.
 * Every load has a timeout so a missing/slow file fails into the caller's procedural fallback instead of
 * stalling boot (e.g. a hosted build missing some .glb files). The timeout is generous (30s: ~1 MB GLBs
 * on a slow phone connection) with one retry, and a rejected load is evicted from the cache — a transient
 * failure must not poison the asset for the rest of the session; the next caller retries from scratch.
 */
export class Assets {
  constructor(game) {
    this.game = game;
    this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    this.cache = new Map();
  }
  /** Optional path -> URL map (asset-map.json). Hosted builds can serve large binaries (e.g. .glb) from an asset store. */
  async init() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(new URL('asset-map.json', document.baseURI).href, { signal: ctrl.signal });
      clearTimeout(t);
      if (r.ok) this.map = await r.json();
    } catch { /* no map: plain relative files */ }
  }
  url(path) { const m = this.map?.[path]; return m ? new URL(m, location.href).href : new URL(path, document.baseURI).href; }
  async _load(path) {
    try {
      return await withTimeout(this.loader.loadAsync(this.url(path)), GLB_TIMEOUT_MS, path);
    } catch (e) {
      console.warn('[assets] retrying', path, e?.message ?? e);
      return withTimeout(this.loader.loadAsync(this.url(path)), GLB_TIMEOUT_MS, path);
    }
  }
  gltf(path) {
    let p = this.cache.get(path);
    if (!p) {
      p = this._load(path);
      this.cache.set(path, p);
      p.catch((e) => {
        console.warn('[assets] failed', path, e?.message ?? e);
        if (this.cache.get(path) === p) this.cache.delete(path); // evict: next caller gets a fresh attempt
      });
    }
    return p;
  }
}
