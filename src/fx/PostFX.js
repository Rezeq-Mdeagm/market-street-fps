import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';

const FS_VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fsMat = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms,
  depthTest: false, depthWrite: false, ...extra });
const halfRT = (w, h) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: THREE.HalfFloatType, depthBuffer: false,
  minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });

// ------------------------------------------------------------------------------------------------ SSAO (depth only)
const AO_FRAG = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uProjInv; uniform vec2 uProjScale; uniform vec2 uTexel;
uniform float uRadius; uniform float uIntensity; uniform float uFrame;
varying vec2 vUv;
vec3 vpos(vec2 uv){ float d = texture2D(tDepth, uv).x; vec4 c = uProjInv * vec4(uv * 2. - 1., d * 2. - 1., 1.); return c.xyz / c.w; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec3 P = vpos(vUv);
  float z = -P.z;
  if (z < 0.9 || z > 90.0) { gl_FragColor = vec4(1.0, z, 0., 1.); return; }
  vec3 px = vpos(vUv + vec2(uTexel.x, 0.)) - P, nx = P - vpos(vUv - vec2(uTexel.x, 0.));
  vec3 py = vpos(vUv + vec2(0., uTexel.y)) - P, ny = P - vpos(vUv - vec2(0., uTexel.y));
  vec3 dx = abs(px.z) < abs(nx.z) ? px : nx, dy = abs(py.z) < abs(ny.z) ? py : ny;
  vec3 Nc = cross(dx, dy); if (dot(Nc, Nc) < 1e-16) { gl_FragColor = vec4(1.0, z, 0., 1.); return; }
  vec3 N = normalize(Nc);  // NaN-safe on hardware GPUs
  vec2 ruv = uRadius * uProjScale * 0.5 / z;
  ruv = min(ruv, vec2(0.12));
  float rot = ign(gl_FragCoord.xy + uFrame * 5.588) * 6.2831;
  float occ = 0.;
  for (int i = 0; i < NS; i++){
    float fi = (float(i) + 0.5) / float(NS);
    float a = float(i) * 2.39996 + rot;
    vec2 o = vec2(cos(a), sin(a)) * ruv * sqrt(fi);
    vec3 v = vpos(vUv + o) - P;
    float vv = dot(v, v);
    float f = max(dot(v, N) - 0.015 * z * 0.04, 0.) / (vv + 0.02);
    occ += f * smoothstep(uRadius * 2.2, uRadius * 0.6, sqrt(vv));
  }
  float ao = clamp(1.0 - occ * uIntensity * 0.6 / float(NS), 0.0, 1.0);
  gl_FragColor = vec4(ao, z, 0., 1.);
}`;
const AO_BLUR = /* glsl */`
uniform sampler2D tAO; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec2 c = texture2D(tAO, vUv).xy; float s = 0., w = 0.;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++){
    vec2 t = texture2D(tAO, vUv + (vec2(x, y) + 0.5) * uTexel).xy;
    float k = 1.0 / (0.0001 + abs(t.y - c.y) * 4.0 / max(c.y, 0.5));
    k = min(k, 50.0);
    s += t.x * k; w += k;
  }
  gl_FragColor = vec4(s / w, c.y, 0., 1.);
}`;

class AOPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera; this.needsSwap = false; this.frame = 0; this.full = false; this._w = 1; this._h = 1;
    this.rtA = halfRT(1, 1); this.rtB = halfRT(1, 1);
    this.mat = fsMat(AO_FRAG, { tDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uProjScale: { value: new THREE.Vector2() },
      uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.55 }, uIntensity: { value: 1.0 }, uFrame: { value: 0 } });
    this.mat.defines = { NS: 10 };
    this.blur = fsMat(AO_BLUR, { tAO: { value: this.rtA.texture }, uTexel: { value: new THREE.Vector2() } });
    this.quad = new FullScreenQuad(this.mat);
  }
  get texture() { return this.rtB.texture; }
  /** ultra: full-resolution AO with 16 samples (no upsampling halos); otherwise half-res, 10 samples */
  setMode(full) {
    if (this.full === full) return;
    this.full = full; this.mat.defines.NS = full ? 16 : 10; this.mat.needsUpdate = true; this.setSize(this._w, this._h);
  }
  setSize(w, h) {
    this._w = w; this._h = h;
    const div = this.full ? 1 : 2;
    const hw = Math.ceil(w / div), hh = Math.ceil(h / div);
    this.rtA.setSize(hw, hh); this.rtB.setSize(hw, hh);
    this.mat.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.blur.uniforms.uTexel.value.set(1 / hw, 1 / hh);
  }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.mat.uniforms;
    u.tDepth.value = readBuffer.depthTexture;
    u.uProjInv.value.copy(this.camera.projectionMatrixInverse);
    u.uProjScale.value.set(this.camera.projectionMatrix.elements[0], this.camera.projectionMatrix.elements[5]);
    u.uFrame.value = (this.frame++ % 64);
    this.quad.material = this.mat; renderer.setRenderTarget(this.rtA); this.quad.render(renderer);
    this.quad.material = this.blur; renderer.setRenderTarget(this.rtB); this.quad.render(renderer);
  }
  dispose() { this.rtA.dispose(); this.rtB.dispose(); this.mat.dispose(); this.blur.dispose(); this.quad.dispose(); }
}

// ------------------------------------------------------------------------------------------------ Bloom (dual filter)
const DOWN_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uPrefilter; uniform float uThreshold; uniform float uKnee;
varying vec2 vUv;
vec3 S(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
float karis(vec3 c){ return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
void main(){
  // 13-tap (CoD:AW) downsample
  vec3 a = S(vec2(-2, 2)), b = S(vec2(0, 2)), c = S(vec2(2, 2));
  vec3 d = S(vec2(-2, 0)), e = S(vec2(0, 0)), f = S(vec2(2, 0));
  vec3 g = S(vec2(-2, -2)), h = S(vec2(0, -2)), i = S(vec2(2, -2));
  vec3 j = S(vec2(-1, 1)), k = S(vec2(1, 1)), l = S(vec2(-1, -1)), m = S(vec2(1, -1));
  vec3 col;
  if (uPrefilter > 0.5) {
    vec3 g0 = (a + b + d + e) * .25, g1 = (b + c + e + f) * .25, g2 = (d + e + g + h) * .25, g3 = (e + f + h + i) * .25, g4 = (j + k + l + m) * .25;
    float w0 = karis(g0) * .125, w1 = karis(g1) * .125, w2 = karis(g2) * .125, w3 = karis(g3) * .125, w4 = karis(g4) * .5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    float br = max(col.r, max(col.g, col.b));
    float rq = clamp(br - uThreshold + uKnee, 0., 2. * uKnee); rq = rq * rq / (4. * uKnee + 1e-4);
    col *= max(rq, br - uThreshold) / max(br, 1e-4);
    col = min(col, vec3(60.0));
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  gl_FragColor = vec4(col, 1.0);
}`;
const UP_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uScatter; varying vec2 vUv;
vec3 S(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main(){
  vec3 c = S(vec2(0)) * 4. + (S(vec2(-1, 0)) + S(vec2(1, 0)) + S(vec2(0, -1)) + S(vec2(0, 1))) * 2.
         + S(vec2(-1, -1)) + S(vec2(1, -1)) + S(vec2(-1, 1)) + S(vec2(1, 1));
  gl_FragColor = vec4(c / 16. * uScatter, 1.0);
}`;
class BloomPass extends Pass {
  constructor(levels = 5) {
    super();
    this.needsSwap = false; this.levels = levels;
    this.rts = Array.from({ length: levels }, () => halfRT(1, 1));
    this.down = fsMat(DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uPrefilter: { value: 0 },
      uThreshold: { value: 0.85 }, uKnee: { value: 0.45 } });
    this.up = fsMat(UP_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uScatter: { value: 0.85 } },
      { blending: THREE.AdditiveBlending, transparent: true });
    this.quad = new FullScreenQuad(this.down);
    this.sizes = [];
  }
  get texture() { return this.rts[0].texture; }
  setSize(w, h) {
    this.sizes = [];
    let cw = w, ch = h;
    for (let i = 0; i < this.levels; i++) { cw = Math.max(1, Math.ceil(cw / 2)); ch = Math.max(1, Math.ceil(ch / 2)); this.rts[i].setSize(cw, ch); this.sizes.push([cw, ch]); }
    this._srcW = w; this._srcH = h;
  }
  render(renderer, writeBuffer, readBuffer) {
    const prevAuto = renderer.autoClear;
    const d = this.down.uniforms;
    this.quad.material = this.down;
    for (let i = 0; i < this.levels; i++) {
      d.tSrc.value = i === 0 ? readBuffer.texture : this.rts[i - 1].texture;
      const [sw, sh] = i === 0 ? [this._srcW, this._srcH] : this.sizes[i - 1];
      d.uTexel.value.set(1 / sw, 1 / sh); d.uPrefilter.value = i === 0 ? 1 : 0;
      renderer.setRenderTarget(this.rts[i]); this.quad.render(renderer);
    }
    renderer.autoClear = false;
    const u = this.up.uniforms;
    this.quad.material = this.up;
    for (let i = this.levels - 1; i > 0; i--) {
      u.tSrc.value = this.rts[i].texture;
      u.uTexel.value.set(1 / this.sizes[i][0], 1 / this.sizes[i][1]);
      renderer.setRenderTarget(this.rts[i - 1]); this.quad.render(renderer);
    }
    renderer.autoClear = prevAuto;
  }
  dispose() { this.rts.forEach((r) => r.dispose()); this.down.dispose(); this.up.dispose(); this.quad.dispose(); }
}

// ------------------------------------------------------------------------------------------------ Eye adaptation
const LUM_DOWN = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uCell; varying vec2 vUv;
void main(){
  float s = 0.;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++){
    vec3 c = texture2D(tSrc, vUv + (vec2(x, y) - 1.5) * uCell * 0.25).rgb;
    if (!(c.r == c.r && c.g == c.g && c.b == c.b)) c = vec3(0.0); // drop NaN pixels
    s += log(max(dot(c, vec3(.2126, .7152, .0722)), 1e-4));
  }
  gl_FragColor = vec4(s / 16., 0., 0., 1.);
}`;
const LUM_AVG = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tPrev; uniform float uK; varying vec2 vUv;
void main(){
  float s = 0., w = 0.;
  for (int y = 0; y < 9; y++) for (int x = 0; x < 16; x++){
    vec2 uv = (vec2(x, y) + 0.5) / vec2(16., 9.);
    float k = 1.0 + 2.0 * max(0.0, 1.0 - length((uv - 0.5) * vec2(1.6, 2.0)));   // centre-weighted metering
    s += texture2D(tSrc, uv).r * k; w += k;
  }
  float cur = s / w, prev = texture2D(tPrev, vec2(0.5)).r;
  if (!(cur == cur)) cur = 0.0; if (!(prev == prev)) prev = cur; // a NaN must never latch into exposure
  gl_FragColor = vec4(mix(prev, cur, uK), 0., 0., 1.);
}`;
class AdaptPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.small = halfRT(32, 18);
    this.rt = [halfRT(1, 1), halfRT(1, 1)]; this.i = 0; this.first = true; this.dt = 1 / 60; this.speed = 1.6;
    this.down = fsMat(LUM_DOWN, { tSrc: { value: null }, uCell: { value: new THREE.Vector2(1 / 32, 1 / 18) } });
    this.avg = fsMat(LUM_AVG, { tSrc: { value: this.small.texture }, tPrev: { value: null }, uK: { value: 1 } });
    this.quad = new FullScreenQuad(this.down);
  }
  get texture() { return this.rt[this.i].texture; }
  render(renderer, writeBuffer, readBuffer) {
    this.down.uniforms.tSrc.value = readBuffer.texture;
    this.quad.material = this.down; renderer.setRenderTarget(this.small); this.quad.render(renderer);
    const prev = this.rt[this.i], next = this.rt[1 - this.i];
    this.avg.uniforms.tPrev.value = prev.texture;
    this.avg.uniforms.uK.value = this.first ? 1 : 1 - Math.exp(-this.dt * this.speed);
    this.quad.material = this.avg; renderer.setRenderTarget(next); this.quad.render(renderer);
    this.i = 1 - this.i; this.first = false;
  }
  dispose() { this.small.dispose(); this.rt.forEach((r) => r.dispose()); this.down.dispose(); this.avg.dispose(); this.quad.dispose(); }
}

// ------------------------------------------------------------------------------------------------ Sun shafts
const SHAFT_FRAG = /* glsl */`
uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec2 d = uSun - vUv;
  const int N = 40;
  vec2 st = d / float(N) * 0.85;
  vec2 p = vUv + st * ign(gl_FragCoord.xy);
  vec3 acc = vec3(0.); float w = 1.0;
  for (int i = 0; i < N; i++){
    float sky = step(0.99999, texture2D(tDepth, p).x);
    vec3 c = min(texture2D(tColor, p).rgb, vec3(6.0));
    acc += c * sky * w; w *= 0.965; p += st;
  }
  float fall = exp(-length(d * vec2(uAspect, 1.0)) * 1.6);
  gl_FragColor = vec4(acc / float(N) * fall, 1.0);
}`;
class ShaftPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false; this.rt = halfRT(1, 1); this.strength = 0;
    this.mat = fsMat(SHAFT_FRAG, { tColor: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1.7 } });
    this.quad = new FullScreenQuad(this.mat);
  }
  get texture() { return this.rt.texture; }
  setSize(w, h) { this.rt.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); this.mat.uniforms.uAspect.value = w / h; }
  render(renderer, writeBuffer, readBuffer) {
    if (this.strength <= 0.001) return;
    this.mat.uniforms.tColor.value = readBuffer.texture; this.mat.uniforms.tDepth.value = readBuffer.depthTexture;
    renderer.setRenderTarget(this.rt); this.quad.render(renderer);
  }
  dispose() { this.rt.dispose(); this.mat.dispose(); this.quad.dispose(); }
}

// ------------------------------------------------------------------------------------------------ Grade / tonemap
const GRADE_FRAG = /* glsl */`
uniform sampler2D tDiffuse; uniform sampler2D tAO; uniform sampler2D tBloom;
uniform float uAO; uniform float uBloom; uniform float uExposure; uniform float uTime; uniform vec2 uRes;
uniform float uGrain; uniform float uVignette; uniform float uCA; uniform float uSat; uniform float uContrast;
uniform float uHurt; uniform float uFlash; uniform float uPulse; uniform float uClarity;
uniform sampler2D tAdapt; uniform float uAuto; uniform float uKey; uniform sampler2D tShaft; uniform float uShaft; uniform vec3 uShaftCol;
uniform vec3 uToeTint; uniform vec3 uShadowTint; uniform vec3 uHighTint;
varying vec2 vUv;
vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 color){
  const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color = I * (color / 0.6); color = RRTAndODTFit(color); return clamp(O * color, 0., 1.);
}
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - 0.055, step(0.0031308, c)); }
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec2 dc = vUv - 0.5; float r2 = dot(dc, dc);
  vec3 col;
  if (uCA > 0.0) {
    vec2 off = dc * r2 * uCA;
    col = vec3(texture2D(tDiffuse, vUv - off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + off).b);
  } else col = texture2D(tDiffuse, vUv).rgb;
  if (uClarity > 0.0) {
    // local contrast: unsharp against a 4-tap neighbourhood (micro-detail without haloing edges)
    vec2 px = 1.6 / uRes;
    vec3 blur = (texture2D(tDiffuse, vUv + vec2(px.x, 0.)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.)).rgb
               + texture2D(tDiffuse, vUv + vec2(0., px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0., px.y)).rgb) * 0.25;
    col += (col - blur) * uClarity;
    col = max(col, 0.0);
  }
  if (uAO > 0.0) { float ao = texture2D(tAO, vUv).r; col *= mix(1.0, ao, uAO); }
  if (uBloom > 0.0) col += texture2D(tBloom, vUv).rgb * uBloom;
  if (uShaft > 0.0) col += texture2D(tShaft, vUv).rgb * uShaftCol * uShaft;
  float avgL = exp(texture2D(tAdapt, vec2(0.5)).r);
  float autoE = clamp(pow(uKey / max(avgL, 1e-4), 0.6), 0.5, 1.6);
  col *= uExposure * mix(1.0, autoE, uAuto) * (1.0 + uFlash);
  // --- grade in scene-linear: saturation, split-tone (teal shadows / warm highlights)
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(L), col, uSat * (1.0 - uHurt * 0.55)), 0.0);
  float t = smoothstep(0.015, 0.45, L);
  col *= mix(uShadowTint, uHighTint, t);
  col = aces(col);
  col = toSRGB(col);
  // --- display-space contrast S-curve + filmic toe lift (cool) + highlight shoulder warmth
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
  col = col * 0.975 + uToeTint;
  // vignette + hurt edge
  float vig = smoothstep(0.85, 0.15, r2 * 1.6);
  col *= mix(1.0, vig, uVignette);
  // low health (CoD-style): centre slightly darker/desaturated (above), blood-red vignette only in the outer ~30%
  float rn = length(dc * vec2(uRes.x / uRes.y, 1.0)) / length(vec2(0.5 * uRes.x / uRes.y, 0.5));
  float edge = smoothstep(0.62, 1.0, rn - uHurt * 0.06 - uPulse * 0.03);
  col *= 1.0 - uHurt * 0.10;
  vec3 blood = vec3(0.30, 0.015, 0.01) + col * vec3(0.25, 0.0, 0.0);
  col = mix(col, blood, clamp(uHurt * edge * (0.85 + 0.25 * uPulse), 0.0, 0.92));
  // film grain, stronger in shadows, very subtle
  float n = hash(vUv * uRes + fract(uTime * 7.3) * 113.0) - 0.5;
  col += n * uGrain * (1.0 - dot(col, vec3(0.33)) * 0.6);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
