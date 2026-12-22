import * as THREE from 'three';
import { TexGen } from './TexGen.js';
import { GENERATORS } from './matlib.glsl.js';
import { FX, MAX_INTERIORS, MAX_BULBS } from './shared.js';

// Contract: get(name, opts) returns a shared material. Geometry uses WORLD-SCALE UVs (1 UV unit = 1 metre).
export const MATERIAL_NAMES = ['asphalt', 'concrete', 'sidewalk', 'plaster', 'plaster_painted', 'brick', 'wood', 'wood_dark',
  'metal', 'metal_painted', 'rust', 'glass', 'fabric', 'tile', 'cardboard', 'plastic', 'dirt', 'rubber', 'skin', 'cloth_uniform', 'gear',
  'cobble', 'sand', 'rooftile', 'awning'];
const SURFACE = { asphalt: 'asphalt', concrete: 'concrete', sidewalk: 'concrete', plaster: 'plaster', plaster_painted: 'plaster',
  brick: 'concrete', wood: 'wood', wood_dark: 'wood', metal: 'metal', metal_painted: 'metal', rust: 'metal', glass: 'glass',
  fabric: 'fabric', tile: 'tile', cardboard: 'cardboard', plastic: 'plastic', dirt: 'dirt', rubber: 'fabric', skin: 'flesh',
  cloth_uniform: 'fabric', gear: 'fabric', cobble: 'concrete', sand: 'dirt', rooftile: 'tile', awning: 'fabric' };
const HERO = new Set(['asphalt', 'plaster', 'plaster_painted', 'brick', 'sidewalk', 'cobble']);
// Generators whose texture actually changes with opts.variant (others share one bake).
const VARIANT_GENS = { metal_painted: 2, rust: 2, fabric: 2, tile: 2, cloth_uniform: 3, awning: 2 };
// Default tint (sRGB hex) for tintable (mask) materials when opts.color is not given.
const DEFAULT_TINT = { plaster_painted: 0xe6d9bf, metal_painted: 0x58705f, fabric: 0x9a3324, plastic: 0x2f5f8f,
  skin: 0xc99a7e, cloth_uniform: 0xffffff, gear: 0xffffff, awning: 0xb01e3c };
// Per-material shading knobs: normalScale, world grime/variation amount, envMapIntensity
const KNOBS = {
  asphalt: { n: 1.0, g: 1.0 }, concrete: { n: 1.0, g: 1.0 }, sidewalk: { n: 1.0, g: 1.0 }, plaster: { n: 1.0, g: 1.0 },
  plaster_painted: { n: 1.0, g: 1.0 }, brick: { n: 1.2, g: 1.0 }, wood: { n: 1.0, g: .8 }, wood_dark: { n: 1.0, g: .6 },
  metal: { n: 1.0, g: .5, e: 1.0 }, metal_painted: { n: 1.0, g: .8 }, rust: { n: 1.0, g: .7 }, fabric: { n: 1.0, g: .5 },
  tile: { n: 1.0, g: .8 }, cardboard: { n: 1.0, g: .4 }, plastic: { n: 1.0, g: .5 }, dirt: { n: 1.0, g: .6 },
  rubber: { n: 1.0, g: .4 }, skin: { n: .6, g: .0 }, cloth_uniform: { n: 1.0, g: .25 }, gear: { n: 1.0, g: .25 },
  cobble: { n: 1.15, g: .9 }, sand: { n: .8, g: .5 }, rooftile: { n: 1.1, g: .7 }, awning: { n: .9, g: .45 },
};

