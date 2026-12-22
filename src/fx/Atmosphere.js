import * as THREE from 'three';
import { makeRng } from '../core/rng.js';

// Living atmosphere layer (all procedural, 3 draw calls total):
//  1. Warm lantern motes / cool dusk dust drifting around the camera (GPU-wrapped, zero CPU per frame).
//  2. A kettle of swifts circling a thermal above the rooftops, wings flapping in the vertex shader.
//  3. Slow smoke/haze columns rising from rooftops and a burnt-out wreck, soft billboards.
// Quality scales particle counts / visibility; everything is deterministic from the game seed.

const DUST_VERT = /* glsl */`
attribute float aSeed;
uniform float uTime; uniform vec3 uCam; uniform float uPx;
varying float vA;
void main(){
  vec3 box = vec3(46.0, 14.0, 46.0);
  vec3 p = position;
  // wind drift + gentle thermal lift, wrapped in a box that follows the camera (seamless, no CPU work)
  p.x += uTime * (0.55 + aSeed * 0.5);
  p.z += uTime * 0.22 * (aSeed - 0.5);
  p.y += sin(uTime * (0.35 + aSeed * 0.4) + aSeed * 40.0) * 0.8 + uTime * 0.05;
  p = mod(p - uCam, box) - box * 0.5 + uCam;
  p.y = max(p.y, 0.15);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  gl_PointSize = clamp(uPx * (1.4 + aSeed * 2.2) / max(d, 0.1), 1.0, 7.0);
  // fade in/out so motes never pop at the wrap boundary or clip through the eye
  vA = smoothstep(0.4, 2.2, d) * (1.0 - smoothstep(16.0, 23.0, d));
  gl_Position = projectionMatrix * mv;
}`;
const DUST_FRAG = /* glsl */`
varying float vA;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.05, length(c)) * vA * 0.26;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vec3(1.15, 0.72, 0.42), a);   // HDR warm: lantern-lit motes catch the bloom
}`;

const BIRD_VERT = /* glsl */`
attribute float aBird;   // per-bird phase/radius seed packed in geometry build
uniform float uTime;
varying float vShade;
void main(){
  vec3 p = position;
  float ph = aBird * 6.2831;
  // flap: wing verts (|x| large in local bird space) swing around the body axis
  float flap = sin(uTime * (7.0 + aBird * 3.0) + ph * 7.0);
  p.y += abs(p.x) * flap * 0.85;
  p.x *= 1.0 - abs(flap) * 0.18;
  // circle a thermal above the street; radius/height/speed vary per bird
  float r = 16.0 + aBird * 22.0;
  float ang = uTime * (0.055 + aBird * 0.03) + ph;
  vec3 centre = vec3(sin(ang) * r, 30.0 + aBird * 14.0 + sin(uTime * 0.4 + ph) * 1.6, -18.0 + cos(ang) * r * 0.8);
  float heading = ang + 1.5708;
  float ch = cos(heading), sh = sin(heading);
  vec3 local = vec3(p.x * ch - p.z * sh, p.y, p.x * sh + p.z * ch);
  vShade = 0.55 + 0.45 * flap;
  gl_Position = projectionMatrix * viewMatrix * vec4(centre + local, 1.0);
}`;
const BIRD_FRAG = /* glsl */`
varying float vShade;
void main(){ gl_FragColor = vec4(vec3(0.015, 0.015, 0.03) * vShade + vec3(0.03, 0.025, 0.05), 1.0); } // dusk silhouettes`;

function smokeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const rng = makeRng(4242);
  for (let i = 0; i < 42; i++) {
    const px = 64 + (rng() - 0.5) * 62, py = 64 + (rng() - 0.5) * 62, r = 12 + rng() * 30;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Atmosphere {
  constructor(game) {
    this.game = game;
    this.time = 0;
    const rng = makeRng(Number(game.params?.get?.('seed') ?? 1337) + 777);
    this.group = new THREE.Group(); this.group.name = 'fx:atmosphere';

    // --- dust motes (one Points draw)
    const N = 1600;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos.set([(rng() - 0.5) * 46, rng() * 14, (rng() - 0.5) * 46], i * 3);
      seed[i] = rng();
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.dustMat = new THREE.ShaderMaterial({
      vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uPx: { value: 26 } },
    });
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false; this.dust.renderOrder = 40; this.dust.name = 'fx:dust';
    this.group.add(this.dust);

    // --- swifts (one merged mesh, flapping + circling fully on GPU)
    const birds = 16, verts = [], bseed = [];
    // one bird = two swept wing triangles + slim body triangle, ~0.9 m wingspan
    const bird = [[0, 0, 0.22], [-0.46, 0, -0.14], [-0.08, 0, -0.05],
                  [0, 0, 0.22], [0.08, 0, -0.05], [0.46, 0, -0.14],
                  [-0.05, 0, 0.18], [0.05, 0, 0.18], [0, 0, -0.24]];
    for (let b = 0; b < birds; b++) {
      const s = rng();
      for (const v of bird) { verts.push(...v); bseed.push(s); }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    bg.setAttribute('aBird', new THREE.BufferAttribute(new Float32Array(bseed), 1));
    this.birdMat = new THREE.ShaderMaterial({
      vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: { value: 0 } },
    });
    this.birds = new THREE.Mesh(bg, this.birdMat);
    this.birds.frustumCulled = false; this.birds.name = 'fx:birds';
    this.group.add(this.birds);

    // --- smoke columns (soft sprites, slow rise + sway)
    this.smoke = [];
    const tex = smokeTexture();
    const spots = [[-13, 11, -34, 15], [14, 13, -8, 18], [-15, 10, 18, 13], [11, 12, 38, 16], [-9, 9, -52, 12], [16, 14, -46, 19]];
    for (const [sx, sy, sz, h] of spots) {
      for (let k = 0; k < 3; k++) {
        const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.16,
          color: new THREE.Color(0.40, 0.43, 0.56), rotation: rng() * 6.28, fog: true }); // blue-grey smoke against the afterglow
        const s = new THREE.Sprite(m);
        const f = k / 3;
        s.position.set(sx + f * 2.4, sy + f * h * 0.55, sz);
        const sc = 5 + f * 9; s.scale.set(sc, sc * 1.25, 1);
        s.userData = { baseY: s.position.y, baseX: s.position.x, phase: rng() * 6.28, spin: (rng() - 0.5) * 0.02 };
        s.renderOrder = 30; s.name = 'fx:smoke';
        this.smoke.push(s); this.group.add(s);
      }
    }

    game.scene.add(this.group);
    this.setQuality(game.perf?.quality ?? 'high');
    game.perf?.onQuality?.((q) => this.setQuality(q));
  }

  setQuality(q) {
    this.quality = q;
    const n = q === 'ultra' ? 1600 : q === 'high' ? 1200 : q === 'medium' ? 650 : 0;
    this.dust.visible = n > 0;
    this.dust.geometry.setDrawRange(0, n);
    this.birds.visible = q !== 'low';
    for (const s of this.smoke) s.visible = q !== 'low';
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    this.dustMat.uniforms.uTime.value = t;
    this.dustMat.uniforms.uCam.value.copy(this.game.camera.position);
    this.dustMat.uniforms.uPx.value = 26 * this.game.renderer.getPixelRatio();
    this.birdMat.uniforms.uTime.value = t;
    for (const s of this.smoke) {
      if (!s.visible) continue;
      const u = s.userData;
      s.position.y = u.baseY + Math.sin(t * 0.07 + u.phase) * 0.9;
      s.position.x = u.baseX + Math.sin(t * 0.045 + u.phase * 2.0) * 1.1;
      s.material.rotation += u.spin * dt;
    }
  }
}
