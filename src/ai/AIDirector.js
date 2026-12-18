import * as THREE from 'three';
import { NavGrid } from './NavGrid.js';
import { CoverSystem } from './Cover.js';
import { LOS } from './Perception.js';
import { Enemy } from './Enemy.js';
import { Squad } from './Squad.js';
import { AIDebug } from './AIDebug.js';

const DIFFICULTY = {
  easy: { damage: 14, spreadScale: 1.35, reactionScale: 1.3, burstGapScale: 1.3 },
  normal: { damage: 18, spreadScale: 1.0, reactionScale: 1.0, burstGapScale: 1.0 },
  hard: { damage: 24, spreadScale: 0.8, reactionScale: 0.8, burstGapScale: 0.85 },
};

const _v = new THREE.Vector3(), _e = new THREE.Vector3(), _s = new THREE.Vector3();

/**
 * AI + game-flow system (game.ai).
 * Public API (beyond CONTRACTS): enemies, squads, nav, cover, los, wave, score, kills, stats,
 *   ensureNav(), rebuildNav(bounds?), spawnEnemy(pos, yaw, squad?), createSquad(), clearEnemies(),
 *   setWaves(enabled), startWave(n), planFlank(enemy, out)
 * URL: ?noai (no spawning / no waves), ?aidebug=1 (debug draw), ?difficulty=easy|normal|hard, ?nowaves
 */
export class AIDirector {
  constructor(game) {
    this.game = game;
    this.rng = game.rng;
    this.enemies = [];
    this.squads = [];
    this.nav = null;
    this.los = new LOS(game.physics);
    this.cover = new CoverSystem(this);
    this.difficulty = DIFFICULTY[game.params.get('difficulty')] ?? DIFFICULTY.normal;
    this.noai = game.params.has('noai');
    this.wavesEnabled = !this.noai && !game.params.has('nowaves');
    this.maxAlive = 10;
    this.wave = 0; this.score = 0; this.kills = 0;
    this.phase = 'pregame'; this.phaseT = 2.5;
    this.toSpawn = 0; this.waveTotal = 0; this.spawnCd = 0;
    this.huntT = 0; this.squadSeq = 1;
    this.stats = { shots: 0, aiMs: 0, navBuildMs: 0 };
    this._navWanted = true;
    // Street corridor (CONTRACTS: street along Z, sidewalks to |x| = 8). Fire teams keep to it so contact happens in the
    // street; only flankers take alleys / back routes. world.streetCorridor {x, half} overrides.
    const sc = game.world?.streetCorridor;
    this._worldCorridor = { x: sc?.x ?? 0, half: sc?.half ?? 8, weight: 6 };
    this.corridor = this._worldCorridor;

    const ctl = game.physics.world.createCharacterController(0.03);
    ctl.enableAutostep(0.38, 0.2, false);
    ctl.enableSnapToGround(0.4);
    ctl.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(50));
    ctl.setSlideEnabled(true);
    ctl.setApplyImpulsesToDynamicBodies(true);
    ctl.setCharacterMass?.(80);
    this.controller = ctl;

    const ev = game.events;
    ev.on('weapon:fire', (e) => this.onPlayerNoise(e));
    ev.on('bullet:impact', (e) => this.onImpact(e));
    ev.on('player:died', () => this.onPlayerDied());
    ev.on('player:footstep', (e) => this.onFootstep(e));
    ev.on('bullet:whiz', () => { this.lastWhiz = game.time; });
    this.lastWhiz = -1e9;
    this.lastPlayerHit = -1e9;
    ev.on('player:damaged', () => { this.lastPlayerHit = game.time; });

