// Weapon definitions (fictional weapons — invented names, no real brands).
// Angles in radians unless suffixed Deg; distances in metres; times in seconds.

/** Deterministic CoD-style recoil pattern: vertical climb + horizontal random walk that drifts. */
function makePattern(n, seed, { v0, vGrow, vMax, hWalk, hBias }) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = [];
  let h = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.min(vMax, v0 + vGrow * i) * (0.85 + rnd() * 0.3);
    h = h * 0.55 + (rnd() - 0.5) * hWalk + hBias * (i > 6 ? 1 : 0.3);
    out.push([v, h]);
  }
  return out;
}

export const WEAPONS = {
  ar: {
    id: 'ar', name: 'KESTREL AR-9', short: 'KESTREL', slot: 0, auto: true, mode: 'AUTO',
    rpm: 750, mag: 30, reserve: 210, speed: 880, gravityScale: 1,
    damage: 29, falloff: [{ dist: 0, mult: 1 }, { dist: 32, mult: 0.86 }, { dist: 70, mult: 0.72 }],
    tracerEvery: 3,
    // spread (degrees, cone half-angle)
    hipSpread: 2.4, hipSpreadMax: 5.5, bloomPerShot: 0.32, bloomDecay: 6.0, adsSpread: 0.03,
    moveSpread: 1.6, airSpread: 4.0, crouchMult: 0.75,
    // recoil (camera kick, rad)
    recoil: makePattern(30, 9137, { v0: 0.0075, vGrow: 0.00022, vMax: 0.0115, hWalk: 0.0085, hBias: 0.0006 }),
    firstShotMult: 1.45, adsRecoilMult: 0.62, hipRecoilMult: 1.0,
    kick: { z: 0.024, rotX: 0.05, rotRand: 0.025, adsMult: 0.45 },
    adsTime: 0.23, adsFov: 0.72, adsSens: 0.74, adsMove: 0.78,
    reload: {
      tactical: { duration: 2.05, magout: 0.42, magin: 1.32 },
      empty: { duration: 2.65, magout: 0.42, magin: 1.32, bolt: 2.02 },
    },
    raiseTime: 0.42, lowerTime: 0.28, sprintOutTime: 0.22,
  },
  pistol: {
    id: 'pistol', name: 'WARDEN P-12', short: 'WARDEN', slot: 1, auto: false, mode: 'SEMI',
    rpm: 420, mag: 12, reserve: 72, speed: 375, gravityScale: 1,
    damage: 34, falloff: [{ dist: 0, mult: 1 }, { dist: 14, mult: 0.8 }, { dist: 30, mult: 0.62 }],
    tracerEvery: 0,
    hipSpread: 1.8, hipSpreadMax: 4.5, bloomPerShot: 0.9, bloomDecay: 5.0, adsSpread: 0.06,
    moveSpread: 1.0, airSpread: 3.0, crouchMult: 0.8,
    recoil: makePattern(12, 4411, { v0: 0.017, vGrow: 0.0004, vMax: 0.022, hWalk: 0.012, hBias: 0 }),
    firstShotMult: 1.0, adsRecoilMult: 0.7, hipRecoilMult: 1.0,
    kick: { z: 0.03, rotX: 0.16, rotRand: 0.04, adsMult: 0.55 },
    adsTime: 0.16, adsFov: 0.86, adsSens: 0.86, adsMove: 0.92,
    reload: {
      tactical: { duration: 1.45, magout: 0.3, magin: 0.95 },
      empty: { duration: 1.8, magout: 0.3, magin: 0.95, bolt: 1.38 },
    },
    raiseTime: 0.3, lowerTime: 0.22, sprintOutTime: 0.15,
  },
};

export const WEAPON_ORDER = ['ar', 'pistol'];

/** Damage multiplier at a travelled distance (piecewise linear over def.falloff). */
export function falloffMult(falloff, dist) {
  if (!falloff || !falloff.length) return 1;
  if (dist <= falloff[0].dist) return falloff[0].mult;
  for (let i = 1; i < falloff.length; i++) {
    const a = falloff[i - 1], b = falloff[i];
    if (dist <= b.dist) return a.mult + (b.mult - a.mult) * ((dist - a.dist) / (b.dist - a.dist));
  }
  return falloff[falloff.length - 1].mult;
}
