import * as THREE from 'three';
import { ALLEYS, SIDEWALK_X, BACK_X, KERB_H, ROAD_HALF, BUILDINGS } from './layout.js';

// Cover point generation + validation against the JS-side collider registry (exact OBBs, no physics step needed).

const CAPSULE_R = 0.36;

/** distance in XZ from point to a yawed rectangle (0 if inside) + vertical overlap check done by caller */
function distXZ(b, x, z) {
  const c = Math.cos(-(b.rotY || 0)), s = Math.sin(-(b.rotY || 0));
  const dx = x - b.c.x, dz = z - b.c.z;
  // inverse yaw rotation (three rotY: x' = x c + z s ; z' = -x s + z c)
  const lx = dx * c + dz * s, lz = -dx * s + dz * c;
  const ox = Math.max(0, Math.abs(lx) - b.h.x), oz = Math.max(0, Math.abs(lz) - b.h.z);
  return Math.hypot(ox, oz);
}
/** ray (origin o, unit dir d, maxT) vs yawed box -> t or Infinity */
export function rayBox(b, o, d, maxT) {
  if (!b.c) { // AABB-only record (ramp)
    return rayAABB(b.min, b.max, o, d, maxT);
  }
  const c = Math.cos(-(b.rotY || 0)), s = Math.sin(-(b.rotY || 0));
  const ox = o.x - b.c.x, oz = o.z - b.c.z, oy = o.y - b.c.y;
  const lo = { x: ox * c + oz * s, y: oy, z: -ox * s + oz * c };
  const ld = { x: d.x * c + d.z * s, y: d.y, z: -d.x * s + d.z * c };
  return rayAABB({ x: -b.h.x, y: -b.h.y, z: -b.h.z }, b.h, lo, ld, maxT);
}
function rayAABB(min, max, o, d, maxT) {
  let t0 = 0, t1 = maxT;
  for (const k of ['x', 'y', 'z']) {
    if (Math.abs(d[k]) < 1e-9) { if (o[k] < min[k] || o[k] > max[k]) return Infinity; continue; }
    let a = (min[k] - o[k]) / d[k], bb = (max[k] - o[k]) / d[k];
    if (a > bb) { const t = a; a = bb; bb = t; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, bb);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

export function groundY(x, z) {
  return Math.abs(x) < ROAD_HALF ? 0 : KERB_H;
}

function blocked(boxes, x, z, y0, y1, r = CAPSULE_R) {
  for (const b of boxes) {
    if (b.max.y < y0 || b.min.y > y1) continue;
    if (x < b.min.x - r || x > b.max.x + r || z < b.min.z - r || z > b.max.z + r) continue;
    if (!b.c) return true;
    if (distXZ(b, x, z) < r) return true;
  }
  return false;
}

export function generateCoverPoints(kit, navBounds) {
  const out = [];
  const boxes = kit.boxes;
  const tmpO = new THREE.Vector3(), tmpD = new THREE.Vector3();
  const tryPoint = (x, z, gy, nx, nz, h) => {
    if (x < navBounds.min.x + 0.4 || x > navBounds.max.x - 0.4 || z < navBounds.min.z + 0.4 || z > navBounds.max.z - 0.4) return false;
    if (blocked(boxes, x, z, gy + 0.12, gy + 1.7)) return false;
    // cover must be within ~1.3 m along the normal, at crouch chest height
    tmpO.set(x, gy + 0.55, z); tmpD.set(nx, 0, nz).normalize();
    let best = Infinity;
    for (const b of boxes) { const t = rayBox(b, tmpO, tmpD, 1.3); if (t < best) best = t; }
    if (best > 1.3) return false;
    for (const p of out) if (p.pos.distanceToSquared(tmpO.set(x, gy, z)) < 0.55 * 0.55) return false;
    out.push({ pos: new THREE.Vector3(x, gy, z), normal: new THREE.Vector3(nx, 0, nz).normalize(), height: h >= 1.65 ? 'high' : 'low' });
    return true;
  };
  for (const o of kit.coverObjs) {
    const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
    // local axes: X -> (c, -s), Z -> (s, c) (three rotY)
    const ax = [c, -s], az = [s, c];
    const faces = [
      { n: ax, t: az, half: o.hx, len: o.hz },
      { n: [-ax[0], -ax[1]], t: az, half: o.hx, len: o.hz },
      { n: az, t: ax, half: o.hz, len: o.hx },
      { n: [-az[0], -az[1]], t: ax, half: o.hz, len: o.hx },
    ];
    for (const f of faces) {
      if (o.sides === 'long' && f.len < Math.max(o.hx, o.hz) - 1e-3) continue;
      if (f.len < 0.3) continue;
      const n = Math.max(1, Math.floor((f.len * 2) / 1.25));
      for (let i = 0; i < n; i++) {
        const off = n === 1 ? 0 : -f.len + 0.45 + i * (f.len * 2 - 0.9) / (n - 1);
        for (const dist of [0.5, 0.7]) {
          const x = o.cx + f.n[0] * (f.half + dist) + f.t[0] * off;
          const z = o.cz + f.n[1] * (f.half + dist) + f.t[1] * off;
          const gy = o.gy > 0.5 ? o.gy : groundY(x, z);
          if (tryPoint(x, z, gy, -f.n[0], -f.n[1], o.h)) break;
        }
      }
    }
  }
  // building corners at alley mouths (high cover): stand in the alley beside the wall, peek along the street
  for (const A of ALLEYS) {
    const s = A.s;
    for (const x of [s * (SIDEWALK_X + 0.7), s * (BACK_X - 0.7)]) {
      tryPoint(x, A.z0 + 0.55, KERB_H, 0, -1, 3);
      tryPoint(x, A.z1 - 0.55, KERB_H, 0, 1, 3);
    }
  }
  return out;
}

/** Interior window/door cover: points behind window sills inside enterable buildings */
export function addInteriorCover(out, kit, pts) {
  const boxes = kit.boxes;
  for (const p of pts) {
    if (blocked(boxes, p.pos.x, p.pos.z, p.pos.y + 0.12, p.pos.y + 1.6)) continue;
    out.push(p);
  }
}
