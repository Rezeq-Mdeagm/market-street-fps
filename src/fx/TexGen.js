import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { GLSL_LIB, GENERATORS } from './matlib.glsl.js';

const VERT = /* glsl */`
out vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Pass 2: height -> tangent-space normal, cavity AO from height, final albedo (linear) + ORM packing.
const FINAL_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tA; uniform sampler2D tD;
uniform vec2 uTexel; uniform float uK; uniform float uCavity; uniform float uLinear;
in vec2 vUv;
layout(location = 0) out vec4 oAlb;
layout(location = 1) out vec4 oNrm;
layout(location = 2) out vec4 oOrm;
float H(vec2 o){ return texture(tD, vUv + o * uTexel).a; }
void main(){
  vec4 a = texture(tA, vUv); vec4 d = texture(tD, vUv);
  // Sobel gradient (wrapping sampler keeps it seamless)
  float tl = H(vec2(-1, 1)), t = H(vec2(0, 1)), tr = H(vec2(1, 1));
  float l = H(vec2(-1, 0)), r = H(vec2(1, 0));
  float bl = H(vec2(-1, -1)), b = H(vec2(0, -1)), br = H(vec2(1, -1));
  float dx = (tr + 2. * r + br) - (tl + 2. * l + bl);
  float dy = (tl + 2. * t + tr) - (bl + 2. * b + br);
  vec3 n = normalize(vec3(-dx * uK * .25, -dy * uK * .25, 1.0));
  // cavity: compare with a wider neighbourhood average
  float h = d.a, avg = 0.;
  for (int i = 0; i < 8; i++){ float an = float(i) * .785398; vec2 o = vec2(cos(an), sin(an));
    avg += H(o * 3.) + H(o * 9.); }
  avg /= 16.;
  float cav = clamp(1. - max(avg - h, 0.) * uCavity, .35, 1.);
  vec3 alb = uLinear > .5 ? a.rgb : pow(max(a.rgb, 0.), vec3(2.2));
  float rough = d.g;
  if (uLinear < .5) {
    // physically plausible albedo: slightly desaturated, kept inside real-world range (~0.03..0.75 linear)
    float l = dot(alb, vec3(.2126, .7152, .0722));
    alb = mix(vec3(l), alb, .86);
    alb = clamp(alb, vec3(.025), vec3(.75));
    // height-based dust/dirt settling into crevices (cavity) + dusty roughness there
    float crev = clamp((1. - cav) * 1.6, 0., 1.);
    alb = mix(alb, alb * vec3(.62, .56, .48) + vec3(.012, .010, .008), crev * .55);
    rough = mix(rough, max(rough, .9), crev * .6);
    // micro roughness breakup (high frequency, wraps with the tile)
    vec2 q = floor(vUv / uTexel);
    float h1 = fract(sin(dot(mod(q, 1. / uTexel), vec2(12.9898, 78.233))) * 43758.5453);
    rough = clamp(rough + (h1 - .5) * .07, .02, 1.);
  }
  alb *= mix(1., cav, .3);
  oAlb = vec4(alb, a.a);
  oNrm = vec4(n * .5 + .5, 1.);
  oOrm = vec4(clamp(d.r * cav, 0., 1.), clamp(rough, .02, 1.), clamp(d.b, 0., 1.), 1.);
}`;

/**
 * GPU procedural texture baker. bake(name) -> { map, normalMap, ormMap, size, res, ms } (textures are owned by a
 * per-material MRT render target that is kept alive; mipmapped, anisotropic, RepeatWrapping).
 */
export class TexGen {
  constructor(renderer, { resScale = 1, anisotropy = 8, seed = 1 } = {}) {
    this.r = renderer; this.resScale = resScale; this.seed = seed;
    this.aniso = Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy?.() ?? 1);
    this.quad = new FullScreenQuad(null);
    this.tmp = new Map();
    this.finalMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FINAL_FRAG,
      uniforms: { tA: { value: null }, tD: { value: null }, uTexel: { value: new THREE.Vector2() }, uK: { value: 1 },
        uCavity: { value: 1 }, uLinear: { value: 0 } },
      depthTest: false, depthWrite: false,
    });
    this.totalMs = 0;
  }

  _tmpTarget(res) {
    let t = this.tmp.get(res);
    if (!t) {
      t = new THREE.WebGLRenderTarget(res, res, { count: 2, type: THREE.HalfFloatType, depthBuffer: false,
        wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        generateMipmaps: false });
      for (const tx of t.textures) { tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.generateMipmaps = false; tx.minFilter = THREE.LinearFilter; }
      this.tmp.set(res, t);
    }
    return t;
  }

  bake(name, variant = 0, extraScale = 1) {
    const def = GENERATORS[name];
    if (!def) throw new Error('TexGen: unknown material ' + name);
    const t0 = performance.now();
    const res = Math.min(2048, Math.max(64, Math.round(def.res * this.resScale * extraScale)));
    const frag = GLSL_LIB + `
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oD;
void gen(vec2 uv, inout S s){ ${def.code} }
void main(){
  S s; s.alb = vec3(.5); s.h = .5; s.r = .8; s.ao = 1.; s.m = 0.; s.k = 0.;
  gen(vUv, s);
  oA = vec4(clamp(s.alb, 0., 1.), clamp(s.k, 0., 1.));
  oD = vec4(clamp(s.ao, 0., 1.), clamp(s.r, 0., 1.), clamp(s.m, 0., 1.), clamp(s.h, 0., 1.));
}`;
    const genMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false,
      uniforms: { uSeed: { value: (this.seed % 97) * 0.731 + name.length * 0.37 }, uP: { value: new THREE.Vector4(...(def.params ?? [0, 0, 0, 0])) },
        uVariant: { value: variant } },
    });
    const tmp = this._tmpTarget(res);
    const prevTarget = this.r.getRenderTarget();
    const prevAuto = this.r.autoClear;
    this.r.autoClear = false;
    this.quad.material = genMat;
    this.r.setRenderTarget(tmp); this.quad.render(this.r);

    const out = new THREE.WebGLRenderTarget(res, res, { count: 3, depthBuffer: false, type: THREE.UnsignedByteType,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    out.textures.forEach((tx, i) => {
      tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.generateMipmaps = true; tx.minFilter = THREE.LinearMipmapLinearFilter;
      tx.magFilter = THREE.LinearFilter; tx.anisotropy = this.aniso;
      tx.colorSpace = (i === 0 && !def.linear) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tx.name = `${name}:${['albedo', 'normal', 'orm'][i]}`;
    });
    const fm = this.finalMat.uniforms;
    fm.tA.value = tmp.textures[0]; fm.tD.value = tmp.textures[1];
    fm.uTexel.value.set(1 / res, 1 / res);
    // slope = dh * depth / texelSizeMetres ; Sobel sums 4 differences -> *0.25 in shader
    fm.uK.value = def.depth / (def.size / res) * 0.5;
    fm.uCavity.value = def.cavity; fm.uLinear.value = def.linear ? 1 : 0;
    this.quad.material = this.finalMat;
    this.r.setRenderTarget(out); this.quad.render(this.r);
    this.r.setRenderTarget(prevTarget);
    this.r.autoClear = prevAuto;
    genMat.dispose();
    const ms = performance.now() - t0;
    this.totalMs += ms;
    return { target: out, map: out.textures[0], normalMap: out.textures[1], ormMap: out.textures[2], size: def.size, res, ms };
  }

  disposeTemps() { for (const t of this.tmp.values()) t.dispose(); this.tmp.clear(); }
}
