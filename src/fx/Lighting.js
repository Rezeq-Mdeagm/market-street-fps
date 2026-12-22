import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'; // RGBELoader successor in r187
import { FX, MAX_INTERIORS, MAX_BULBS } from './shared.js';
import { makeRng } from '../core/rng.js';

// ---- Dusk / blue-hour setup. The sun has nearly set behind/right of the player spawn (looking -Z): a deep-orange
// raking key at ~10 degrees, blue-purple sky fill, and warm practicals (lanterns, signs, lit windows) carrying the
// street. Enemies stay readable via the cool hemisphere + camera fill, not via a bright sun.
const SUN_EL = THREE.MathUtils.degToRad(10);
const SUN_AZ = THREE.MathUtils.degToRad(42);     // from +Z toward +X
export const SUN_DIR = new THREE.Vector3(Math.sin(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), Math.cos(SUN_AZ) * Math.cos(SUN_EL)).normalize();
const SUN_COLOR = new THREE.Color(1.0, 0.40, 0.16);
const SUN_INTENSITY = 5.4;

const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;
const c3 = (c) => `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;

// Shared sky model (also used by fog so the horizon matches the haze exactly). Linear HDR.
const SKY_ZENITH = new THREE.Color(0.012, 0.030, 0.115);   // deep blue-purple
const SKY_HORIZON = new THREE.Color(0.16, 0.13, 0.26);     // mauve away from the sun
const SKY_HORIZON_SUN = new THREE.Color(0.85, 0.34, 0.14); // burnt-orange afterglow near the sun
const SKY_SUNGLOW = new THREE.Color(1.5, 0.55, 0.20);
const SKY_FN = /* glsl */`
vec3 fxSkyBase(vec3 rd){
  vec3 sunD = ${v3(SUN_DIR)};
  float h = max(rd.y, 0.0);
  float mu = max(dot(rd, sunD), 0.0);
  vec3 horizon = mix(${c3(SKY_HORIZON)}, ${c3(SKY_HORIZON_SUN)}, pow(mu, 2.5));
  vec3 col = mix(horizon, ${c3(SKY_ZENITH)}, pow(h, 0.38));
  // dusky haze band low on the horizon, warm only toward the afterglow
  col = mix(col, horizon * 1.08, exp(-h * 11.0) * 0.65);
  // mie glow around the setting sun
  col += ${c3(SKY_SUNGLOW)} * (pow(mu, 5.0) * 0.55 + pow(mu, 40.0) * 1.3 + pow(mu, 300.0) * 2.0) * (0.45 + 0.55 * exp(-h * 3.5));
  return col;
}
`;

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p;
}`;
const SKY_FRAG = /* glsl */`
uniform float uEnv;
uniform float uTime;
varying vec3 vDir;
${SKY_FN}
float sh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(sh(i), sh(i + vec2(1, 0)), u.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), u.x), u.y); }
float sfbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * sn(p); p = p * 2.03 + 7.7; a *= .5; } return s; }
void main(){
  vec3 rd = normalize(vDir);
  vec3 sunD = ${v3(SUN_DIR)};
  vec3 col = fxSkyBase(rd);
  float mu = dot(rd, sunD);
  if (rd.y > 0.0) {
    // high thin cirrus/alto-cumulus on a plane, lit warm from the sun side
    vec2 cp = rd.xz / (rd.y + 0.12) * 1.6 + vec2(uTime * 0.004, 0.0);
    float c = sfbm(cp * vec2(1.0, 2.2));
    c = smoothstep(0.52, 0.85, c) * smoothstep(0.0, 0.25, rd.y);
    vec3 cc = mix(vec3(0.10, 0.09, 0.20), vec3(1.25, 0.52, 0.30), pow(max(mu, 0.0), 4.0));
    col = mix(col, cc * (0.75 + 0.35 * rd.y), c * 0.72);
  }
  // first stars in the blue zenith (procedural sky / low tier; the HDRI carries its own)
  if (rd.y > 0.12 && uEnv < 0.5) {
    vec3 sp = floor(rd * 220.0);
    float star = step(0.9985, sh(sp.xy + sp.z * 17.0));
    col += vec3(0.75, 0.82, 1.0) * star * smoothstep(0.12, 0.55, rd.y) * (1.0 - pow(max(mu, 0.0), 3.0)) * 0.55;
  }
  // sun disc (HDR for bloom) — clamped in env bake
  float disc = smoothstep(0.99975, 0.99988, mu);
  col += vec3(40.0, 26.0, 14.0) * disc * (uEnv > 0.5 ? 0.05 : 1.0);
  // below horizon: warm sunlit-ground bounce for the IBL bake, hazy ground colour for the visible sky
  if (rd.y < 0.0) {
    vec3 ground = uEnv > 0.5 ? vec3(0.16, 0.13, 0.14) : ${c3(SKY_HORIZON)} * 0.75;
    col = mix(col, ground, smoothstep(0.0, -0.08, rd.y));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/** Exponential height fog with sun in-scattering, replacing three's fog chunks globally (shared by all materials). */
function installFog() {
  const C = THREE.ShaderChunk;
  if (C.fog_fragment.includes('fxFog')) return;
  C.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogWorldPos;\n#endif\n`;
  C.fog_vertex = `#ifdef USE_FOG\n vFogDepth = - mvPosition.z;\n vFogWorldPos = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);\n#endif\n`;
  C.fog_pars_fragment = `#ifdef USE_FOG
 uniform vec3 fogColor;
 varying float vFogDepth;
 varying vec3 vFogWorldPos;
 #ifdef FOG_EXP2
  uniform float fogDensity;
 #else
  uniform float fogNear;
  uniform float fogFar;
 #endif
 ${SKY_FN}
#endif
`;
  C.fog_fragment = `#ifdef USE_FOG
 // fxFog: distance haze + exponential height fog (Quilez), coloured by the sky model incl. sun glow
 vec3 fogRay = vFogWorldPos - cameraPosition;
 float fogDist = length(fogRay);
 vec3 fogDir = fogRay / max(fogDist, 1e-4);
 const float fogB = 0.09;          // height falloff (1/m)
 const float fogH = 0.011;         // height fog density at y=0 (dusk haze pooling in the street)
 float fogDy = fogDir.y * fogDist * fogB;
 float fogHeight = fogH * exp(-fogB * cameraPosition.y) * fogDist * (abs(fogDy) > 1e-3 ? (1.0 - exp(-fogDy)) / fogDy : 1.0);
 #ifdef FOG_EXP2
  float fogFactor = 1.0 - exp(-(fogDensity * fogDist + fogHeight));
 #else
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
 #endif
 vec3 fogCol = fxSkyBase(vec3(fogDir.x, max(fogDir.y, 0.0) * 0.35 + 0.02, fogDir.z)) * 0.92;
 gl_FragColor.rgb = mix(gl_FragColor.rgb, fogCol, clamp(fogFactor, 0.0, 0.90));
#endif
`;
}

