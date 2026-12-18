import * as THREE from 'three';

const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _t = new THREE.Vector3();
const CROUCH_HEAD = 1.0, STAND_HEAD = 1.58;

/**
 * Cover database: world.coverPoints (authored) + points auto-generated from the nav grid along obstacle edges.
 * Each entry: { pos, normal, height:'low'|'high', id, owner:Enemy|null, generated:boolean, side:0|1|-1 }
 */
export class CoverSystem {
  constructor(director) {
    this.director = director;
    this.points = [];
    this._cand = [];
    this.stats = { lastRays: 0 };
  }

  rebuild(nav, authored = []) {
    const old = new Map(this.points.map((c) => [c.src, c.owner]));
    this.points.length = 0;
    for (const c of authored) this._add(c.pos, c.normal, c.height ?? 'low', false, c);
    if (nav) this._generate(nav);
    for (const c of this.points) c.owner = old.get(c.src) ?? null;
  }

  _add(pos, normal, height, generated, src) {
    const n = _t.set(normal.x, 0, normal.z);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    n.normalize();
    this.points.push({ pos: new THREE.Vector3(pos.x, pos.y, pos.z), normal: n.clone(), height, generated,
      id: this.points.length, owner: null, src: src ?? null });
  }

  /** Auto cover: walkable cells hugging an obstacle; height classified by a downward ray over the obstacle. */
  _generate(nav) {
    const { physics } = this.director.game;
    const R = physics.R;
    const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    const flags = R.QueryFilterFlags.EXCLUDE_SENSORS;
    const grp = this.director.los.grpWorld;
    const spacing = 2.6, minAuthored = 1.6;
    const placed = [];
    for (const c of this.points) placed.push(c.pos);
    const nx = nav.nx, cell = nav.cell;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let added = 0;
    for (let iz = 1; iz < nav.nz - 1; iz++) for (let ix = 1; ix < nx - 1; ix++) {
      const i = iz * nx + ix;
      if (!nav.walk[i] || nav.clear[i] > 0.55) continue;
      const x = nav.cx(ix), z = nav.cz(iz);
      // obstacle direction: first blocked cell within 3 cells along an axis
      let ox = 0, oz = 0;
      for (const [dx, dz] of dirs) {
        for (let s = 1; s <= 3; s++) {
          const jx = ix + dx * s, jz = iz + dz * s;
          if (!nav.inside(jx, jz)) break;
          const j = jz * nx + jx;
          if (!nav.walk[j]) { ox = dx; oz = dz; break; }
        }
        if (ox || oz) break;
      }
      if (!ox && !oz) continue;
      let ok = true;
      for (const p of placed) { const ddx = p.x - x, ddz = p.z - z; if (ddx * ddx + ddz * ddz < spacing * spacing) { ok = false; break; } }
      if (!ok) continue;
      // obstacle height ~0.7 m beyond the agent position
      const fx = nav.floor[i];
      ray.origin.x = x + ox * 0.75; ray.origin.y = fx + 3.2; ray.origin.z = z + oz * 0.75;
      const hit = physics.world.castRay(ray, 3.4, true, flags, grp);
      if (!hit) continue;
      const top = fx + 3.2 - (hit.timeOfImpact ?? hit.toi) - fx;
      let height;
      if (top >= 0.8 && top <= 1.35) height = 'low';
      else if (top >= 1.7) height = 'high';
      else continue;
      // the obstacle must be narrow enough to matter as cover? (walls count: LOS test decides per threat)
      _p.set(x, fx, z); _q.set(ox, 0, oz);
      this._add(_p, _q, height, true, null);
      placed.push(this.points[this.points.length - 1].pos);
      if (++added > 420) return;
    }
  }

  release(enemy) {
    if (enemy.cover) { if (enemy.cover.owner === enemy) enemy.cover.owner = null; enemy.cover = null; }
  }
  reserve(enemy, cp) {
    this.release(enemy);
    cp.owner = enemy; enemy.cover = cp;
  }

  /** Is a cover point protected against a threat eye position (crouched head for low, standing head for high)? */
  protects(cp, threatEye) {
    const h = cp.height === 'low' ? CROUCH_HEAD : STAND_HEAD;
    _p.set(cp.pos.x, cp.pos.y + h, cp.pos.z);
    if (this.director.los.clear(threatEye, _p)) return false;
    // body too (cheap second ray at chest)
    _p.y = cp.pos.y + 0.6;
    return !this.director.los.clear(threatEye, _p);
  }

