import * as THREE from 'three';
import { G, groups } from '../core/Physics.js';

// Ledge detection + scripted traversal for mantle (climb onto) and vault (hop over low cover).
// Detection uses horizontal probe rays to find a facing wall, a downward ray to find its top surface, then capsule
// overlap tests + shape casts along the traversal path so the move can never end inside geometry.

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _fw = new THREE.Vector3(), _hit = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const MASK = G.WORLD | G.ENEMY;

export const MANTLE = {
  minH: 0.45, maxH: 2.05, vaultMaxH: 1.15, reach: 0.9,
  vaultTime: 0.45, mantleTimeLow: 0.55, mantleTimeHigh: 0.72,
};

function ray(p, origin, dir, len) {
  return p.game.physics.raycast(origin, dir, len, { mask: MASK, includeSensors: false, excludeCollider: p.collider });
}

function shapeFits(p, center, stand) {
  const w = p.game.physics.world;
  let blocked = false;
  w.intersectionsWithShape(center, p._ident, stand ? p._shapeStand : p._shapeCrouch, () => { blocked = true; return false; },
    p._flags, p._moveFilter, p.collider);
  return !blocked;
}

function pathClear(p, from, to, stand) {
  const w = p.game.physics.world;
  _d.subVectors(to, from);
  if (_d.lengthSq() < 1e-6) return true;
  const hit = w.castShape(from, p._ident, _d, stand ? p._shapeStand : p._shapeCrouch, 0.0, 1.0, true,
    p._flags, p._moveFilter, p.collider);
  return !hit;
}

/** Fills L with {type:'vault'|'mantle', height, rise, over, top, wallDist}. Returns true if traversal possible. */
export function detectLedge(p, L) {
  const r = 0.35;
  const c = p._center;
  const feetY = c.y - p._hh - r - 0.02;
  _fw.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));

  // 1) facing wall within reach
  let best = null, bestToi = Infinity;
  for (let h = 0.3; h <= 2.01; h += 0.24) {
    _o.set(c.x, feetY + h, c.z);
    const hit = ray(p, _o, _fw, r + MANTLE.reach);
    if (hit && Math.abs(hit.normal.y) < 0.4 && hit.normal.x * _fw.x + hit.normal.z * _fw.z < -0.45 && hit.toi < bestToi) {
      bestToi = hit.toi; best = hit;
    }
  }
  if (!best) return false;
  _hit.copy(best.point);

  // 2) top surface
  const startY = feetY + MANTLE.maxH + 0.25;
  _o.set(_hit.x + _fw.x * 0.14, startY, _hit.z + _fw.z * 0.14);
  const top = ray(p, _o, DOWN, startY - (feetY + 0.2));
  if (!top || top.toi < 0.02 || top.normal.y < 0.7) return false;
  const topY = top.point.y;
  const height = topY - feetY;
  if (height < MANTLE.minH || height > MANTLE.maxH) return false;

  const hhS = 1.8 / 2 - r, hhC = 1.2 / 2 - r;
  // 3) rise position (in front of the wall, capsule feet just above the top)
  const pullIn = Math.max(0, Math.min(0.12, bestToi - r - 0.04));
  L.rise.set(c.x + _fw.x * pullIn, topY + hhS + r + 0.06, c.z + _fw.z * pullIn);
  let stand = true;
  if (!shapeFits(p, L.rise, true)) {
    // try crouched rise (low ceiling above the ledge)
    L.rise.y = topY + hhC + r + 0.06;
    if (!shapeFits(p, L.rise, false)) return false;
    stand = false;
  }
  // vertical rise path must be clear
  _a.copy(c);
  if (!stand) { _a.y = c.y - (p._hh - hhC); }
  if (!pathClear(p, _a, L.rise, stand)) return false;

  // 4) vault: low obstacle with a drop on the far side
  L.type = null;
  if (height <= MANTLE.vaultMaxH) {
    for (let d = 0.3; d <= 1.3; d += 0.2) {
      _o.set(_hit.x + _fw.x * (0.14 + d), topY + 0.3, _hit.z + _fw.z * (0.14 + d));
      const g = ray(p, _o, DOWN, 3.5);
      if (!g || g.point.y < topY - 0.35) {
        // far edge found: travel just past it, staying above the top surface
        L.over.set(_o.x + _fw.x * (r + 0.1), L.rise.y, _o.z + _fw.z * (r + 0.1));
        if (shapeFits(p, L.over, stand) && pathClear(p, L.rise, L.over, stand)) { L.type = 'vault'; }
        break;
      }
    }
  }
  if (!L.type) {
    // mantle onto the top surface
    L.over.set(_hit.x + _fw.x * (r + 0.2), L.rise.y, _hit.z + _fw.z * (r + 0.2));
    if (!shapeFits(p, L.over, stand)) {
      if (!stand) return false;
      L.over.y = topY + hhC + r + 0.06; L.rise.y = L.over.y;
      if (!shapeFits(p, L.over, false) || !shapeFits(p, L.rise, false)) return false;
      stand = false;
    }
    if (!pathClear(p, L.rise, L.over, stand)) return false;
    L.type = 'mantle';
  }
  L.stand = stand;
  L.top = topY; L.height = height; L.wallDist = bestToi - r;
  return true;
}

const smooth = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - (1 - t) * (1 - t);

export class MantleMove {
  constructor() {
    this.active = false; this.t = 0; this.type = null; this.duration = 0.6; this.split = 0.5;
    this.p0 = new THREE.Vector3(); this.p1 = new THREE.Vector3(); this.p2 = new THREE.Vector3();
    this.height = 0; this.progress = 0;
  }
  start(p, L) {
    this.active = true; this.t = 0; this.type = L.type; this.height = L.height;
    this.p0.copy(p._center); this.p1.copy(L.rise); this.p2.copy(L.over);
    if (L.type === 'vault') { this.duration = MANTLE.vaultTime; this.split = 0.42; }
    else {
      this.duration = THREE.MathUtils.lerp(MANTLE.mantleTimeLow, MANTLE.mantleTimeHigh, THREE.MathUtils.clamp((L.height - 1.0) / 0.8, 0, 1));
      this.split = 0.58;
    }
    if (!L.stand) { p.state.crouching = true; p._crouchToggle = true; p._setCapsule(1.2); this.p0.copy(p._center); }
  }
  /** Advances; writes the capsule centre to `out`. Returns true when finished. */
  step(p, dt, out) {
    this.t = Math.min(1, this.t + dt / this.duration);
    this.progress = this.t;
    const s = this.split;
    if (this.t < s) {
      const k = this.type === 'vault' ? easeOut(this.t / s) : smooth(this.t / s);
      // rise: vertical first, slight forward drift late in the pull
      out.x = this.p0.x + (this.p1.x - this.p0.x) * k;
      out.z = this.p0.z + (this.p1.z - this.p0.z) * k;
      out.y = this.p0.y + (this.p1.y - this.p0.y) * k;
    } else {
      const k = smooth((this.t - s) / (1 - s));
      out.x = this.p1.x + (this.p2.x - this.p1.x) * k;
      out.z = this.p1.z + (this.p2.z - this.p1.z) * k;
      out.y = this.p1.y + (this.p2.y - this.p1.y) * k;
    }
    if (this.t >= 1) { this.active = false; return true; }
    return false;
  }
}
