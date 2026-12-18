import * as THREE from 'three';

// GPU-animated pooled particle system. All motion (ballistic arc, drag, growth, fade, velocity stretch) is
// evaluated in the vertex shader from spawn parameters, so the CPU only writes a few floats per spawn into a
// ring buffer — zero per-frame work, one draw call per system.
//
// Shapes: 0 soft billboard (smoke/dust/blood mist, noisy), 1 spark streak (velocity-stretched, hot core),
//         2 chip/splinter/shard (hard irregular fleck, pseudo-lit), 3 flash star (muzzle flash burst)

const VS = /* glsl */`
attribute vec3 aP0; attribute vec3 aV0; attribute vec4 aT; attribute vec4 aC; attribute vec4 aX; attribute vec4 aM;
uniform float uTime;
varying vec4 vC; varying vec2 vUv; varying float vShape; varying float vSeed; varying float vAge; varying float vLit;
void main(){
  float t = uTime - aT.x;
  float age = t / aT.y;
  if (t < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float drag = aX.y;
  float ex = exp(-drag * t);
  float k = drag > 0.001 ? (1.0 - ex) / drag : t;
  vec3 g = vec3(0.0, -aX.x, 0.0);
  vec3 p = aP0 + aV0 * k + 0.5 * g * t * t;
  vec3 v = aV0 * ex + g * t;
  if (aM.w > -50.0 && p.y < aM.w) { p.y = aM.w; v = vec3(0.0); }   // floor clamp (chips come to rest)
  float grow = aM.x == 0.0 ? 1.0 - pow(1.0 - age, 2.2) : age;
  float size = mix(aT.z, aT.w, grow);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec2 corner = position.xy;
  vec2 off;
  if (aX.z > 0.0) {
    vec3 vv = (viewMatrix * vec4(v, 0.0)).xyz;
    // perspective-correct screen-space direction of motion
    vec2 d = vv.xy - mv.xy * (vv.z / min(mv.z, -0.01));
    float L = length(d);
    vec2 dir = L > 1e-5 ? d / L : vec2(0.0, 1.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float len = size + aX.z * length(vv);
    off = dir * (corner.y * 0.5 - 0.5) * len + nrm * corner.x * size * 0.5;
  } else {
    float a = aM.y * 6.2831 + aM.z * t;
    float c = cos(a), s = sin(a);
    off = mat2(c, -s, s, c) * corner * size * 0.5;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vC = aC; vUv = corner * 0.5 + 0.5; vShape = aM.x; vSeed = aM.y; vAge = age;
  vLit = 0.55 + 0.45 * normalize(vec3(off, 0.4)).y; // fake top-light for chips
}`;