    this.debug = game.params.get('aidebug') === '1' ? new AIDebug(this) : null;
  }

  // ------------------------------------------------------------ navigation
  /** Build the nav grid lazily (needs a physics step so the broad phase knows the level). */
  ensureNav() {
    if (!this.nav) this.rebuildNav();
    return this.nav;
  }
  rebuildNav(bounds) {
    const w = this.game.world;
    const b = bounds ?? w?.navBounds ?? w?.bounds ?? new THREE.Box3(new THREE.Vector3(-24, -0.5, -64), new THREE.Vector3(24, 6, 64));
    const box = b.clone();
    // clamp absurd bounds (stub world uses ±100) to the contract's playable area
    if (!bounds && !w?.navBounds) {
    box.min.x = Math.max(box.min.x, -60); box.max.x = Math.min(box.max.x, 60);
    box.min.z = Math.max(box.min.z, -80); box.max.z = Math.min(box.max.z, 80);
    if (box.min.y < -1) box.min.y = -0.5;
    }
    if (!this.nav || bounds) this.nav = new NavGrid(this.game, box);
    this.corridor = bounds ? null : this._worldCorridor; // custom nav regions (test arenas) have no street corridor
    this.stats.navBuildMs = this.nav.build();
    this.cover.rebuild(this.nav, w?.coverPoints ?? []);
    this.debug?.onNavBuilt();
    return this.nav;
  }

  // ------------------------------------------------------------ spawning
  createSquad() { const s = new Squad(this, this.squadSeq++); this.squads.push(s); return s; }

  /** opts.alert (default true): enemy immediately knows roughly where a live player is and runs a cover query. */
  spawnEnemy(pos, yaw = 0, squad = null, opts = {}) {
    const nav = this.ensureNav();
    _v.copy(pos);
    // always spawn on the main connected nav component (authored spawns can sit in sealed alcoves/courtyards)
    let c = nav.nearestWalkable(pos.x, pos.z, 4, true);
    if (c < 0) c = nav.nearestWalkable(pos.x, pos.z, 16, true);
    const here = nav.cellAt(pos.x, pos.z);
    if (c >= 0 && !nav.isMain(here)) _v.set(nav.cx(c % nav.nx), nav.floor[c], nav.cz((c / nav.nx) | 0));
    else _v.y = nav.floorAt(pos.x, pos.z, pos.y);
    const e = new Enemy(this, _v, yaw);
    this.enemies.push(e);
    (squad ?? this.createSquad()).add(e);
    e.holdUntil = this.game.time + (e.squad.members.length - 1) * 0.35; // bound out one at a time
    const pl = this.game.player;
    if (opts.alert !== false && pl?.position && pl.alive !== false) {
      e.perception.inform(pl.position, { noise: 2 });
      e.think(0); // immediate cover query: never idle in the open after spawning
    }
    return e;
  }

  clearEnemies() {
    for (const e of this.enemies) { e.squad?.remove(e); e.dispose(); }
    this.enemies.length = 0;
    this.squads.length = 0;
    for (const c of this.cover.points) c.owner = null;
  }

  setWaves(on) { this.wavesEnabled = on; }

  // ------------------------------------------------------------ waves / game flow
  startWave(n) {
    this.wave = n;
    this.waveTotal = 4 + 2 * (n - 1);
    this.toSpawn = this.waveTotal;
    this.phase = 'active';
    this.spawnCd = 0;
    this.huntT = 0;
    this.game.events.emit('game:wave', { wave: n, enemies: this.waveTotal });
  }

  /**
   * Spawn point for a squad: authored enemySpawns plus nav-sampled points on the enemy side of the player,
   * 38–60 m out and out of the player's sight, so squads reach the 15–35 m band within seconds.
   */
  _pickSpawn() {
    const spawns = this.game.world?.enemySpawns ?? [];
    const player = this.game.player;
    const eye = player?.eye, pp = player?.position;
    const cands = this._spawnCands ?? (this._spawnCands = []);
    cands.length = 0;
    const nav = this.nav;
    for (const s of spawns) if (!nav || nav.nearestWalkable(s.pos.x, s.pos.z, 3, true) >= 0) cands.push({ pos: s.pos, yaw: s.yaw });
    if (nav && pp) {
      // "enemy side": from the player toward the authored spawns' centroid (or −Z)
      let fx = 0, fz = -1;
      if (spawns.length) {
        let cx = 0, cz = 0; for (const s of spawns) { cx += s.pos.x; cz += s.pos.z; }
        cx = cx / spawns.length - pp.x; cz = cz / spawns.length - pp.z;
        const l = Math.hypot(cx, cz); if (l > 5) { fx = cx / l; fz = cz / l; }
      }
      for (let k = 0; k < 14; k++) {
        const a = Math.atan2(fx, fz) + (this.rng() - 0.5) * 1.6, r = 40 + this.rng() * 18;
        const c = nav.nearestWalkable(pp.x + Math.sin(a) * r, pp.z + Math.cos(a) * r, 3, true);
        if (c < 0 || nav.clear[c] < 0.8) continue;
        cands.push({ pos: new THREE.Vector3(nav.cx(c % nav.nx), nav.floor[c], nav.cz((c / nav.nx) | 0)), yaw: Math.atan2(fx, fz) + Math.PI, gen: true });
      }
    }
    if (!cands.length) return null;
    let best = null, bestScore = -Infinity;
    for (const s of cands) {
      let score = this.rng() * 3;
      if (eye) {
        const d = Math.hypot(s.pos.x - eye.x, s.pos.z - eye.z);
        if (d < 25) score -= 60;
        _s.set(s.pos.x, s.pos.y + 1.5, s.pos.z);
        if (this.los.clear(eye, _s)) score -= d < 37 ? 40 : 5; // don't pop in where the player is looking (far haze is ok)
        score -= Math.abs(d - 40) * 0.9;
        if (s === this._lastSpawn) score -= 6;              // spread squads out
        if (this.corridor && Math.abs(s.pos.x - this.corridor.x) > this.corridor.half - 1) score -= 80; // fire teams start in the street
      }
      if (score > bestScore) { bestScore = score; best = s; }
    }
    this._lastSpawn = best;
    return best;
  }

  _spawnBatch() {
    const alive = this.enemies.length;
    const slots = Math.min(this.toSpawn, this.maxAlive - alive);
    if (slots <= 0) return;
    const sp = this._pickSpawn();
    if (!sp) { this.toSpawn = 0; return; }
    // fill an under-strength squad first when trickling in 1–2 reinforcements
    let n = Math.min(4, slots);
    if (n < 3 && this.toSpawn > n) return; // wait for room for a proper squad unless it's the tail of the wave
    const squad = this.createSquad();
    for (let i = 0; i < n; i++) {
      const p = _e.copy(sp.pos);
      if (this.nav) {
        for (let t = 0; t < 10; t++) {
          if (!this.nav.randomPoint(sp.pos.x, sp.pos.z, 4 + t * 0.5, this.rng, p)) continue;
          if (!this.nav.isMain(this.nav.cellAt(p.x, p.z))) continue;
          if (this.corridor && Math.abs(p.x - this.corridor.x) > this.corridor.half - 1 && Math.abs(sp.pos.x - this.corridor.x) <= this.corridor.half) continue;
          if (!this.los.clearXYZ(sp.pos.x, sp.pos.y + 1, sp.pos.z, p.x, p.y + 1, p.z)) continue; // same space as the spawn (not through a wall)
          if (squad.members.every((m) => Math.hypot(m.pos.x - p.x, m.pos.z - p.z) > 3.6)) break;
        }
      }
      this.spawnEnemy(p, sp.yaw ?? Math.PI, squad);
    }
    this.toSpawn -= n;
    this._updateHuntGoal(squad);
    // squads come in hot: they know roughly where the player is and immediately bound cover-to-cover toward them
    squad.alerted = true; squad.contactTime = this.game.time;
    const pp = this.game.player?.position;
    
  }

  _updateHuntGoal(squad) {
    const p = this.game.player?.position;
    if (!p) return;
    const nav = this.nav;
    const a = this.rng() * Math.PI * 2, r = 3 + this.rng() * 7;
    const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    const c = nav ? nav.nearestWalkable(x, z, 6) : -1;
    if (c >= 0) squad.huntGoal.set(nav.cx(c % nav.nx), nav.floor[c], nav.cz((c / nav.nx) | 0));
    else squad.huntGoal.set(x, 0, z);
    squad.hasHuntGoal = true;
  }

  updateFlow(dt) {
    if (!this.wavesEnabled) return;
    this.phaseT -= dt;
    switch (this.phase) {
      case 'pregame':
      case 'intermission':
        if (this.phaseT <= 0) this.startWave(this.wave + 1);
        break;
      case 'active':
        this.spawnCd -= dt;
        if (this.toSpawn > 0 && this.spawnCd <= 0) { this._spawnBatch(); this.spawnCd = 2.5; }
        if (this.toSpawn <= 0 && this.enemies.length === 0) { this.phase = 'intermission'; this.phaseT = 7; }
        this.huntT -= dt;
        if (this.huntT <= 0) {
          this.huntT = 7;
          const pp = this.game.player?.position;
          for (const s of this.squads) {
            this._updateHuntGoal(s);
            // director "radio": squads that lost the player get a fresh, noisy fix so the pressure never stalls
            if (pp && this.game.time - s.lastSeenTime > 8) for (const e of s.members) if (!e.perception.canSee) e.perception.inform(pp, { noise: 5 });
          }
        }
        break;
      case 'dead':
        if (this.phaseT <= 0) {
          this.clearEnemies();
          if (this.game.player?.respawn) this.game.player.respawn();
          else this.game.events.emit('player:respawn', {});
          this.wave = Math.max(0, this.wave - 1); // restart the same wave
          this.phase = 'intermission'; this.phaseT = 2;
        }
        break;
    }
  }

  onPlayerDied() {
    if (this.phase === 'dead') return;
    this.phase = 'dead'; this.phaseT = 3;
  }

  onEnemyDied(e, headshot, by) {
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    e.squad?.remove(e);
    if (e.squad && !e.squad.members.length) { const k = this.squads.indexOf(e.squad); if (k >= 0) this.squads.splice(k, 1); }
    const byPlayer = !by || by === this.game.player || by.isPlayer || !by.isEnemy;
    if (byPlayer) {
      this.kills++;
      this.score += 100 + (headshot ? 50 : 0);
      this.game.events.emit('game:score', { score: this.score, kills: this.kills });
    }
    this.game.events.emit('enemy:died', { entity: e, headshot, by });
  }

  // ------------------------------------------------------------ senses (events)
  onPlayerNoise(ev) {
    if (ev.ownerTag !== 'player' || !this.enemies.length) return;
    const radius = ev.suppressed ? 14 : 75;
    const pos = this.game.player?.position ?? ev.pos;
    for (const e of this.enemies) {
      const d = e.pos.distanceTo(ev.pos);
      if (d > radius) continue;
      e.perception.inform(pos, { noise: d * 0.06 });
    }
  }
  onFootstep(ev) {
    const p = this.game.player?.position;
    if (!p || !this.enemies.length) return;
    const r = ev.crouch ? 5 : ev.sprint ? 22 : 12;
    for (const e of this.enemies) {
      if (e.perception.canSee) continue;
      const d = e.pos.distanceTo(p);
      if (d < r) e.perception.inform(p, { noise: d * 0.1 });
    }
  }
  onImpact(ev) {
    if (ev.ownerTag !== 'player' || !this.enemies.length || !ev.point) return;
    for (const e of this.enemies) {
      const dx = ev.point.x - e.pos.x, dy = ev.point.y - (e.pos.y + 1.1), dz = ev.point.z - e.pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 3.5 * 3.5) continue;
      e.suppression = Math.min(2, e.suppression + (d2 < 1.5 * 1.5 ? 0.45 : 0.25));
      const pp = this.game.player?.position;
      if (pp) e.perception.inform(pp, { instant: true });
    }
  }

  // ------------------------------------------------------------ tactics helpers
  /** Steering separation from other enemies (and the player) within ~1.4 m. */
  separation(self, out) {
    out.set(0, 0, 0);
    const R = 1.4, RS = 4.8; // hard personal space / squad spacing
    for (const o of this.enemies) {
      if (o === self || !o.alive) continue;
      const dx = self.pos.x - o.pos.x, dz = self.pos.z - o.pos.z, d2 = dx * dx + dz * dz;
      if (d2 > RS * RS || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      if (d < R) { const k = (R - d) / R; out.x += dx / d * k * 2.2; out.z += dz / d * k * 2.2; }
      // spread out while moving: lateral + longitudinal push, stronger for the one behind
      const k2 = (RS - d) / RS * 1.6;
      out.x += dx / d * k2; out.z += dz / d * k2;
    }
    const p = this.game.player?.position;
    if (p) {
      const dx = self.pos.x - p.x, dz = self.pos.z - p.z, d2 = dx * dx + dz * dz;
      if (d2 < 1.3 * 1.3 && d2 > 1e-6) { const d = Math.sqrt(d2), k = (1.3 - d) / 1.3; out.x += dx / d * k * 2.5; out.z += dz / d * k * 2.5; }
    }
    // never push into blocked nav cells
    if (this.nav && (out.x || out.z) && !this.nav.isWalkable(self.pos.x + out.x * 0.3, self.pos.z + out.z * 0.3)) out.set(0, 0, 0);
    return out;
  }

  /**
   * Flank destination: around the threat at a >65° angle from the anchor's bearing, 8–18 m out, standing LOS
   * to the threat on arrival. Writes into out, returns true on success.
   */
  planFlank(e, out) {
    const nav = this.nav, p = e.perception;
    if (!nav || !p.hasLastKnown) return false;
    const P = p.lastKnown;
    const pe = _e.set(P.x, P.y + 1.55, P.z);
    const anc = e.squad?.anchorPos(e) ?? e.pos;
    let ax = anc.x - P.x, az = anc.z - P.z; const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
    const base = Math.atan2(ax, az);
    const cands = [];
    for (let k = 0; k < 18; k++) {
      const side = k % 2 ? 1 : -1;
      const off = side * THREE.MathUtils.degToRad(75 + this.rng() * 60);
      const r = 8 + this.rng() * 10;
      const cx = P.x + Math.sin(base + off) * r, cz = P.z + Math.cos(base + off) * r;
      const c = nav.nearestWalkable(cx, cz, 1.5);
      if (c < 0) continue;
      const x = nav.cx(c % nav.nx), z = nav.cz((c / nav.nx) | 0);
      const vx = x - P.x, vz = z - P.z, vl = Math.hypot(vx, vz);
      if (vl < 6) continue;
      const ang = Math.acos(THREE.MathUtils.clamp((vx * ax + vz * az) / vl, -1, 1));
      if (ang < THREE.MathUtils.degToRad(68)) continue;
      let score = Math.hypot(x - e.pos.x, z - e.pos.z) * 0.35 + Math.abs(vl - 12) * 0.3;
      if (nav.clear[c] < 1.3) score -= 2; // end next to cover
      cands.push({ x, y: nav.floor[c], z, score });
    }
    cands.sort((a, b) => a.score - b.score);
    for (let i = 0; i < cands.length && i < 7; i++) {
      const c = cands[i];
      _s.set(c.x, c.y + 1.55, c.z);
      if (this.los.clear(_s, pe)) { out.set(c.x, c.y, c.z); return true; }
    }
    return false;
  }

  // ------------------------------------------------------------ system hooks
  fixedUpdate(dt) {
    for (let i = 0; i < this.enemies.length; i++) this.enemies[i].fixedUpdate(dt);
  }

  update(dt) {
    const t0 = performance.now();
    if (this._navWanted && !this.noai) { this._navWanted = false; this.ensureNav(); }
    this.updateFlow(dt);
    this.nav?.update();
    for (const s of this.squads) s.update(dt);
    // iterate over a copy-free index loop (enemies may die during update)
    for (let i = this.enemies.length - 1; i >= 0; i--) this.enemies[i]?.update(dt);
    this.debug?.update(dt);
    this.stats.aiMs = performance.now() - t0;
  }
}
