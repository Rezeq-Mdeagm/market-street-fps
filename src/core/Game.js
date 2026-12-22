import * as THREE from 'three';
import { Events } from './Events.js';
import { Input } from './Input.js';
import { Physics } from './Physics.js';
import { makeRng } from './rng.js';
import { Assets } from './Assets.js';

import { Materials } from '../fx/Materials.js';
import { Lighting } from '../fx/Lighting.js';
import { PostFX } from '../fx/PostFX.js';
import { AudioEngine } from '../fx/Audio.js';
import { Perf } from '../fx/Perf.js';
import { Atmosphere } from '../fx/Atmosphere.js';
import { buildMap } from '../world/Map.js';
import { Ballistics } from '../weapons/Ballistics.js';
import { WeaponSystem } from '../weapons/WeaponSystem.js';
import { HUD } from '../hud/HUD.js';
import { Player } from '../player/Player.js';
import { AIDirector } from '../ai/AIDirector.js';

const FIXED_DT = 1 / 60;

/**
 * Central game object. Every subsystem receives `game` and reaches siblings through it:
 * game.renderer, game.scene, game.camera, game.physics, game.events, game.input, game.rng,
 * game.materials, game.lighting, game.post, game.audio, game.perf, game.world, game.ballistics,
 * game.player, game.weapons, game.hud, game.ai, game.params (URLSearchParams), game.time (seconds)
 *
 * Systems may implement fixedUpdate(dt) [60 Hz physics step], update(dt) [per frame], lateUpdate(dt) [after camera].
 */
export class Game {
  static async create(container, params = new URLSearchParams(location.search), onStatus = null) {
    onStatus?.('Loading physics…');
    const physics = await Physics.create();
    const g = new Game(container, physics, params);
    g.onStatus = onStatus;
    await g.init();
    return g;
  }

  constructor(container, physics, params) {
    this.container = container;
    this.params = params;
    this.headless = params.has('headless'); // loop stopped; harness drives __step()
    this.events = new Events();
    this.assets = new Assets(this);
    this.physics = physics;
    this.rng = makeRng(Number(params.get('seed') ?? 1337));
    this.time = 0;
    this.frame = 0;
    this.paused = false;
    this.systems = [];

    const renderer = new THREE.WebGLRenderer({
      antialias: false, // PostFX provides AA (SMAA/FXAA); keeps MSAA cost off the budget
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.headless,
      stencil: false,
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(container.clientWidth || innerWidth, container.clientHeight || innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.info.autoReset = false;
    // Report shader compile/link failures (real GPUs are stricter than SwiftShader) so subsystems can fall back.
    renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const info = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)].filter(Boolean).join('\n');
      console.error('[shader] compile/link failed:', info.slice(0, 2000));
      if (!this._shaderErr) { this._shaderErr = true; queueMicrotask(() => this.events.emit('render:shaderError', { info })); }
    };
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, renderer.domElement.width / renderer.domElement.height, 0.03, 600);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera); // so viewmodels can be parented to the camera

    this.input = new Input(renderer.domElement);
    addEventListener('resize', () => this.resize());
  }

  async init() {
    this.onStatus?.('Loading assets…');
    await this.assets.init();
    this.onStatus?.('Building the street…');
    // Order matters: materials/lighting before map; map before player/AI; ballistics before weapons/AI.
    this.perf = new Perf(this);
    this.materials = new Materials(this);
    this.lighting = new Lighting(this);
    this.audio = new AudioEngine(this);
    this.world = await buildMap(this);
    this.ballistics = new Ballistics(this);
    this.player = new Player(this);
    this.weapons = new WeaponSystem(this);
    this.hud = new HUD(this);
    this.ai = new AIDirector(this);
    this.atmosphere = new Atmosphere(this);
    this.post = new PostFX(this);
    for (const s of [this.perf, this.lighting, this.audio, this.world, this.ballistics, this.player,
      this.weapons, this.hud, this.ai, this.atmosphere, this.post]) if (s) this.addSystem(s);
    // Async asset phase: scanned textures, HDRI sky, and any system preload() (real gun / soldier
    // models). These swap in when ready and every one has a procedural fallback, so they must NOT
    // block the menu/first frame — on a phone this phase is ~13 MB of downloads + decodes and was
    // the long black/loading screen. Headless tests still await it for deterministic renders.
    const preloads = Promise.allSettled([
      this.materials.ready?.(), this.lighting.loadSky?.(),
      ...this.systems.map((sys) => sys.preload?.()),
    ]).then(() => { this.assetsReady = true; this.events.emit('game:assetsReady', {}); });
    this.preloads = preloads;
    if (this.headless) await preloads;
    else this.onStatus?.('Ready — extras still loading in the background…');
    this.applyDebugCamera();
    this.events.emit('game:ready', {});
  }

  addSystem(s) { if (!this.systems.includes(s)) this.systems.push(s); }
  removeSystem(s) { const i = this.systems.indexOf(s); if (i >= 0) this.systems.splice(i, 1); }

  /** ?cam=x,y,z,yawDeg,pitchDeg — place player/camera for renders */
  applyDebugCamera() {
    const c = this.params.get('cam');
    if (!c) return;
    const [x, y, z, yaw = 0, pitch = 0] = c.split(',').map(Number);
    if (this.player?.teleport) this.player.teleport(new THREE.Vector3(x, y, z), THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(pitch));
    else { this.camera.position.set(x, y, z); this.camera.rotation.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0); }
  }

  resize() {
    const w = this.container.clientWidth || innerWidth, h = this.container.clientHeight || innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.post?.setSize?.(w, h);
  }

  start() {
    this._acc = 0;
    this._last = performance.now();
    const loop = (now) => {
      this._raf = requestAnimationFrame(loop);
      const dt = Math.min((now - this._last) / 1000, 0.1);
      this._last = now;
      this.tick(dt);
    };
    this._raf = requestAnimationFrame(loop);
  }

  /** Advance one rendered frame of `dt` seconds. */
  tick(dt, render = true) {
    const t0 = performance.now();
    if (!this.paused) {
      this._acc = (this._acc ?? 0) + dt;
      let steps = 0;
      while (this._acc >= FIXED_DT && steps < 5) {
        for (const s of this.systems) s.fixedUpdate?.(FIXED_DT);
        this.physics.step(FIXED_DT);
        this._acc -= FIXED_DT; steps++;
      }
      if (steps === 5) this._acc = 0;
      this.time += dt;
      for (const s of this.systems) s.update?.(dt);
      for (const s of this.systems) s.lateUpdate?.(dt);
    }
    this.input.endFrame();
    const t1 = performance.now();
    if (render) this.render(dt);
    this.perf?.record?.(t1 - t0, performance.now() - t1);
    this.frame++;
  }

  render(dt = 0) {
    this.renderer.info.reset();
    if (this.post?.render) this.post.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