const FS = /* glsl */`
uniform float uAdditive;
varying vec4 vC; varying vec2 vUv; varying float vShape; varying float vSeed; varying float vAge; varying float vLit;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  vec3 col = vC.rgb; float a = vC.a;
  if (vShape < 0.5) {            // soft smoke / dust
    vec2 np = q * 1.7 + vSeed * 31.0 + vec2(0.0, vAge * 0.8);
    float n = noise(np * 1.6) * 0.6 + noise(np * 3.7) * 0.3 + noise(np * 8.0) * 0.1;
    float m = smoothstep(1.0, 0.15, r + (n - 0.5) * 0.9);
    a *= m * smoothstep(0.0, 0.08, vAge) * pow(1.0 - vAge, 1.4);
    col *= 0.8 + n * 0.4;
  } else if (vShape < 1.5) {     // spark
    float core = smoothstep(1.0, 0.0, abs(q.x)) * smoothstep(1.0, 0.6, abs(q.y));
    a *= core * pow(1.0 - vAge, 1.5);
    col *= 1.0 + 2.0 * pow(1.0 - abs(q.x), 4.0);
  } else if (vShape < 2.5) {     // chip / shard
    float ang = atan(q.y, q.x);
    float edge = 0.55 + 0.35 * hash(vec2(floor((ang + 3.1416) * 0.95), vSeed));
    if (r > edge) discard;
    a *= smoothstep(1.0, 0.75, vAge);
    col *= vLit;
  } else {                        // flash star
    float ang = atan(q.y, q.x) + vSeed * 6.2831;
    float spikes = pow(abs(cos(ang * 2.5)), 6.0) * 0.55 + pow(abs(cos(ang * 4.0 + 1.0)), 10.0) * 0.25;
    float m = smoothstep(0.55 + spikes * 0.45, 0.0, r);
    a *= m * (1.0 - vAge);
    col *= 1.0 + 3.0 * smoothstep(0.35, 0.0, r);
  }
  if (a < 0.003) discard;
  gl_FragColor = uAdditive > 0.5 ? vec4(col * a, 1.0) : vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class ParticleSystem {
  constructor(game, { max = 2048, additive = false, name = 'particles' } = {}) {
    this.game = game;
    this.max = max;
    this.head = 0;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.aP0 = mk(3); this.aV0 = mk(3); this.aT = mk(4); this.aC = mk(4); this.aX = mk(4); this.aM = mk(4);
    // mark all dead
    for (let i = 0; i < max; i++) { this.aT.array[i * 4] = -1e6; this.aT.array[i * 4 + 1] = 0.001; }
    for (const [k, a] of Object.entries({ aP0: this.aP0, aV0: this.aV0, aT: this.aT, aC: this.aC, aX: this.aX, aM: this.aM })) geo.setAttribute(k, a);
    geo.instanceCount = max;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.attrs = [this.aP0, this.aV0, this.aT, this.aC, this.aX, this.aM];
    this.material = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS,
      uniforms: { uTime: { value: 0 }, uAdditive: { value: additive ? 1 : 0 } },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.CustomBlending : THREE.NormalBlending,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.name = name;
    this.mesh.renderOrder = additive ? 12 : 11;
    game.scene.add(this.mesh);
    this._dMin = Infinity; this._dMax = -1;
  }

  /**
   * Spawn one particle. All args are plain numbers to avoid allocations.
   * shape 0 soft,1 spark,2 chip,3 flash; stretch = seconds of velocity used as streak length (sparks)
   */
  spawn(px, py, pz, vx, vy, vz, life, size0, size1, r, g, b, a, shape = 0, gravity = 0, drag = 0, stretch = 0, spin = 0, floorY = -100, delay = 0) {
    const i = this.head; this.head = (this.head + 1) % this.max;
    const t = this.game.time + delay;
    let o = i * 3;
    this.aP0.array[o] = px; this.aP0.array[o + 1] = py; this.aP0.array[o + 2] = pz;
    this.aV0.array[o] = vx; this.aV0.array[o + 1] = vy; this.aV0.array[o + 2] = vz;
    o = i * 4;
    const T = this.aT.array; T[o] = t; T[o + 1] = life; T[o + 2] = size0; T[o + 3] = size1;
    const C = this.aC.array; C[o] = r; C[o + 1] = g; C[o + 2] = b; C[o + 3] = a;
    const X = this.aX.array; X[o] = gravity; X[o + 1] = drag; X[o + 2] = stretch; X[o + 3] = 0;
    const M = this.aM.array; M[o] = shape; M[o + 1] = Math.random(); M[o + 2] = spin; M[o + 3] = floorY;
    if (i < this._dMin) this._dMin = i;
    if (i > this._dMax) this._dMax = i;
  }

  update() {
    this.material.uniforms.uTime.value = this.game.time;
    if (this._dMax >= 0) {
      const start = this._dMin, count = this._dMax - this._dMin + 1;
      for (const a of this.attrs) {
        a.clearUpdateRanges();
        a.addUpdateRange(start * a.itemSize, count * a.itemSize);
        a.needsUpdate = true;
      }
      this._dMin = Infinity; this._dMax = -1;
    }
  }

  /** number of currently alive particles (diagnostics) */
  aliveCount() {
    let n = 0; const T = this.aT.array, now = this.game.time;
    for (let i = 0; i < this.max; i++) { const t = now - T[i * 4]; if (t >= 0 && t < T[i * 4 + 1]) n++; }
    return n;
  }
}