const VERT_PARS = /* glsl */`
varying vec3 vFxW;
varying vec3 vFxN;
`;
const VERT_MAIN = /* glsl */`
vFxW = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
vFxN = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;
`;
const FRAG_PARS = /* glsl */`
varying vec3 vFxW;
varying vec3 vFxN;
uniform sampler2D uFxMacro;
uniform vec3 uFxTint;
uniform float uFxGrime;
uniform float uFxGround;
uniform vec3 uFxWindowCol;
uniform vec3 uFxIntMin[${MAX_INTERIORS}];
uniform vec3 uFxIntMax[${MAX_INTERIORS}];
uniform int uFxIntCount;
uniform float uFxIndoorAmb;
uniform vec3 uFxBulbPos[${MAX_BULBS}];
uniform int uFxBulbCount;
uniform vec3 uFxBulbCol;
uniform float uFxBulbRange;
float fxWin = 0.0;   // proximity to the street-facing (window) wall of the containing interior
float fxIndoor(vec3 p){
  float r = 0.;
  for (int i = 0; i < ${MAX_INTERIORS}; i++){
    if (i >= uFxIntCount) break;
    vec3 d = min(p - uFxIntMin[i], uFxIntMax[i] - p) + 0.12;
    float k = smoothstep(0.0, 0.1, min(min(d.x, d.y), d.z));
    if (k > r) {
      r = k;
      float sx = abs(uFxIntMin[i].x) < abs(uFxIntMax[i].x) ? uFxIntMin[i].x : uFxIntMax[i].x;
      fxWin = exp(-abs(p.x - sx) / 3.2);
    }
  }
  return r;
}
`;
const FRAG_MAP = /* glsl */`
#ifdef USE_MAP
  vec4 fxTex = texture2D( map, vMapUv );
  vec3 fxAlb = fxTex.rgb * mix(vec3(1.0), uFxTint, fxTex.a);
#else
  vec3 fxAlb = uFxTint;
#endif
  vec3 fxNW = normalize(vFxN);
  vec2 fxMuv = abs(fxNW.y) > 0.6 ? vFxW.xz : vec2(vFxW.x + vFxW.z, vFxW.y);
  vec4 fxM = texture2D(uFxMacro, fxMuv * (1.0 / 23.0));
  vec4 fxM2 = texture2D(uFxMacro, fxMuv * (1.0 / 6.7) + 0.37);
  float fxVar = (fxM.r - 0.5) * 1.3 + (fxM2.g - 0.5) * 0.7;
  fxAlb *= 1.0 + fxVar * 0.24 * uFxGrime;
  float fxWall = 1.0 - smoothstep(0.35, 0.7, abs(fxNW.y));
  float fxGround = (1.0 - smoothstep(0.0, 0.35 + 1.5 * fxM2.b, vFxW.y - 0.12)) * fxWall;
  float fxG = clamp(fxGround * (0.65 + 0.5 * fxM2.r) + smoothstep(0.6, 0.85, fxM.b) * 0.3, 0.0, 1.0) * uFxGrime;
  fxAlb = mix(fxAlb, fxAlb * vec3(0.52, 0.47, 0.41), fxG);
  float fxWet = 0.0;
  if (uFxGround > 0.5 && uFxGround < 1.5) {
    // road: large-scale patch breakup, world-space tyre tracks along the lanes, oil drips mid-lane
    vec4 fxR = texture2D(uFxMacro, vFxW.xz * vec2(1.0 / 41.0, 1.0 / 97.0) + 0.21);
    fxAlb *= 0.84 + 0.32 * fxR.r;
    fxAlb = mix(fxAlb, fxAlb * vec3(1.12, 1.08, 1.0), smoothstep(0.55, 0.75, fxR.g) * 0.5);
    float lx = abs(vFxW.x);
    float trk = exp(-pow((lx - 1.25) / 0.22, 2.0)) + exp(-pow((lx - 3.05) / 0.22, 2.0));
    trk *= 0.55 + 0.45 * texture2D(uFxMacro, vec2(vFxW.x * 0.2, vFxW.z * 0.013)).b;
    fxAlb *= 1.0 - 0.28 * trk;
    float oilLane = exp(-pow((lx - 2.15) / 0.35, 2.0));
    float oil = smoothstep(0.58, 0.72, texture2D(uFxMacro, vFxW.xz * vec2(0.09, 0.05) + 0.6).a) * oilLane;
    fxAlb *= 1.0 - 0.45 * oil;
    fxWet = oil * 0.4 + trk * 0.12 + (fxR.g - 0.5) * 0.15;
  } else if (uFxGround > 1.5) {
    // cobbles: foot-polished, evening-damp sheen patches that catch sky + lantern light
    vec4 fxC = texture2D(uFxMacro, vFxW.xz * (1.0 / 13.0) + 0.61);
    fxAlb *= 0.92 + 0.16 * fxC.g;
    fxWet = smoothstep(0.42, 0.75, fxC.r) * 0.5;
  }
  // wet / oily patches on upward-facing ground: darker albedo, near-mirror roughness -> reflects sky/IBL
  float fxUp = smoothstep(0.75, 0.95, fxNW.y) * step(0.3, uFxGrime) * step(vFxW.y, 0.4);
  vec4 fxP = texture2D(uFxMacro, vFxW.xz * (1.0 / 17.0) + 0.43);
  float fxPud = smoothstep(0.66, 0.70, fxP.r * 0.7 + fxM2.b * 0.3) * fxUp;
  fxAlb *= 1.0 - 0.35 * fxPud;
  fxWet = max(fxWet, fxPud * 0.85);
  diffuseColor.rgb *= fxAlb;
`;
const FRAG_ROUGH = /* glsl */`
  roughnessFactor = clamp(roughnessFactor + fxG * 0.08 + (fxM2.g - 0.5) * 0.12 * uFxGrime - fxWet, 0.03, 1.0);
`;
const FRAG_LIGHT = /* glsl */`
  {
    float fxIn = fxIndoor(vFxW);
    if (fxIn > 0.0) {
      float fxK = mix(1.0, uFxIndoorAmb, fxIn);
      irradiance *= fxK; iblIrradiance *= fxK; radiance *= fxK;
      // warm bounce spilling in from sunlit street through windows/doors (no shadows), plus a small room floor
      irradiance += uFxWindowCol * fxIn * (0.25 + 1.6 * fxWin);
      for (int i = 0; i < ${MAX_BULBS}; i++){
        if (i >= uFxBulbCount) break;
        vec3 L = uFxBulbPos[i] - geometryPosition; float d = length(L);
        if (d < uFxBulbRange) {
          float fall = pow(clamp(1.0 - pow(d / uFxBulbRange, 4.0), 0.0, 1.0), 2.0) / max(d * d, 0.05) * fxIn;
          IncidentLight bl; bl.direction = L / d; bl.color = uFxBulbCol * fall; bl.visible = true;
          RE_Direct(bl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
          irradiance += uFxBulbCol * fall * 0.25;   // cheap bounce fill
        }
      }
    }
  }
`;
const FRAG_GLASS = /* glsl */`
  {
    vec3 fxSpec = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
    float fxDirt = 0.0;
  #ifdef USE_MAP
    fxDirt = fxTex.a;
  #endif
    diffuseColor.a = clamp(diffuseColor.a + dot(fxSpec, vec3(0.3, 0.59, 0.11)) * 1.4 + fxDirt * 0.45, 0.0, 0.97);
  }
`;

