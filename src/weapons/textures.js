import * as THREE from 'three';

// Procedural canvas textures for weapons / FX / HUD-free visuals. No external images.

let _seed = 1;
const rnd = () => { _seed = (_seed * 16807) % 2147483647; return (_seed - 1) / 2147483646; };
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** tileable value noise in [0,1] */
function makeNoise(size, octaves = 4, seed = 7) {
  _seed = seed;
  const grids = [];
  for (let o = 0; o < octaves; o++) {
    const n = 4 << o; const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    grids.push({ n, g });
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.5, tot = 0;
    for (const { n, g } of grids) {
      const fx = (x / size) * n, fy = (y / size) * n;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = g[(iy % n) * n + (ix % n)], b = g[(iy % n) * n + ((ix + 1) % n)];
      const c = g[((iy + 1) % n) * n + (ix % n)], d = g[((iy + 1) % n) * n + ((ix + 1) % n)];
      v += amp * ((a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy); tot += amp; amp *= 0.5;
    }
    out[y * size + x] = v / tot;
  }
  return out;
}

function heightToNormal(h, size, strength, ctx, ox = 0, oy = 0, w = size, wrap = true) {
  const img = ctx.createImageData(w, w);
  const at = (x, y) => {
    if (wrap) { x = (x + w) % w; y = (y + w) % w; } else { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(w - 1, y)); }
    return h[y * w + x];
  };
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * w + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, ox, oy);
}

const cache = new Map();
function cached(key, fn) { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }

