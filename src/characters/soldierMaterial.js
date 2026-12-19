import * as THREE from 'three';

// One shared PBR material per uniform scheme. Everything on a soldier (skin, fabric, gear, helmet, boots) is one
// skinned mesh using vertex colour + a per-vertex `aMat` attribute:
//   aMat.x = camo weight (procedural camo pattern from bind-space position)
//   aMat.y = base roughness
//   aMat.z = fabric detail strength (weave + creases: albedo + bump + roughness variation)
// -> 1 draw call (+1 shadow) per soldier.

export const SCHEMES = [
  { // 0: desert multicam-ish
    name: 'desert', camo: [0xa08c6c, 0x86744f, 0x6c5e43, 0xbcab88], camoScale: 15,
    gear: 0x7a6748, gear2: 0x6b5a3f, helmet: 0x8c7856, glove: 0x6d5e46, boot: 0x8a7353, sole: 0x2c2620, belt: 0x5e5038,
    balaclava: 0x6f6350, strap: 0x5a4c36,
  },
  { // 1: olive / woodland
    name: 'olive', camo: [0x535939, 0x40462d, 0x686849, 0x30311f], camoScale: 13,
    gear: 0x4b5035, gear2: 0x3f4430, helmet: 0x4a5034, glove: 0x3d3b31, boot: 0x3b3328, sole: 0x1d1b18, belt: 0x3b3d2c,
    balaclava: 0x4b4c3d, strap: 0x3a3e2b,
  },
  { // 2: black ops
    name: 'blackops', camo: [0x3c3f44, 0x2f3236, 0x4a4d52, 0x25272b], camoScale: 14,
    gear: 0x35383c, gear2: 0x2a2c30, helmet: 0x3a3d41, glove: 0x2a2b2e, boot: 0x2a2a2b, sole: 0x111111, belt: 0x1e1f21,
    balaclava: 0x3a3b3e, strap: 0x26282b,
  },
];

const NOISE = /* glsl */`
float h_hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float h_noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h_hash(i + vec3(0,0,0)), h_hash(i + vec3(1,0,0)), f.x), mix(h_hash(i + vec3(0,1,0)), h_hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h_hash(i + vec3(0,0,1)), h_hash(i + vec3(1,0,1)), f.x), mix(h_hash(i + vec3(0,1,1)), h_hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
const mat3 h_rot = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float h_fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * h_noise(p); p = h_rot * p * 2.03 + 13.1; a *= 0.5; } return s / 0.9375; }
`;

const cache = new WeakMap();