class GradePass extends Pass {
  constructor() {
    super();
    this.mat = fsMat(GRADE_FRAG, {
      tDiffuse: { value: null }, tAO: { value: null }, tBloom: { value: null }, uAO: { value: 0 }, uBloom: { value: 0 },
      uExposure: { value: 0.92 }, uClarity: { value: 0.35 }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uGrain: { value: 0.022 },
      uVignette: { value: 0.34 }, uCA: { value: 0.0 }, uSat: { value: 1.08 }, uContrast: { value: 0.18 }, uHurt: { value: 0 }, uFlash: { value: 0 }, uPulse: { value: 0 },
      // blue-hour grade: blue-purple shadows, warm lantern/afterglow highlights, cool toe lift
      uShadowTint: { value: new THREE.Vector3(0.86, 0.95, 1.20) }, uHighTint: { value: new THREE.Vector3(1.12, 1.0, 0.84) },
      uToeTint: { value: new THREE.Vector3(0.005, 0.007, 0.016) },
      tAdapt: { value: null }, uAuto: { value: 1 }, uKey: { value: 0.15 }, tShaft: { value: null }, uShaft: { value: 0 },
      uShaftCol: { value: new THREE.Vector3(1.0, 0.55, 0.28) },
    });
    this.quad = new FullScreenQuad(this.mat);
  }
  setSize(w, h) { this.mat.uniforms.uRes.value.set(w, h); }
  render(renderer, writeBuffer, readBuffer) {
    this.mat.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
  dispose() { this.mat.dispose(); this.quad.dispose(); }
}

/**
 * Post chain: scene (HDR half-float + depth) -> [SSAO half-res] -> [dual-filter bloom] -> grade/ACES/vignette/grain/CA
 * -> SMAA (high) | FXAA (medium/low). Quality presets switch passes on/off without reallocating programs.
 */
export class PostFX {
  constructor(game) {
    this.game = game;
    const r = game.renderer;
    this.quality = game.perf?.quality ?? 'high';
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    rt.depthTexture = new THREE.DepthTexture(size.x, size.y);
    rt.depthTexture.type = THREE.UnsignedIntType;
    rt.texture.name = 'PostFX.scene';
    this.composer = new EffectComposer(r, rt);
    this.renderPass = new RenderPass(game.scene, game.camera);
    this.ao = new AOPass(game.camera);
    this.adapt = new AdaptPass();
    this.shafts = new ShaftPass();
    this.bloom = new BloomPass(5);
    this.grade = new GradePass();
    this.smaa = new SMAAPass();
    this.fxaa = new FXAAPass();
    for (const p of [this.renderPass, this.ao, this.adapt, this.shafts, this.bloom, this.grade, this.smaa, this.fxaa]) this.composer.addPass(p);
    this.grade.mat.uniforms.tAO.value = this.ao.texture;
    this.grade.mat.uniforms.tBloom.value = this.bloom.texture;
    this.grade.mat.uniforms.tShaft.value = this.shafts.texture;
    this._sunNdc = new THREE.Vector3(); this._camDir = new THREE.Vector3();
    this.enabled = !game.params?.has?.('nopost');
    this._hurt = 0; this._flash = 0; this._time = 0;
    game.events.on('player:damaged', (e) => { this._hurtKick = Math.min(1, (this._hurtKick ?? 0) + (e?.amount ?? 10) / 60); });
    game.events.on('fx:explosion', (e) => {
      const d = e?.pos ? game.camera.position.distanceTo(e.pos) : 20;
      this._flash = Math.max(this._flash, Math.max(0, 1 - d / 30) * 0.6);
    });
    this.setQuality(this.quality, true);
  }