/** Fine surface grain: { rough (roughness variation, linear), normal } tileable 256 */
export function grainTextures(kind = 'metal') {
  return cached('grain:' + kind, () => {
    const S = 256;
    const n = makeNoise(S, 6, kind === 'metal' ? 11 : kind === 'polymer' ? 23 : 37);
    const fine = new Float32Array(S * S);
    _seed = 99 + kind.length;
    for (let i = 0; i < fine.length; i++) fine[i] = rnd();
    const rc = canvas(S, S), rx = rc.getContext('2d'), img = rx.createImageData(S, S);
    const h = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      let r;
      if (kind === 'metal') { r = 0.55 + (n[i] - 0.5) * 0.5 + (fine[i] - 0.5) * 0.12; h[i] = fine[i] * 0.35 + n[i] * 0.3; }
      else if (kind === 'polymer') { r = 0.6 + (n[i] - 0.5) * 0.35 + (fine[i] - 0.5) * 0.08; h[i] = fine[i] * 0.25; }
      else if (kind === 'stipple') { r = 0.75 + (fine[i] - 0.5) * 0.2; h[i] = Math.pow(fine[i], 3) * 1.2 + n[i] * 0.2; }
      else { r = 0.7 + (n[i] - 0.5) * 0.3; h[i] = n[i]; }
      const v = Math.max(0, Math.min(255, r * 255));
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    rx.putImageData(img, 0, 0);
    const nc = canvas(S, S); heightToNormal(h, S, kind === 'stipple' ? 3.0 : 1.2, nc.getContext('2d'));
    const rough = new THREE.CanvasTexture(rc), normal = new THREE.CanvasTexture(nc);
    for (const t of [rough, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.colorSpace = THREE.NoColorSpace; }
    return { rough, normal };
  });
}

/** Albedo breakup for finishes: low-frequency blotching, handling smudges, fine scratches. Multiplier around 1. */
export function finishAlbedo(kind = 'anodized') {
  return cached('alb:' + kind, () => {
    const S = 256, n = makeNoise(S, 5, kind.length * 13 + 3), f = makeNoise(S, 7, kind.length * 7 + 11);
    const c = canvas(S, S), x = c.getContext('2d'), img = x.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      let v = 0.86 + (n[i] - 0.5) * (kind === 'cerakote' ? 0.34 : 0.22) + (f[i] - 0.5) * 0.12;
      const k = Math.max(0, Math.min(255, v * 200));
      img.data[i * 4] = k; img.data[i * 4 + 1] = k * (kind === 'cerakote' ? 0.985 : 1); img.data[i * 4 + 2] = k * (kind === 'cerakote' ? 0.95 : 1.02); img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // scratches / wear streaks
    _seed = 77 + kind.length;
    x.globalCompositeOperation = 'lighter';
    for (let i = 0; i < (kind === 'cerakote' ? 70 : 45); i++) {
      const x0 = rnd() * S, y0 = rnd() * S, a = (rnd() - 0.5) * 0.6 + (rnd() < 0.5 ? 0 : Math.PI / 2), L = 6 + rnd() * 28;
      x.strokeStyle = `rgba(90,90,88,${0.15 + rnd() * 0.3})`; x.lineWidth = 0.6 + rnd() * 0.8;
      x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + Math.cos(a) * L, y0 + Math.sin(a) * L); x.stroke();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
    return t;
  });
}

/** Glove: synthetic leather grain, panel seams with stitching, perforated palm patches. { map, normal } */
export function gloveTextures() {
  return cached('glove', () => {
    const S = 256, n = makeNoise(S, 6, 91), f = makeNoise(S, 7, 17);
    const c = canvas(S, S), x = c.getContext('2d'), img = x.createImageData(S, S), h = new Float32Array(S * S);
    for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
      const i = yy * S + xx;
      const d = n[i] - 0.52;
      const panel = d > 0 ? 1 : 0; // organic leather/textile panels
      let v = panel ? 0.96 + (f[i] - 0.5) * 0.2 : 1.0 + (f[i] - 0.5) * 0.12;
      const weave = panel ? 0 : ((xx % 3 === 0) !== (yy % 3 === 0) ? 0.035 : -0.025);
      const ad = Math.abs(d);
      const sv = ad < 0.006 ? -0.28 : 0;
      const stitch = (ad > 0.012 && ad < 0.018 && ((xx + yy) % 5 < 2)) ? 0.22 : 0;
      v = v + weave + sv + stitch;
      h[i] = n[i] * 0.4 + weave * 2 + sv * 1.5 + stitch;
      const base = panel ? [104, 98, 86] : [114, 107, 92];
      img.data[i * 4] = base[0] * v; img.data[i * 4 + 1] = base[1] * v; img.data[i * 4 + 2] = base[2] * v; img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const nc = canvas(S, S); heightToNormal(h, S, 2.2, nc.getContext('2d'));
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const normal = new THREE.CanvasTexture(nc); normal.colorSpace = THREE.NoColorSpace;
    for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
    return { map, normal };
  });
}

/** Multi-tone woodland/arid camo + weave for sleeves. { map (sRGB), normal } */
export function camoTextures() {
  return cached('camo', () => {
    const S = 256;
    const n1 = makeNoise(S, 4, 51), n2 = makeNoise(S, 4, 77), weave = makeNoise(S, 6, 5);
    const c = canvas(S, S), x = c.getContext('2d'), img = x.createImageData(S, S);
    const pal = [[132, 118, 88], [104, 98, 72], [150, 136, 104], [82, 76, 58], [118, 96, 70]];
    const h = new Float32Array(S * S);
    for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
      const i = yy * S + xx;
      let col = pal[0];
      if (n1[i] > 0.56) col = pal[1];
      if (n2[i] > 0.6) col = pal[3];
      if (n1[i] < 0.38) col = pal[2];
      if (n2[i] < 0.34 && n1[i] > 0.45) col = pal[4];
      const w = ((xx % 4 < 2) !== (yy % 4 < 2) ? 1 : 0) * 0.5 + weave[i] * 0.5;
      h[i] = w;
      const k = 0.86 + w * 0.2;
      img.data[i * 4] = col[0] * k; img.data[i * 4 + 1] = col[1] * k; img.data[i * 4 + 2] = col[2] * k; img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const nc = canvas(S, S); heightToNormal(h, S, 1.5, nc.getContext('2d'));
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const normal = new THREE.CanvasTexture(nc); normal.colorSpace = THREE.NoColorSpace;
    for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
    return { map, normal };
  });
}

/**
 * Bullet-hole decal atlas, 4 tiles across: 0 concrete/plaster/brick, 1 metal, 2 wood, 3 glass. { map, normal }
 */
export function decalAtlas() {
  return cached('decals', () => {
    const T = 128, W = T * 4;
    const c = canvas(W, T), x = c.getContext('2d');
    const nc = canvas(W, T), nx = nc.getContext('2d');
    const noise = makeNoise(T, 5, 3);
    for (let tile = 0; tile < 4; tile++) {
      const img = x.createImageData(T, T); const h = new Float32Array(T * T);
      _seed = 1000 + tile * 17;
      const jag = []; for (let k = 0; k < 24; k++) jag.push(0.75 + rnd() * 0.5);
      const cracks = []; for (let k = 0; k < 9; k++) cracks.push(rnd() * Math.PI * 2);
      for (let py = 0; py < T; py++) for (let px = 0; px < T; px++) {
        const u = (px + 0.5) / T * 2 - 1, v = (py + 0.5) / T * 2 - 1;
        const r = Math.hypot(u, v), ang = Math.atan2(v, u);
        const j = jag[Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 24) % 24];
        const nz = noise[py * T + px];
        let R = 0, G = 0, B = 0, A = 0, H = 0;
        if (tile === 0) { // concrete: dark core, fresh light chipped ring, faint dust halo
          const rr = r / j;
          if (rr < 0.16) { R = G = B = 22; A = 1; H = -1; }
          else if (rr < 0.48) { const k = 175 + nz * 50; R = k; G = k * 0.96; B = k * 0.9; A = 1; H = -0.6 + (rr - 0.16) * 1.6 + (nz - 0.5) * 0.4; }
          else if (r < 0.95) { const f = 1 - (r - 0.48) / 0.47; R = 70; G = 64; B = 58; A = f * f * 0.55 * (0.6 + nz * 0.8); H = (nz - 0.5) * 0.15; }
        } else if (tile === 1) { // metal: punched hole, bright bare-metal ring, scorched halo
          if (r < 0.15) { R = G = B = 8; A = 1; H = -1; }
          else if (r < 0.3) { const k = 205 + nz * 40; R = k; G = k; B = k * 1.02; A = 1; H = 0.5 - (r - 0.15) * 2; }
          else if (r < 0.7) { const f = 1 - (r - 0.3) / 0.4; R = 40; G = 36; B = 32; A = f * 0.7; H = f * 0.2; }
        } else if (tile === 2) { // wood: hole + light splintered fibres (stretched along v)
          const fib = Math.abs(Math.sin(u * 40 + nz * 6));
          const rr = Math.hypot(u * 1.4, v * 0.8) / j;
          if (rr < 0.17) { R = 26; G = 18; B = 12; A = 1; H = -1; }
          else if (rr < 0.6) { const k = 0.8 + fib * 0.25; R = 196 * k; G = 160 * k; B = 112 * k; A = Math.min(1, (0.6 - rr) * 4) * (0.5 + fib * 0.5); H = fib * 0.5 - 0.2; }
        } else { // glass: small hole, radial + ring cracks
          let crack = 0;
          for (const a of cracks) { const d = Math.abs(Math.sin(ang - a)) * r; if (d < 0.012 + 0.01 * (1 - r) && r < 0.95) crack = Math.max(crack, 1 - r * 0.8); }
          const ring = Math.abs(r - 0.42 * j) < 0.012 ? 0.7 : 0;
          if (r < 0.08) { R = G = B = 30; A = 0.9; H = -1; }
          else if (r < 0.2) { R = G = B = 235; A = 0.85 * (1 - (r - 0.08) / 0.12) + 0.2; H = 0.3; }
          else { const k = Math.max(crack, ring); R = G = B = 240; A = k * 0.85; H = k * 0.4; }
        }
        const i = (py * T + px) * 4;
        img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = B; img.data[i + 3] = Math.max(0, Math.min(1, A)) * 255;
        h[py * T + px] = H;
      }
      x.putImageData(img, tile * T, 0);
      heightToNormal(h, T, 4.0, nx, tile * T, 0, T, false);
    }
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    const normal = new THREE.CanvasTexture(nc); normal.colorSpace = THREE.NoColorSpace;
    return { map, normal };
  });
}