export function soldierMaterial(game, schemeIndex, ultra = false) {
  let m = cache.get(game);
  if (!m) {
    m = new Map(); cache.set(game, m);
    // Safety net: if any shader fails to compile/link on this GPU, drop the custom soldier shader so enemies
    // can never become invisible (vertex colours + standard PBR still read fine).
    game.events?.on?.('render:shaderError', () => {
      for (const mat of m.values()) { mat.onBeforeCompile = () => {}; mat.customProgramCacheKey = () => 'soldier-safe'; mat.vertexColors = false; mat.color.copy(mat.userData.fallbackColor); mat.needsUpdate = true; }
      console.warn('[soldier] custom shader unavailable on this GPU; using safe material');
    });
  }
  const key = (schemeIndex % SCHEMES.length) + (ultra ? 10 : 0);
  if (m.has(key)) return m.get(key);
  const sc = SCHEMES[key % 10];
  const mat = ultra
    ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0, sheen: 1.0, sheenRoughness: 0.6, sheenColor: new THREE.Color(0.22, 0.22, 0.2) })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 });
  mat.name = `soldier-${sc.name}`;
  mat.userData.fallbackColor = new THREE.Color(sc.camo[1]).lerp(new THREE.Color(sc.camo[0]), 0.5);
  const uniforms = {
    uCamo0: { value: new THREE.Color(sc.camo[0]) }, uCamo1: { value: new THREE.Color(sc.camo[1]) },
    uCamo2: { value: new THREE.Color(sc.camo[2]) }, uCamo3: { value: new THREE.Color(sc.camo[3]) },
    uCamoScale: { value: sc.camoScale },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aMat;
varying vec3 vMat;
varying vec3 vCP;
varying vec3 vRest; varying float vBone;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vMat = aMat; vRest = position;
#ifdef USE_SKINNING
vBone = skinIndex.x;
#else
vBone = -1.0;
#endif
#ifdef USE_SKINNING
vCP = position + vec3(skinIndex.x * 1.37, skinIndex.x * 0.71, skinIndex.x * 2.13);
#else
vCP = position;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uCamo0; uniform vec3 uCamo1; uniform vec3 uCamo2; uniform vec3 uCamo3; uniform float uCamoScale;
varying vec3 vMat;
varying vec3 vCP;
varying vec3 vRest; varying float vBone;
${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 cp = h_rot * (vCP * uCamoScale);
float cn1 = h_fbm(cp * 0.55);
float cn2 = h_fbm(cp * 1.05 + 7.3);
float cn3 = h_fbm(cp * 2.1 + 3.1);
float aa = clamp(fwidth(cn1) * 1.5, 0.02, 0.2);
vec3 camo = uCamo0;
camo = mix(camo, uCamo1, smoothstep(0.50 - aa, 0.50 + aa, cn1));
camo = mix(camo, uCamo2, smoothstep(0.57 - aa, 0.57 + aa, cn2) * (1.0 - smoothstep(0.60, 0.66, cn1)));
float branch = 1.0 - smoothstep(0.0, 0.035 + aa, abs(cn3 - 0.5));
camo = mix(camo, uCamo3, branch * smoothstep(0.45, 0.55, cn2) * 0.85);
camo = mix(camo, uCamo3 * 1.6 + 0.05, smoothstep(0.66 - aa, 0.66 + aa, cn3) * 0.35);
// fabric weave + creases (weave fades out once it would alias)
vec3 wp = vCP * 260.0;
float weaveFade = 1.0 - smoothstep(0.3, 1.0, fwidth(wp.y));
float weave = 0.5 + 0.25 * (sin(wp.x + wp.y * 0.7) + sin(wp.z * 1.1 - wp.y * 0.6)) * weaveFade;
float crease = h_fbm(vCP * vec3(9.0, 22.0, 9.0));
float fab = vMat.z;
// joint folds: compression wrinkles around elbows (1.16 m rest) and knees (0.50 m rest)
float bI = floor(vBone + 0.5);
float jy = (bI == 5.0 || bI == 6.0 || bI == 8.0 || bI == 9.0) ? 1.16 : (bI >= 11.0 && bI != 13.0 && bI != 16.0) ? 0.50 : -9.0;
float jd = vRest.y - jy;
float foldMask = exp(-abs(jd) * 22.0) * fab;
float folds = sin(jd * 140.0 + h_noise(vRest * 40.0) * 5.0 + vRest.x * 30.0) * foldMask;
// MOLLE / PALS webbing on load-bearing gear (gear pieces use fab in [0.6, 0.7))
float molle = step(0.6, fab) * (1.0 - step(0.7, fab));
float molleFade = 1.0 - smoothstep(0.15, 0.6, fwidth(vCP.y * 38.0));
float web = smoothstep(0.30, 0.42, abs(fract(vCP.y * 38.0) - 0.5)) * molle * molleFade;
float slot = 0.0;
diffuseColor.rgb *= mix(vec3(1.0), camo, vMat.x);
diffuseColor.rgb *= 1.0 + ((weave - 0.5) * 0.07 + (crease - 0.5) * 0.22) * fab;
diffuseColor.rgb *= (1.0 - web * 0.13) * (1.0 - max(0.0, -folds) * 0.12);
`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(abs(vMat.y) + (crease - 0.5) * 0.18 * fab - (1.0 - fab) * (cn3 - 0.5) * 0.08, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = vMat.y < 0.0 ? 0.85 : 0.0;`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_SHEEN
material.sheenColor *= clamp(vMat.z, 0.0, 1.0) * diffuseColor.rgb * 2.5;
#endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
// readability fill: soldiers must never crush to pure black in shade (sky bounce + soft rim)
{
  vec3 nW = normalize(normal);
  float up = nW.y * 0.5 + 0.5;
  float rim = pow(1.0 - clamp(dot(nW, normalize(vViewPosition)), 0.0, 1.0), 3.0);
  totalEmissiveRadiance += diffuseColor.rgb * (0.06 + 0.05 * up) + vec3(0.55, 0.62, 0.75) * rim * 0.05;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float hgt = (crease * 0.9 + weave * 0.06) * fab - web * 0.012 - slot * 0.008 + folds * 0.035;
  vec2 dH = vec2(dFdx(hgt), dFdy(hgt)) * 1.6;
  // NaN-safe: real GPUs return NaN for normalize(vec3(0)) (zero screen derivatives / degenerate fDet),
  // which made soldiers render invisible/black on hardware while SwiftShader tolerated it.
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  if (dot(dpx, dpx) > 1e-14 && dot(dpy, dpy) > 1e-14) {
    vec3 vSigmaX = normalize(dpx); vec3 vSigmaY = normalize(dpy);
    vec3 R1 = cross(vSigmaY, normal); vec3 R2 = cross(normal, vSigmaX);
    float fDet = dot(vSigmaX, R1);
    vec3 vGrad = (fDet < 0.0 ? -1.0 : 1.0) * (dH.x * R1 + dH.y * R2);
    vec3 nb = abs(fDet) * normal - vGrad * 0.6;
    if (dot(nb, nb) > 1e-12) normal = normalize(nb);
  }
}`);
  };
  mat.customProgramCacheKey = () => 'soldier-v7' + (ultra ? 'u' : '');
  m.set(key, mat);
  return mat;
}