  setQuality(q, force = false) {
    if (q === this.quality && !force) return;
    this.quality = q;
    const ul = q === 'ultra', hi = q === 'high' || ul, lo = q === 'low';
    this.ao.enabled = hi; this.ao.setMode(ul);
    this.adapt.enabled = !lo;
    this.shafts.enabled = hi;
    this.bloom.enabled = !lo;
    this.smaa.enabled = hi;
    this.fxaa.enabled = !hi;
    const u = this.grade.mat.uniforms;
    u.uAO.value = ul ? 1.0 : hi ? 0.88 : 0;
    u.uBloom.value = lo ? 0 : ul ? 0.17 : hi ? 0.15 : 0.12;
    u.uCA.value = ul ? 0.005 : hi ? 0.0025 : 0;
    u.uClarity.value = lo ? 0 : ul ? 0.5 : hi ? 0.38 : 0.22;
    u.uGrain.value = lo ? 0.0 : 0.014;
    u.uAuto.value = lo ? 0 : 1;
    u.tAdapt.value = this.adapt.texture;
    this.composer.setPixelRatio(this.game.renderer.getPixelRatio());
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.game.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  update(dt) {
    this._time += dt;
    const p = this.game.player;
    const hp = p && p.maxHealth ? p.health / p.maxHealth : 1;
    const target = p?.alive === false ? 1 : Math.min(1, Math.max(0, (0.55 - hp) / 0.45));
    this._hurtKick = Math.max(0, (this._hurtKick ?? 0) - dt * 1.5);
    this._hurt += (Math.min(1, target + this._hurtKick * 0.5) - this._hurt) * Math.min(1, dt * 4);
    this._flash = Math.max(0, this._flash - dt * 3);
    // heartbeat pulse (same cadence as the audio heartbeat: faster when lower)
    const period = 0.55 + Math.max(0, Math.min(1, hp)) * 1.2;
    this._beat = ((this._beat ?? 0) + dt / period) % 1;
    const b = this._beat; this._pulse = Math.exp(-b * 9) + 0.6 * Math.exp(-Math.abs(b - 0.28) * 14);
  }

  render(dt) {
    const g = this.game;
    g.lighting?.preRender?.(g.camera);
    if (!this.enabled) { g.renderer.toneMapping = THREE.ACESFilmicToneMapping; g.renderer.render(g.scene, g.camera); return; }
    const u = this.grade.mat.uniforms;
    // eye adaptation step + sun shafts (screen-space radial scattering, only when looking toward the sun)
    this.adapt.dt = Math.min(0.1, dt > 0 ? dt : 1 / 60);
    if (this.shafts.enabled && g.lighting?.sunDir) {
      g.camera.getWorldDirection(this._camDir);
      const facing = this._camDir.dot(g.lighting.sunDir);
      this._sunNdc.copy(g.lighting.sunDir).multiplyScalar(400).add(g.camera.position).project(g.camera);
      const on = facing > 0 ? Math.min(1, Math.max(0, (facing - 0.15) / 0.5)) : 0;
      this.shafts.strength = on;
      this.shafts.mat.uniforms.uSun.value.set(this._sunNdc.x * 0.5 + 0.5, this._sunNdc.y * 0.5 + 0.5);
      u.uShaft.value = on * (this.quality === 'ultra' ? 0.45 : 0.30); // dusk shafts are faint
    } else { this.shafts.strength = 0; u.uShaft.value = 0; }
    u.uTime.value = this._time; u.uHurt.value = this._hurt; u.uPulse.value = Math.min(1, (this._pulse ?? 0) * this._hurt); u.uFlash.value = this._flash;
    // AA pass is the last enabled pass -> renders to screen
    this.smaa.renderToScreen = this.smaa.enabled; this.fxaa.renderToScreen = this.fxaa.enabled;
    this.composer.render(dt);
    u.tAdapt.value = this.adapt.texture;   // ping-pong: next frame reads the newest adapted value
  }
}