/** Muzzle flash textures: front 'star' burst and side 'petal' flame. RGBA, additive. */
export function flashTextures() {
  return cached('flash', () => {
    const S = 128;
    const mk = (fn) => {
      const c = canvas(S, S), x = c.getContext('2d'), img = x.createImageData(S, S);
      for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
        const u = (px + 0.5) / S * 2 - 1, v = (py + 0.5) / S * 2 - 1;
        const [r, g, b, a] = fn(u, v); const i = (py * S + px) * 4;
        img.data[i] = Math.min(255, r * 255); img.data[i + 1] = Math.min(255, g * 255); img.data[i + 2] = Math.min(255, b * 255); img.data[i + 3] = Math.min(255, a * 255);
      }
      x.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    _seed = 4242; const sp = []; for (let i = 0; i < 3; i++) sp.push([Math.PI / 2 + i * Math.PI * 2 / 3, 0.98], [Math.PI / 2 + (i + 0.5) * Math.PI * 2 / 3 + (rnd() - 0.5) * 0.3, 0.45 + rnd() * 0.15]);
    const star = mk((u, v) => {
      const r = Math.hypot(u, v), ang = Math.atan2(v, u);
      let s = 0; for (const [a, L] of sp) { const d = Math.abs(Math.sin((ang - a))) ; const w = (L > 0.9 ? 0.16 : 0.08) * (1 - r / L); if (Math.cos(ang - a) > 0 && d * r < w && r < L) s = Math.max(s, 1 - r / L); }
      const core = Math.exp(-r * r * 18), glow = Math.exp(-r * r * 4) * 0.5;
      const k = Math.min(1, core + glow + s * 0.9);
      return [1, 0.75 + core * 0.25, 0.4 + core * 0.6, k];
    });
    const petal = mk((u, v) => {
      // flame along +v (texture up = forward), widest near base, ragged tips
      const t = (v + 1) / 2; // 0 base .. 1 tip
      const width = 0.55 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.7) * (1 - t * 0.6);
      const rag = 0.75 + 0.25 * Math.sin(t * 23 + u * 5);
      const d = Math.abs(u) / Math.max(1e-3, width * rag);
      const k = Math.max(0, 1 - d * d) * (1 - Math.pow(t, 2.2));
      const hot = Math.exp(-u * u * 40) * (1 - t);
      return [1, 0.62 + hot * 0.35, 0.25 + hot * 0.6, Math.min(1, k * 1.2 + hot * 0.5)];
    });
    return { star, petal };
  });
}

/** Holographic reticle: ring + centre dot, red. */
export function reticleTexture() {
  return cached('reticle', () => {
    const S = 128, c = canvas(S, S), x = c.getContext('2d');
    x.clearRect(0, 0, S, S);
    x.shadowColor = 'rgba(255,40,30,1)'; x.shadowBlur = 4;
    x.strokeStyle = 'rgba(255,70,50,1)'; x.lineWidth = 3.2;
    x.beginPath(); x.arc(S / 2, S / 2, S * 0.34, 0, Math.PI * 2); x.stroke();
    // ring tick marks
    x.lineWidth = 3;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) { x.beginPath(); x.moveTo(S / 2 + dx * S * 0.34, S / 2 + dy * S * 0.34); x.lineTo(S / 2 + dx * S * 0.42, S / 2 + dy * S * 0.42); x.stroke(); }
    x.fillStyle = 'rgba(255,90,70,1)'; x.beginPath(); x.arc(S / 2, S / 2, 3.6, 0, Math.PI * 2); x.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  });
}