  /**
   * Choose a cover point for `enemy` against `threat` (eye position).
   * opts: { mode:'default'|'advance'|'retreat', exclude: cp, maxTravel, minThreat, maxThreat }
   */
  find(enemy, threat, opts = {}) {
    const mode = opts.mode ?? 'default';
    const role = enemy.role;
    const ep = enemy.pos;
    const maxTravel = opts.maxTravel ?? (mode === 'advance' ? 22 : mode === 'approach' ? 32 : 26);
    // staggered depth bands by role (anchor hangs back, riflemen mid, flanker close)
    let lo = role === 'anchor' ? 20 : role === 'flanker' ? 10 : 13, hi = role === 'anchor' ? 33 : role === 'flanker' ? 22 : 25;
    if (mode === 'advance') { lo = 5; hi = Math.max(8, Math.min(16, ep.distanceTo(threat) - 5)); }
    const curD = Math.hypot(ep.x - threat.x, ep.z - threat.z);
    if (mode === 'approach') { lo = 15; hi = 33; }
    const minThreat = opts.minThreat ?? 4.5;
    const mates = enemy.squad?.members ?? [];
    const nav = this.director.nav;
    const cand = this._cand; cand.length = 0;
    const cor = role !== 'flanker' ? this.director.corridor : null;
    const curThreatD = Math.hypot(ep.x - threat.x, ep.z - threat.z);
    for (const cp of this.points) {
      if (cp === opts.exclude) continue;
      if (cor && Math.abs(cp.pos.x - cor.x) > cor.half + 1) continue; // fire teams fight from street-side cover
      if (cp.owner && cp.owner !== enemy && cp.owner.alive) continue;
      const tx = threat.x - cp.pos.x, tz = threat.z - cp.pos.z;
      const td = Math.hypot(tx, tz);
      if (td < minThreat || td > 48) continue;
      const travel = Math.hypot(cp.pos.x - ep.x, cp.pos.z - ep.z);
      if (travel > maxTravel) continue;
      const facing = (tx * cp.normal.x + tz * cp.normal.z) / td;
      if (facing < 0.35) continue;
      if ((mode === 'advance' || mode === 'approach') && td > curThreatD - 3) continue;
      if (mode === 'approach' && (td < lo || td > hi)) continue;
      // squad spacing >= 4 m from mates' positions / reserved cover
      let spaced = true;
      for (const m of mates) {
        if (m === enemy || !m.alive) continue;
        const mp = m.cover ? m.cover.pos : m.pos;
        const ddx = mp.x - cp.pos.x, ddz = mp.z - cp.pos.z;
        if (ddx * ddx + ddz * ddz < 16) { spaced = false; break; }
      }
      if (!spaced) continue;
      if (nav && !nav.isWalkable(cp.pos.x, cp.pos.z) && nav.nearestWalkable(cp.pos.x, cp.pos.z, 0.8) < 0) continue;
      let s = travel * (mode === 'advance' ? 0.45 : mode === 'approach' ? 0.15 : 0.8);
      s += Math.max(0, lo - td, td - hi) * 1.4;
      s += (1 - facing) * 5;
      if (cp.generated) s += 1.0; // prefer authored cover
      if (cp.height === 'high' && role === 'anchor') s += 1.5; // anchors like firing over low walls
      // don't run toward / across the threat to reach cover
      if (mode === 'default') {
        const ax = cp.pos.x - ep.x, az = cp.pos.z - ep.z;
        const toT = (ax * (threat.x - ep.x) + az * (threat.z - ep.z)) / (curThreatD + 1e-3);
        if (toT > 0) s += toT * 0.6;
      }
      if (cp === enemy.cover) s -= 2; // stickiness
      cand.push(s, cp.id);
    }
    // partial selection of best candidates, validate with LOS (ray budget)
    let rays = 0, best = null, fallback = null;
    const order = [];
    for (let i = 0; i < cand.length; i += 2) order.push(i);
    order.sort((a, b) => cand[a] - cand[b]);
    // non-flankers must end up where they can fight (street-side cover with a peek line), so search harder for it
    const needPeek = role !== 'flanker';
    const budget = needPeek ? 34 : 18;
    for (let k = 0; k < order.length && rays < budget; k++) {
      const cp = this.points[cand[order[k] + 1]];
      rays += 2;
      if (!this.protects(cp, threat)) continue;
      // prefer cover we can actually fight from (peek over / lean around with LOS to the threat)
      this._preparePeek(cp, threat); rays += 2;
      if (cp.peekOk) { best = cp; break; }
      if (!fallback) fallback = cp;
      if (!needPeek && rays > 12 && fallback) break;
    }
    if (!best && fallback) { best = fallback; this._preparePeek(best, threat); }
    this.stats.lastRays = rays;
    return best;
  }

  /** Decide how to peek from a cover point: 'stand' over low cover, or lean side (-1/1) around high cover. */
  _preparePeek(cp, threat) {
    const los = this.director.los;
    if (cp.height === 'low') {
      _p.set(cp.pos.x, cp.pos.y + STAND_HEAD, cp.pos.z);
      cp.side = 0;
      cp.peekOk = los.clear(_p, threat);
      return;
    }
    // high: try stepping out to either side (perpendicular to normal)
    const rx = -cp.normal.z, rz = cp.normal.x;
    cp.side = 0; cp.peekOk = false;
    for (const s of [1, -1]) {
      _p.set(cp.pos.x + rx * s * 0.75, cp.pos.y + STAND_HEAD, cp.pos.z + rz * s * 0.75);
      const nav = this.director.nav;
      if (nav && !nav.isWalkable(_p.x, _p.z)) continue;
      if (los.clear(_p, threat)) { cp.side = s; cp.peekOk = true; return; }
    }
  }
}