function inject(shader, mat) {
  const u = mat.userData.fxUniforms;
  Object.assign(shader.uniforms, FX, u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + VERT_PARS)
    .replace('#include <fog_vertex>', '#include <fog_vertex>\n' + VERT_MAIN);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
    .replace('#include <map_fragment>', FRAG_MAP)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH)
    .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + FRAG_LIGHT);
  if (mat.userData.fxGlass) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', FRAG_GLASS + '#include <opaque_fragment>');
}

export class Materials {
  constructor(game) {
    this.game = game;
    this.cache = new Map();
    this.textures = new Map();   // "name#variant" -> baked set
    const q = game.perf?.quality ?? game.params?.get?.('quality') ?? 'high';
    const p = game.params;
    // ?texres=0.5 overrides texture resolution scale (useful for very slow software rasterisers)
    const resScale = p?.has?.('texres') ? Number(p.get('texres')) : (q === 'low' ? 0.5 : q === 'medium' ? 0.75 : 1);
    // ultra: hero surfaces (most screen area) at 2048^2, everything else as high
    this.heroScale = q === 'ultra' && !p?.has?.('texres') ? 2 : 1;
    this.gen = new TexGen(game.renderer, { resScale, anisotropy: q === 'low' ? 4 : q === 'medium' ? 8 : 16, seed: Number(p?.get?.('seed') ?? 1337) });
    this.genLog = [];
    const macro = this._bake('__macro', 0);
    macro.map.anisotropy = 1;
    FX.uFxMacro.value = macro.map;
  }

  _bake(name, variant) {
    const key = name + '#' + variant;
    let t = this.textures.get(key);
    if (!t) {
      t = this.gen.bake(name, variant, HERO.has(name) ? this.heroScale : 1);
      const rep = 1 / t.size;
      for (const tx of [t.map, t.normalMap, t.ormMap]) tx.repeat.set(rep, rep);
      this.textures.set(key, t);
      this.genLog.push({ name, variant, res: t.res, ms: +t.ms.toFixed(1) });
    }
    return t;
  }

