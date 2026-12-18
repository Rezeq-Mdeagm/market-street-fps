import * as THREE from 'three';
import { G } from '../core/Physics.js';
import { ParticleSystem } from './Particles.js';
import { decalAtlas } from './textures.js';

// Pooled weapon FX: impact particles by surface, bullet-hole decals, tracers, ejected brass, world muzzle flashes.
// Everything is fixed-size and allocated up front.

const DECAL_MAX = 150;
const TRACER_MAX = 48;
const SHELL_MAX = 64;

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const Z = new THREE.Vector3(0, 0, 1);
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

const DECAL_TILE = { concrete: 0, asphalt: 0, plaster: 0, tile: 0, dirt: -1, metal: 1, wood: 2, glass: 3, cardboard: 2, plastic: 1, fabric: -1, flesh: -1 };

// ---------------------------------------------------------------- tracers (camera-facing ribbons)
const TRACER_VS = /* glsl */`
attribute vec3 aHead; attribute vec3 aTail; attribute vec2 aW;
uniform float uPx;
varying vec2 vQ; varying float vI;
void main(){
  vec3 h = (viewMatrix * vec4(aHead, 1.0)).xyz;
  vec3 t = (viewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 P = mix(t, h, position.y);
  vec3 ax = h - t; float L = length(ax); ax = L > 1e-5 ? ax / L : vec3(0.0, 0.0, -1.0);
  vec3 side = cross(ax, normalize(P)); float sl = length(side); side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
  float w = max(aW.x, 1.6 * uPx * max(-P.z, 0.05));
  P += side * w * position.x;
  gl_Position = aW.y > 0.0 ? projectionMatrix * vec4(P, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  vQ = position.xy; vI = aW.y * clamp(aW.x / w, 0.25, 1.0);
}`;
const TRACER_FS = /* glsl */`
uniform vec3 uColor;
varying vec2 vQ; varying float vI;
void main(){
  float along = pow(vQ.y, 1.6);
  float across = 1.0 - vQ.x * vQ.x;
  float core = pow(across, 6.0);
  vec3 c = uColor * (across * across) + vec3(1.0, 0.9, 0.7) * core * 1.5;
  gl_FragColor = vec4(c * along * vI, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class WeaponFX {
  constructor(game) {
    this.game = game;
    this.add = new ParticleSystem(game, { max: 1536, additive: true, name: 'fx-additive' });
    this.alpha = new ParticleSystem(game, { max: 2048, additive: false, name: 'fx-alpha' });
    this._initDecals();
    this._initTracers();
    this._initShells();
    game.events.on('weapon:fire', (e) => { if (e.ownerTag !== 'player') this.worldMuzzleFlash(e.pos, e.dir, e.suppressed); });
    game.events.on('player:respawn', () => {});
  }

  // ------------------------------------------------------------------ decals
  _initDecals() {
    const { map, normal } = decalAtlas();
    const mat = new THREE.MeshStandardMaterial({
      map, normalMap: normal, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.9, metalness: 0,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aDecal;\nvarying float vFade;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n // pull toward the eye along the view ray (screen position unchanged): survives collider/visual mismatch up to ~7 cm\n mvPosition.xyz *= max(0.0, 1.0 - 0.07 / length(mvPosition.xyz)); gl_Position = projectionMatrix * mvPosition;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = vec2(vMapUv.x * 0.25 + aDecal.x * 0.25, vMapUv.y);\n vNormalMapUv = vMapUv;\n vFade = aDecal.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vFade;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.a *= vFade;');
    };
    mat.customProgramCacheKey = () => 'weapon-decal';
    const geo = new THREE.PlaneGeometry(1, 1);
    this.decalAttr = new THREE.InstancedBufferAttribute(new Float32Array(DECAL_MAX * 2), 2);
    this.decalAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aDecal', this.decalAttr);
    const mesh = new THREE.InstancedMesh(geo, mat, DECAL_MAX);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < DECAL_MAX; i++) mesh.setMatrixAt(i, ZERO_M);
    mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.renderOrder = 2; mesh.name = 'bullet-decals';
    this.game.scene.add(mesh);
    this.decals = mesh; this.decalHead = 0; this.decalCount = 0;
  }

  addDecal(point, normal, surface, collider) {
    const tile = DECAL_TILE[surface] ?? 0;
    if (tile < 0) return;
    const body = collider?.parent?.();
    if (body && !body.isFixed()) return; // don't stick holes on moving bodies
    const i = this.decalHead; this.decalHead = (this.decalHead + 1) % DECAL_MAX;
    this.decalCount = Math.min(DECAL_MAX, this.decalCount + 1);
    const size = tile === 3 ? 0.26 + Math.random() * 0.08 : tile === 1 ? 0.1 + Math.random() * 0.03 : 0.15 + Math.random() * 0.06;
    _q.setFromUnitVectors(Z, normal);
    _q2.setFromAxisAngle(Z, Math.random() * Math.PI * 2);
    _q.multiply(_q2);
    _v.copy(point).addScaledVector(normal, 0.004);
    _s.set(size, size, size);
    _m.compose(_v, _q, _s);
    this.decals.setMatrixAt(i, _m);
    const A = this.decalAttr.array;
    A[i * 2] = tile; A[i * 2 + 1] = 1;
    // fade the oldest decals that are about to be recycled
    if (this.decalCount >= DECAL_MAX - 16) for (let k = 1; k <= 16; k++) { const j = (i + k) % DECAL_MAX; A[j * 2 + 1] = Math.min(A[j * 2 + 1], (k - 1) / 16); }
    this.decals.instanceMatrix.needsUpdate = true;
    this.decalAttr.needsUpdate = true;
  }

  // ------------------------------------------------------------------ impacts
  /** Surface-specific impact burst. dir = bullet travel direction. */
  impact(point, normal, surface, dir, { decal = true, collider = null, scale = 1 } = {}) {
    const P = this.add, A = this.alpha, R = Math.random;
    const px = point.x + normal.x * 0.02, py = point.y + normal.y * 0.02, pz = point.z + normal.z * 0.02;
    // reflected direction
    const dn = dir.x * normal.x + dir.y * normal.y + dir.z * normal.z;
    const rx = dir.x - 2 * dn * normal.x, ry = dir.y - 2 * dn * normal.y, rz = dir.z - 2 * dn * normal.z;
    const floor = point.y > 0.05 ? 0.02 : -100;
    const cone = (spread, refl, speed) => {
      _v.set(normal.x * (1 - refl) + rx * refl + (R() - 0.5) * spread, normal.y * (1 - refl) + ry * refl + (R() - 0.5) * spread,
        normal.z * (1 - refl) + rz * refl + (R() - 0.5) * spread).normalize().multiplyScalar(speed);
      return _v;
    };
    switch (surface) {
      case 'metal': {
        P.spawn(px, py, pz, 0, 0, 0, 0.05, 0.22 * scale, 0.3 * scale, 6, 4, 2.2, 1, 3);
        const n = 10 + (R() * 8 | 0);
        for (let i = 0; i < n; i++) { const v = cone(1.3, 0.6, 4 + R() * 10); P.spawn(px, py, pz, v.x, v.y, v.z, 0.18 + R() * 0.35, 0.012, 0.006, 5, 2.6, 0.9, 1, 1, 9.8, 1.2, 0.025); }
        const v = cone(0.4, 0.2, 0.6); A.spawn(px, py, pz, v.x, v.y + 0.2, v.z, 1.1, 0.08, 0.5, 0.3, 0.29, 0.28, 0.35, 0, -0.2, 2);
        break;
      }
      case 'wood': case 'cardboard': {
        for (let i = 0; i < 9; i++) { const v = cone(1.4, 0.3, 2 + R() * 5); A.spawn(px, py, pz, v.x, v.y, v.z, 1.2 + R(), 0.025 + R() * 0.03, 0.02, 0.42, 0.3, 0.17, 1, 2, 9.8, 0.8, 0, 12 * (R() - 0.5), floor); }
        for (let i = 0; i < 2; i++) { const v = cone(0.6, 0.1, 0.8 + R()); A.spawn(px, py, pz, v.x, v.y, v.z, 1.0 + R() * 0.5, 0.08, 0.55, 0.5, 0.42, 0.3, 0.5, 0, 0.3, 2.5); }
        break;
      }
      case 'glass': {
        for (let i = 0; i < 16; i++) { const v = cone(1.6, 0.0, 1.5 + R() * 4); v.addScaledVector(dir, 2.5); A.spawn(px - normal.x * 0.04, py, pz - normal.z * 0.04, v.x, v.y, v.z, 1.2 + R() * 0.8, 0.02 + R() * 0.035, 0.02, 0.85, 0.92, 0.95, 0.85, 2, 9.8, 0.3, 0, 20 * (R() - 0.5), floor); }
        for (let i = 0; i < 5; i++) { const v = cone(1.2, 0.3, 2 + R() * 3); P.spawn(px, py, pz, v.x, v.y, v.z, 0.12 + R() * 0.2, 0.02, 0.01, 1.2, 1.3, 1.4, 1, 3, 9.8, 1); }
        break;
      }
      case 'flesh': {
        for (let i = 0; i < 3; i++) {
          const s = i === 0 ? -0.6 : 1.4; // first puff back toward shooter, others exit-side spray
          A.spawn(point.x, point.y, point.z, dir.x * s * (1 + R()) + (R() - 0.5), dir.y * s + (R() - 0.3) * 0.6, dir.z * s * (1 + R()) + (R() - 0.5),
            0.35 + R() * 0.2, 0.1 * scale, (0.45 + R() * 0.25) * scale, 0.32, 0.015, 0.012, 0.85, 0, 1.5, 4.5);
        }
        for (let i = 0; i < 8; i++) A.spawn(point.x, point.y, point.z, dir.x * (2 + R() * 3) + (R() - 0.5) * 2, (R() - 0.2) * 2, dir.z * (2 + R() * 3) + (R() - 0.5) * 2, 0.5, 0.018, 0.012, 0.25, 0.01, 0.01, 1, 2, 9.8, 0.5, 0, 0, floor);
        break;
      }
      case 'dirt': case 'fabric': {
        const col = surface === 'dirt' ? [0.45, 0.36, 0.25] : [0.5, 0.46, 0.4];
        for (let i = 0; i < 3; i++) { const v = cone(0.8, 0.1, 1 + R() * 2.5); A.spawn(px, py, pz, v.x, v.y + 0.5, v.z, 1.1 + R() * 0.6, 0.1, 0.7 + R() * 0.4, col[0], col[1], col[2], 0.55, 0, 1.2, 2.5); }
        for (let i = 0; i < 7; i++) { const v = cone(1.2, 0.2, 2 + R() * 4); A.spawn(px, py, pz, v.x, v.y + 1, v.z, 1, 0.02 + R() * 0.02, 0.02, col[0] * 0.6, col[1] * 0.6, col[2] * 0.6, 1, 2, 9.8, 0.6, 0, 0, floor); }
        break;
      }
      default: { // concrete / plaster / asphalt / tile / plastic
        const plaster = surface === 'plaster' || surface === 'tile';
        const c0 = plaster ? [0.78, 0.72, 0.62] : surface === 'asphalt' ? [0.42, 0.4, 0.38] : [0.64, 0.6, 0.53];
        P.spawn(px, py, pz, 0, 0, 0, 0.045, 0.12 * scale, 0.18 * scale, 3, 2.3, 1.5, 1, 3);
        for (let i = 0; i < 3; i++) { const v = cone(0.7, 0.25, 1.2 + R() * 2.2); A.spawn(px, py, pz, v.x, v.y + 0.25, v.z, 1.0 + R() * 0.9, 0.08 * scale, (0.6 + R() * 0.5) * scale, c0[0], c0[1], c0[2], 0.6, 0, 0.6, 2.8, 0, 0.6 * (R() - 0.5)); }
        for (let i = 0; i < 8; i++) { const v = cone(1.5, 0.35, 3 + R() * 6); A.spawn(px, py, pz, v.x, v.y, v.z, 0.9 + R() * 0.5, 0.015 + R() * 0.025, 0.012, c0[0] * 0.75, c0[1] * 0.75, c0[2] * 0.75, 1, 2, 9.8, 0.7, 0, 0, floor); }
        if (R() < 0.5) for (let i = 0; i < 3; i++) { const v = cone(1.2, 0.5, 5 + R() * 6); P.spawn(px, py, pz, v.x, v.y, v.z, 0.08 + R() * 0.1, 0.01, 0.005, 4, 2.4, 1, 1, 1, 9.8, 1, 0.02); }
      }
    }
    if (decal) this.addDecal(point, normal, surface, collider);
  }

  /** Third-person muzzle flash + smoke for non-player shooters. */
  worldMuzzleFlash(pos, dir, suppressed) {
    if (!pos) return;
    const P = this.add, A = this.alpha, R = Math.random;
    const x = pos.x + (dir?.x ?? 0) * 0.04, y = pos.y + (dir?.y ?? 0) * 0.04, z = pos.z + (dir?.z ?? 0) * 0.04;
    const k = suppressed ? 0.3 : 1;
    P.spawn(x, y, z, 0, 0, 0, 0.05, 0.32 * k, 0.42 * k, 6, 3.8, 1.8, 1, 3);
    if (dir) {
      P.spawn(x, y, z, dir.x * 18, dir.y * 18, dir.z * 18, 0.035, 0.09 * k, 0.07 * k, 5, 3, 1.2, 1, 1, 0, 0, 0.022);
      for (let i = 0; i < 2; i++) P.spawn(x, y, z, dir.x * 6 + (R() - 0.5) * 6, dir.y * 6 + (R() - 0.5) * 6, dir.z * 6 + (R() - 0.5) * 6, 0.03, 0.06 * k, 0.04 * k, 5, 3, 1.2, 1, 1, 0, 0, 0.02);
      A.spawn(x, y, z, dir.x * 1.2, dir.y * 1.2 + 0.3, dir.z * 1.2, 0.9, 0.08, 0.45, 0.55, 0.53, 0.5, 0.22, 0, -0.3, 2.5);
    }
  }

  // ------------------------------------------------------------------ tracers
  _initTracers() {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.tHead = new THREE.InstancedBufferAttribute(new Float32Array(TRACER_MAX * 3), 3);
    this.tTail = new THREE.InstancedBufferAttribute(new Float32Array(TRACER_MAX * 3), 3);
    this.tW = new THREE.InstancedBufferAttribute(new Float32Array(TRACER_MAX * 2), 2);
    for (const a of [this.tHead, this.tTail, this.tW]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aHead', this.tHead); geo.setAttribute('aTail', this.tTail); geo.setAttribute('aW', this.tW);
    geo.instanceCount = TRACER_MAX;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.tracerMat = new THREE.ShaderMaterial({
      vertexShader: TRACER_VS, fragmentShader: TRACER_FS,
      uniforms: { uPx: { value: 0.001 }, uColor: { value: new THREE.Color(9, 3.2, 0.9) } },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(geo, this.tracerMat);
    mesh.frustumCulled = false; mesh.renderOrder = 13; mesh.name = 'tracers';
    this.game.scene.add(mesh);
    this.tracerFree = [];
    for (let i = TRACER_MAX - 1; i >= 0; i--) this.tracerFree.push(i);
  }
  allocTracer() { return this.tracerFree.length ? this.tracerFree.pop() : -1; }
  setTracer(i, head, tail, width, intensity) {
    const H = this.tHead.array, T = this.tTail.array, W = this.tW.array;
    H[i * 3] = head.x; H[i * 3 + 1] = head.y; H[i * 3 + 2] = head.z;
    T[i * 3] = tail.x; T[i * 3 + 1] = tail.y; T[i * 3 + 2] = tail.z;
    W[i * 2] = width; W[i * 2 + 1] = intensity;
    this._tracerDirty = true;
  }
  freeTracer(i) { if (i < 0) return; this.tW.array[i * 2 + 1] = 0; this.tracerFree.push(i); this._tracerDirty = true; }

  // ------------------------------------------------------------------ shells
  _initShells() {
    // brass casing (rim, body, shoulder, neck) — lathe, axis along Y, length ~4.5 cm, scaled per weapon
    const pts = [[0, 0], [0.0052, 0], [0.0054, 0.001], [0.0047, 0.0016], [0.0049, 0.0024], [0.0052, 0.028], [0.0045, 0.033], [0.0034, 0.035], [0.0032, 0.045], [0, 0.045]]
      .map(([x, y]) => new THREE.Vector2(x, y - 0.022));
    const geo = new THREE.LatheGeometry(pts, 10);
    const mat = new THREE.MeshStandardMaterial({ color: 0xb08a45, metalness: 0.75, roughness: 0.38, envMapIntensity: 0.9 });
    this.shellMat = mat;
    const mesh = new THREE.InstancedMesh(geo, mat, SHELL_MAX);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SHELL_MAX; i++) mesh.setMatrixAt(i, ZERO_M);
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.name = 'shells';
    this.game.scene.add(mesh);
    this.shellMesh = mesh;
    this.shells = [];
    for (let i = 0; i < SHELL_MAX; i++) this.shells.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: new THREE.Vector3(), age: 0, ground: 0, surface: 'concrete', bounces: 0, rest: 0, scale: 1 });
    this.shellHead = 0;
    this._ray = null;
  }

  /** Eject one casing at world pos with world velocity. */
  ejectShell(pos, vel, scale = 1) {
    const s = this.shells[this.shellHead]; this.shellHead = (this.shellHead + 1) % SHELL_MAX;
    s.alive = true; s.p.copy(pos); s.v.copy(vel); s.age = 0; s.bounces = 0; s.rest = 0; s.scale = scale;
    s.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    s.w.set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 10, 18 + Math.random() * 14);
    // find the floor below once
    const ph = this.game.physics;
    const hit = ph.raycast(pos, _v2.set(0, -1, 0), 6, { mask: G.WORLD, includeSensors: false });
    s.ground = hit ? hit.point.y + 0.006 : pos.y - 1.6;
    s.surface = hit?.meta?.surface ?? 'concrete';
  }

  update(dt) {
    this.add.update(); this.alpha.update();
    // tracer pixel scale
    const cam = this.game.camera, h = this.game.renderer.domElement.height || 720;
    this.tracerMat.uniforms.uPx.value = 2 / (cam.projectionMatrix.elements[5] * h);
    if (this._tracerDirty) { this.tHead.needsUpdate = this.tTail.needsUpdate = this.tW.needsUpdate = true; this._tracerDirty = false; }
    // shells
    let dirty = false;
    for (let i = 0; i < SHELL_MAX; i++) {
      const s = this.shells[i];
      if (!s.alive) continue;
      dirty = true;
      s.age += dt;
      if (s.rest === 0) {
        s.v.y -= 9.81 * dt;
        s.p.addScaledVector(s.v, dt);
        s.r.addScaledVector(s.w, dt);
        if (s.p.y < s.ground) {
          s.p.y = s.ground;
          if (s.bounces === 0) this.game.events.emit('weapon:shell', { pos: s.p.clone(), surface: s.surface });
          s.bounces++;
          s.v.y = -s.v.y * 0.32; s.v.x *= 0.45; s.v.z *= 0.45; s.w.multiplyScalar(0.5);
          if (s.bounces >= 3 || Math.abs(s.v.y) < 0.35) { s.rest = 1; s.r.x = Math.PI / 2; s.r.z = 0; }
        }
      } else s.rest += dt;
      let sc = s.scale;
      if (s.rest > 5) sc *= Math.max(0, 1 - (s.rest - 5) * 2);
      if (s.rest > 5.5 || s.age > 12) { s.alive = false; this.shellMesh.setMatrixAt(i, ZERO_M); continue; }
      _e.set(s.r.x, s.r.y, s.r.z); _q.setFromEuler(_e); _s.set(sc, sc, sc);
      _m.compose(s.p, _q, _s); this.shellMesh.setMatrixAt(i, _m);
    }
    if (dirty || this._shellWasDirty) this.shellMesh.instanceMatrix.needsUpdate = true;
    this._shellWasDirty = dirty;
  }

  stats() {
    return { decals: this.decalCount, tracersFree: this.tracerFree.length, shellsAlive: this.shells.filter((s) => s.alive).length,
      particles: this.add.aliveCount() + this.alpha.aliveCount() };
  }
}