export class Lighting {
  constructor(game) {
    this.game = game;
    const { scene, renderer } = game;
    installFog();
    renderer.shadowMap.type = THREE.PCFShadowMap;   // PCFSoft is removed in r18x; PCF+radius uses Vogel/IGN soft taps
    this.sunDir = SUN_DIR.clone();
    this.rng = makeRng(Number(game.params?.get?.('seed') ?? 1337) + 101); // cosmetic only, keeps game.rng deterministic
    this.quality = game.perf?.quality ?? 'high';

    scene.fog = new THREE.FogExp2(SKY_HORIZON.clone(), 0.0042); // density used linearly by fxFog
    scene.background = null;

    // --- sun
    const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
    sun.castShadow = true;
    const ss = this.quality === 'low' ? 1024 : this.quality === 'ultra' ? 4096 : 2048;
    sun.shadow.mapSize.set(ss, ss);
    this.shadowHalf = 36;                               // half-extent of the ortho shadow box (m)
    const sc = sun.shadow.camera;
    sc.left = -this.shadowHalf; sc.right = this.shadowHalf; sc.top = this.shadowHalf; sc.bottom = -this.shadowHalf;
    sc.near = 1; sc.far = 220; sc.updateProjectionMatrix();
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.055; // grazing dusk sun: avoid acne on facades
    sun.shadow.radius = this.quality === 'low' ? 1 : this.quality === 'ultra' ? 2.6 : 2.2;   // in texels: ultra is crisper in metres
    scene.add(sun); scene.add(sun.target);
    this.sun = sun;
    this._center = new THREE.Vector3();
    this._lx = new THREE.Vector3(); this._ly = new THREE.Vector3();
    // light-space basis for texel snapping
    this._ly.set(0, 1, 0).sub(this._lx.copy(SUN_DIR).multiplyScalar(SUN_DIR.y)).normalize();
    this._lx.crossVectors(this._ly, SUN_DIR).normalize();

    // --- sky dome (drawn after opaque geometry so only visible pixels pay for it)
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
      uniforms: { uEnv: { value: 0 }, uTime: { value: 0 } }, fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), this.skyMat);
    this.sky.renderOrder = 1e6; this.sky.frustumCulled = false; this.sky.name = 'fx:sky';
    scene.add(this.sky);

    // --- IBL from the same sky (ground bounce baked below the horizon)
    const envScene = new THREE.Scene();
    const envMat = this.skyMat.clone(); envMat.uniforms.uEnv.value = 1; envMat.uniforms.uTime.value = 0;
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), envMat));
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = pmrem.fromScene(envScene, 0, 0.1, 200, { size: 128 });
    pmrem.dispose(); envMat.dispose();
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.72;
    // shade fill: sky/ground hemisphere (+ ~30% indirect) and a weak camera-relative fill so dark albedo
    // (characters, first-person viewmodel) still reads in shadow. Neither casts shadows.
    this.hemi = new THREE.HemisphereLight(0x5f74c4, 0x4a382c, 1.30); // blue-hour sky fill / warm ground bounce
    scene.add(this.hemi);
    this.camFill = new THREE.DirectionalLight(0x9db4e8, 0.80); // cool fill keeps enemies/viewmodel readable at dusk
    this.camFill.castShadow = false;
    scene.add(this.camFill); scene.add(this.camFill.target);

    // --- pooled dynamic lights for muzzle flashes / explosions (fixed count => no shader recompiles)
    this.vmPeak = 3.0;
    this.vmOffset = [0.6, 0.05, 0.12];   // ahead/right/up of the eye, kept away from the arm geometry
    this.flashes = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffb066, 0, 10, 2);
      l.castShadow = false; l.userData = { t: 0, dur: 0.05, peak: 0, age: 0 };
      scene.add(l); this.flashes.push(l);
    }
    this._flashIdx = 0;
    // one of the 4 pooled lights is reserved for the first-person viewmodel: placed beside the (scaled, camera-near)
    // gun with a 0.8 m cutoff, so it lights only the gun and hands for ~2 frames.
    this.vmLight = this.flashes.pop();
    this.vmLight.distance = 1.4; this.vmLight.decay = 1;   // soft linear-ish falloff: no hot spot on the sleeve
    this._vmT = 0; this._vmDur = 0.045;
    this._right = new THREE.Vector3(); this._fwd = new THREE.Vector3(); this._up = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    game.events.on('weapon:fire', (e) => this._onFire(e));
    game.events.on('fx:explosion', (e) => this.flash(e.pos, 520, 0.4, 22, 0xffa04a, true));
    game.events.on('game:ready', () => this.setupWorld());
    this.bulbs = [];
  }

  /** Muzzle flash light: 50 ms-ish decaying point light. */
  _onFire(e) {
    if (!e?.pos || e.suppressed) return;
    const p = this._tmp.copy(e.pos);
    const player = e.ownerTag === 'player';
    // player flash sits just past the muzzle so it rakes the gun body and hands for the first 1-2 frames
    if (e.dir) p.addScaledVector(e.dir, player ? 0.22 : 0.35);
    if (player) p.y += 0.12;
    // cull enemy flashes far from camera
    if (!player && p.distanceToSquared(this.game.camera.position) > 60 * 60) return;
    if (player) this._vmT = this._vmDur;
    this.flash(p, player ? 42 : 22, player ? 0.05 + this.rng() * 0.015 : 0.045 + this.rng() * 0.02, player ? 9 : 8, 0xffb36b, player);
  }

  /**
   * Real photographed dusk sky (Poly Haven CC0, qwantani_dusk_1_puresky) for background + image-based lighting.
   * The HDRI's own sun (brightest upper-hemisphere texel) is rotated about Y to line up with the shadow-casting
   * SUN_DIR. Keeps the procedural blue-hour sky if loading fails, on low quality, or with ?nohdri.
   */
  async loadSky() {
    const g = this.game, p = g.params;
    // Low quality (phones): skip the ~3.9 MB HDRI download + decode; the procedural dusk sky stays.
    if (p?.has?.('nohdri') || g.perf?.quality === 'low') return;
    try {
      const loader = new HDRLoader();
      loader.setDataType(THREE.FloatType); // float data so we can scan for the sun texel
      const tex = await loader.loadAsync(g.assets.url('hdri/qwantani_dusk_1_puresky_2k.hdr'));
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.LinearSRGBColorSpace;
      const { width: W, height: H, data } = tex.image;
      // brightest texel in the upper hemisphere, sampled on a coarse grid then refined locally
      let best = -1, bx = 0, by = 0;
      const lumAt = (x, y) => { const i = (y * W + x) * 4; return data[i] + data[i + 1] + data[i + 2]; };
      for (let y = 0; y < H >> 1; y += 4) for (let x = 0; x < W; x += 4) {
        const l = lumAt(x, y); if (l > best) { best = l; bx = x; by = y; }
      }
      for (let y = Math.max(0, by - 4); y < Math.min(H >> 1, by + 5); y++)
        for (let x = Math.max(0, bx - 4); x < Math.min(W, bx + 5); x++) {
          const l = lumAt(x, y); if (l > best) { best = l; bx = x; by = y; }
        }
      // equirect: u = atan(z, x)/2pi + 0.5 ; image row 0 = top (HDRLoader flipY)
      const phiH = ((bx + 0.5) / W - 0.5) * Math.PI * 2;
      const phiS = Math.atan2(SUN_DIR.z, SUN_DIR.x);
      const sign = Number(p?.get?.('hdrisign') ?? 1);
      const rot = sign * (phiH - phiS);
      this.hdriSun = { phi: phiH, elev: (0.5 - (by + 0.5) / H) * Math.PI, rot, peak: best };
      const pmrem = new THREE.PMREMGenerator(g.renderer);
      const scene = g.scene;
      scene.backgroundRotation.set(0, rot, 0); scene.environmentRotation.set(0, rot, 0);
      const envRT = pmrem.fromEquirectangular(tex);
      pmrem.dispose();
      this.envRT?.dispose?.(); this.envRT = envRT;
      scene.environment = envRT.texture;
      scene.environmentIntensity = Number(p?.get?.('envi') ?? 0.65);
      scene.background = tex;
      scene.backgroundIntensity = Number(p?.get?.('bgi') ?? 0.26); // dusk HDRI horizon is bright; keep the blue hour
      this.sky.visible = false;
      this.hdri = tex;
      console.info('[fx] dusk HDRI sky loaded', this.hdriSun);
    } catch (e) { console.warn('[fx] dusk HDRI sky failed, keeping procedural sky', e?.message ?? e); }
  }

  flash(pos, intensity, dur, dist = 10, color = 0xffb066, priority = false) {
    // pick an idle light, else the oldest; never steal an explosion from a muzzle flash unless priority
    let best = null, bestAge = -1;
    for (const l of this.flashes) {
      const u = l.userData;
      if (u.t <= 0) { best = l; break; }
      if (u.explosion && !priority) continue;
      if (u.age > bestAge) { bestAge = u.age; best = l; }
    }
    if (!best) return;
    best.position.copy(pos);
    best.color.setHex(color);
    best.distance = dist;
    const u = best.userData; u.t = dur; u.dur = dur; u.peak = intensity; u.age = 0; u.explosion = intensity > 200;
    best.intensity = intensity;
  }

  /** Called once the map exists: interiors for indirect-light attenuation and practical bulbs. */
  setupWorld() {
    const w = this.game.world;
    const ints = (w?.interiors ?? []).slice(0, MAX_INTERIORS);
    ints.forEach((b, i) => { FX.uFxIntMin.value[i].copy(b.min); FX.uFxIntMax.value[i].copy(b.max); });
    FX.uFxIntCount.value = ints.length;
    // one warm bulb per interior (largest first), merged into 2 draw calls
    const sorted = ints.map((b) => ({ b, v: (b.max.x - b.min.x) * (b.max.z - b.min.z) })).sort((a, c) => c.v - a.v).slice(0, MAX_BULBS);
    this.bulbs = [];
    const bulbGeos = [], cordGeos = [];
    const m = new THREE.Matrix4();
    for (const { b } of sorted) {
      const c = b.getCenter(new THREE.Vector3());
      const p = new THREE.Vector3(c.x + (this.rng() - 0.5) * 0.6, Math.min(b.max.y - 0.45, b.min.y + 2.6), c.z);
      this.bulbs.push(p);
      const bg = new THREE.SphereGeometry(0.055, 10, 8); bg.scale(1, 1.25, 1); bg.applyMatrix4(m.makeTranslation(p.x, p.y, p.z)); bulbGeos.push(bg);
      const cordLen = Math.max(0.05, b.max.y - p.y);
      const cg = new THREE.CylinderGeometry(0.006, 0.006, cordLen, 4); cg.applyMatrix4(m.makeTranslation(p.x, p.y + cordLen / 2, p.z)); cordGeos.push(cg);
      const sg = new THREE.CylinderGeometry(0.02, 0.03, 0.05, 8); sg.applyMatrix4(m.makeTranslation(p.x, p.y + 0.07, p.z)); cordGeos.push(sg);
    }
    FX.uFxBulbCount.value = this.bulbs.length;
    if (this.bulbs.length) {
      const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(13, 7.5, 3.4) });
      const bulbMesh = new THREE.Mesh(mergeGeometries(bulbGeos), bulbMat);
      const cordMesh = new THREE.Mesh(mergeGeometries(cordGeos), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 }));
      bulbMesh.name = 'fx:bulbs'; cordMesh.name = 'fx:cords';
      for (const mm of [bulbMesh, cordMesh]) { mm.matrixAutoUpdate = false; this.game.scene.add(mm); }
    }
  }

  setQuality(q) {
    this.quality = q;
    const ss = q === 'low' ? 1024 : q === 'ultra' ? 4096 : 2048;
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== ss) { sh.mapSize.set(ss, ss); sh.map?.dispose(); sh.map = null; }
    sh.radius = q === 'low' ? 1 : q === 'ultra' ? 2.6 : 2.2;
  }

  update(dt) {
    this.skyMat.uniforms.uTime.value += dt;
    if (this._vmT > 0) { this._vmT -= dt; const k = Math.max(0, this._vmT / this._vmDur); this.vmLight.intensity = this.vmPeak * Math.sqrt(k); }
    else this.vmLight.intensity = 0;
    for (const l of this.flashes) {
      const u = l.userData;
      if (u.t > 0) {
        u.t -= dt; u.age += dt;
        const k = Math.max(0, u.t / u.dur);
        l.intensity = u.peak * Math.pow(k, 1.3);
        if (u.t <= 0) { l.intensity = 0; u.explosion = false; }
      }
    }
  }

  /** Camera-dependent work right before rendering (shadow frustum follow + texel snapping, view-space bulbs, sky). */
  preRender(camera) {
    camera.updateMatrixWorld();
    const sm = this.game.renderer.shadowMap;
    this._shadowFrame = (this._shadowFrame ?? 0) + 1;
    const every = this.quality === 'low' ? 3 : this.quality === 'medium' ? 2 : 1;
    sm.autoUpdate = false;
    sm.needsUpdate = every === 1 || this._shadowFrame % every === 0;
    const cp = camera.position;
    // centre the shadow box ahead of the camera along its view direction (xz)
    camera.getWorldDirection(this._tmp);
    this._tmp.y = 0; if (this._tmp.lengthSq() < 1e-4) this._tmp.set(0, 0, -1); this._tmp.normalize();
    const ahead = this.shadowHalf * 0.55;
    const cx = cp.x + this._tmp.x * ahead, cz = cp.z + this._tmp.z * ahead, cy = 0;
    // snap to shadow texels in light space to avoid shimmering
    const texel = (2 * this.shadowHalf) / this.sun.shadow.mapSize.x;
    this._center.set(cx, cy, cz);
    const a = Math.round(this._center.dot(this._lx) / texel) * texel;
    const b = Math.round(this._center.dot(this._ly) / texel) * texel;
    const d = this._center.dot(SUN_DIR);
    this._center.set(0, 0, 0).addScaledVector(this._lx, a).addScaledVector(this._ly, b).addScaledVector(SUN_DIR, d);
    this.sun.target.position.copy(this._center);
    this.sun.position.copy(this._center).addScaledVector(SUN_DIR, 110);
    this.sun.target.updateMatrixWorld();
    this.sky.position.copy(cp);
    // viewmodel flash light rides with the camera, just ahead/left of the scaled gun's muzzle
    if (this._vmT > 0) {
      const q = camera.quaternion;
      this._fwd.set(0, 0, -1).applyQuaternion(q); this._right.set(1, 0, 0).applyQuaternion(q); this._up.set(0, 1, 0).applyQuaternion(q);
      this.vmLight.position.copy(cp).addScaledVector(this._fwd, this.vmOffset[0]).addScaledVector(this._right, this.vmOffset[1]).addScaledVector(this._up, this.vmOffset[2]);
      if (this.vmLight.intensity === 0) this.vmLight.intensity = this.vmPeak;
    }
    // camera fill from above-left-behind the viewer
    this._tmp.set(-0.6, 0.9, 0.5).applyQuaternion(camera.quaternion);
    this.camFill.position.copy(cp).add(this._tmp);
    this.camFill.target.position.copy(cp);
    this.camFill.target.updateMatrixWorld();
    // bulbs -> view space
    const vm = camera.matrixWorldInverse;
    for (let i = 0; i < this.bulbs.length; i++) FX.uFxBulbPos.value[i].copy(this.bulbs[i]).applyMatrix4(vm);
  }
}
