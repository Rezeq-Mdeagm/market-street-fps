import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * Shared, cached asset loader. Files live in public/ (served next to index.html, so paths are relative).
 *   const gltf = await game.assets.gltf('models/ar.glb');   // same promise for every caller
 * Models in public/models are pre-normalised: guns point down -Z at real-world length, centred on their
 * bounding box; the soldier faces -Z, 1.80 m tall, feet at y = 0. Licences: public/models/licenses/*.txt.
 */
export class Assets {
  constructor(game) {
    this.game = game;
    this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    this.cache = new Map();
  }
  /** Optional path -> URL map (asset-map.json). Hosted builds can serve large binaries (e.g. .glb) from an asset store. */
  async init() {
    try { const r = await fetch(new URL('asset-map.json', document.baseURI).href); if (r.ok) this.map = await r.json(); } catch { /* no map: plain relative files */ }
  }
  url(path) { const m = this.map?.[path]; return m ? new URL(m, location.href).href : new URL(path, document.baseURI).href; }
  gltf(path) {
    let p = this.cache.get(path);
    if (!p) { p = this.loader.loadAsync(this.url(path)); this.cache.set(path, p); p.catch((e) => console.warn('[assets] failed', path, e?.message ?? e)); }
    return p;
  }
}