  /** opts: { color?: hex (tint, sRGB), variant?: number } */
  get(name, opts = {}) {
    if (!GENERATORS[name] || name.startsWith('__')) name = MATERIAL_NAMES.includes(name) ? name : 'concrete';
    const nv = VARIANT_GENS[name] ?? 1;
    const variant = Math.abs(Math.floor(opts.variant ?? 0)) % nv;
    const key = `${name}|${opts.color ?? ''}|${variant}`;
    const hit = this.cache.get(key);
    if (hit) return hit;

    const t = this._bake(name, variant);
    const knob = KNOBS[name] ?? { n: 1, g: 1 };
    const tintHex = opts.color ?? DEFAULT_TINT[name] ?? 0xffffff;
    let m;
    if (name === 'glass') {
      m = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0.32, 0.38, 0.37), map: t.map, roughnessMap: t.ormMap, roughness: 1, metalness: 0,
        transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 1.6, side: THREE.DoubleSide,
      });
      m.userData.fxGlass = true;
    } else {
      m = new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, roughnessMap: t.ormMap, metalnessMap: t.ormMap, aoMap: t.ormMap,
        roughness: 1, metalness: 1, aoMapIntensity: 1, envMapIntensity: knob.e ?? 1,
      });
      m.normalScale.set(knob.n, knob.n);
    }
    m.name = `fx:${name}${variant ? '#' + variant : ''}${opts.color != null ? ':' + opts.color.toString(16) : ''}`;
    m.userData.fxUniforms = {
      uFxTint: { value: new THREE.Color().setHex(tintHex) },
      uFxGrime: { value: knob.g },
      uFxGround: { value: name === 'asphalt' ? 1 : name === 'cobble' ? 2 : 0 },
    };
    m.onBeforeCompile = (shader) => inject(shader, m);
    m.customProgramCacheKey = () => (m.userData.fxGlass ? 'fx-glass-v1' : 'fx-std-v1');
    m.userData.surface = SURFACE[name];
    m.userData.fxKey = `${name}#${variant}`;
    this._applyScan(m);
    this.cache.set(key, m);
    return m;
  }

  surfaceOf(name) { return SURFACE[name] ?? 'concrete'; }

  /** All baked texture sets, for tests/debug */
  stats() {
    let bytes = 0;
    for (const t of this.textures.values()) bytes += t.res * t.res * 4 * 3 * 1.333;
    return { materials: this.cache.size, textureSets: this.textures.size, genMs: +this.gen.totalMs.toFixed(1), approxMB: +(bytes / 1048576).toFixed(1), log: this.genLog };
  }

  /**
   * Swap in photo-scanned CC0 texture sets (Poly Haven) for the surfaces listed in public/textures/manifest.json.
   * Materials created earlier (the map builds before ready()) are updated in place; any set that fails to load keeps
   * its procedural bake. Disable with ?noscan.
   */
  async loadScanned() {
    const p = this.game.params;
    // Low quality (phones): skip ~7.6 MB of scanned textures; procedural bakes already cover every surface.
    if (p?.has?.('noscan') || this.game.perf?.quality === 'low') return;
    const base = (path) => new URL(path, document.baseURI).href;
    let manifest;
    try { manifest = await (await fetch(base('textures/manifest.json'))).json(); } catch (e) { console.warn('[fx] no scanned textures:', e?.message ?? e); return; }
    const q = this.game.perf?.quality ?? 'high';
    const loader = new THREE.TextureLoader();
    const aniso = Math.min(8, this.game.renderer.capabilities.getMaxAnisotropy?.() ?? 8);
    this.scanned = new Map();
    const t0 = performance.now();
    await Promise.all(Object.entries(manifest).map(async ([key, e]) => {
      const [name, v] = key.split('#'); const variant = Number(v ?? 0);
      const res = q === 'ultra' && e.res.includes('2k') ? '2k' : '1k';
      const stem = `textures/${name}${variant ? '_v' + variant : ''}_${res}_`;
      try {
        const [map, nor, arm] = await Promise.all(['diff', 'nor', 'arm'].map((t) => loader.loadAsync(base(stem + t + '.webp'))));
        map.colorSpace = THREE.SRGBColorSpace;
        for (const tx of [map, nor, arm]) { tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.anisotropy = aniso; tx.repeat.set(1 / e.size_m, 1 / e.size_m); }
        this.scanned.set(`${name}#${variant}`, { map, normalMap: nor, ormMap: arm, res });
      } catch (err) { console.warn(`[fx] scanned texture ${key} failed, keeping procedural`, err?.message ?? err); }
    }));
    for (const m of this.cache.values()) this._applyScan(m);
    console.info(`[fx] scanned textures: ${this.scanned.size} sets in ${(performance.now() - t0).toFixed(0)} ms`);
  }

  _applyScan(m) {
    const s = this.scanned?.get(m.userData.fxKey);
    if (!s || m.userData.fxGlass) return;
    m.map = s.map; m.normalMap = s.normalMap; m.roughnessMap = s.ormMap; m.metalnessMap = s.ormMap; m.aoMap = s.ormMap;
    m.userData.scanned = true; m.needsUpdate = true;
  }

  async ready() {
    await this.loadScanned();
    this.gen.disposeTemps();
    if (!this._logged) { this._logged = true; console.info(`[fx] materials: ${this.textures.size} texture sets baked in ${this.gen.totalMs.toFixed(0)} ms`); }
  }
}
