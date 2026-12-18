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
    id: 'ar', name: 'KESTREL AR-9', short: 'KESTREL', slot: 0, auto: true, mode: 'AUTO', cls: 'ASSAULT RIFLE', action: 'bolt', style: 'mag',
    stats: { damage: 62, fireRate: 68, range: 70, mobility: 58, control: 66 }, eject: 0.55,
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
    id: 'pistol', name: 'WARDEN P-12', short: 'WARDEN', slot: 1, auto: false, mode: 'SEMI', cls: 'HANDGUN', action: 'slide', style: 'mag',
    stats: { damage: 45, fireRate: 52, range: 32, mobility: 92, control: 74 }, eject: 0.42,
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
  smg: {
    id: 'smg', name: 'VESPER SMG-9', short: 'VESPER', slot: 0, auto: true, mode: 'AUTO', cls: 'SUBMACHINE GUN', action: 'bolt', style: 'mag',
    stats: { damage: 44, fireRate: 86, range: 36, mobility: 84, control: 72 }, eject: 0.4,
    rpm: 900, mag: 32, reserve: 224, speed: 410, gravityScale: 1,
    damage: 22, falloff: [{ dist: 0, mult: 1 }, { dist: 10, mult: 0.88 }, { dist: 22, mult: 0.62 }, { dist: 40, mult: 0.45 }],
    tracerEvery: 0,
    hipSpread: 1.5, hipSpreadMax: 3.8, bloomPerShot: 0.2, bloomDecay: 7.0, adsSpread: 0.06,
    moveSpread: 0.7, airSpread: 2.5, crouchMult: 0.8,
    recoil: makePattern(32, 2207, { v0: 0.0052, vGrow: 0.00012, vMax: 0.0075, hWalk: 0.0075, hBias: -0.0004 }),
    firstShotMult: 1.2, adsRecoilMult: 0.68, hipRecoilMult: 1.0,
    kick: { z: 0.018, rotX: 0.035, rotRand: 0.03, adsMult: 0.5 },
    adsTime: 0.15, adsFov: 0.8, adsSens: 0.82, adsMove: 0.88,
    reload: { tactical: { duration: 1.75, magout: 0.36, magin: 1.12 }, empty: { duration: 2.2, magout: 0.36, magin: 1.12, bolt: 1.7 } },
    raiseTime: 0.32, lowerTime: 0.22, sprintOutTime: 0.15,
  },
  shotgun: {
    id: 'shotgun', name: 'BRAMBLE 12 PUMP', short: 'BRAMBLE', slot: 0, auto: false, mode: 'PUMP', cls: 'SHOTGUN', action: 'pump', style: 'shell',
    stats: { damage: 94, fireRate: 22, range: 14, mobility: 70, control: 48 }, eject: 0.7,
    rpm: 96, cycle: 0.62, mag: 8, reserve: 32, speed: 380, gravityScale: 1, pellets: 9, pelletSpread: 4.2, pelletSpreadAds: 3.0,
    damage: 15, falloff: [{ dist: 0, mult: 1 }, { dist: 6, mult: 0.95 }, { dist: 14, mult: 0.5 }, { dist: 28, mult: 0.18 }],
    tracerEvery: 0,
    hipSpread: 4.2, hipSpreadMax: 4.8, bloomPerShot: 0.3, bloomDecay: 3.0, adsSpread: 3.0,
    moveSpread: 0.6, airSpread: 1.5, crouchMult: 0.9,
    recoil: makePattern(8, 811, { v0: 0.045, vGrow: 0, vMax: 0.05, hWalk: 0.02, hBias: 0 }),
    firstShotMult: 1.0, adsRecoilMult: 0.8, hipRecoilMult: 1.0,
    kick: { z: 0.06, rotX: 0.22, rotRand: 0.05, adsMult: 0.6 },
    adsTime: 0.24, adsFov: 0.85, adsSens: 0.86, adsMove: 0.85,
    reload: { start: 0.38, perShell: 0.52, insertAt: 0.32, pump: 0.6, tactical: { duration: 0 }, empty: { duration: 0 } },
    raiseTime: 0.45, lowerTime: 0.28, sprintOutTime: 0.2,
  },
  sniper: {
    id: 'sniper', name: 'MARROW .338 LR', short: 'MARROW', slot: 0, auto: false, mode: 'BOLT', cls: 'SNIPER RIFLE', action: 'boltAction', style: 'mag', scope: 6,
    stats: { damage: 98, fireRate: 12, range: 96, mobility: 34, control: 40 }, eject: 0.85,
    rpm: 57, cycle: 1.05, mag: 5, reserve: 30, speed: 920, gravityScale: 1,
    damage: 105, falloff: [{ dist: 0, mult: 1 }, { dist: 80, mult: 1 }, { dist: 160, mult: 0.92 }],
    tracerEvery: 1,
    hipSpread: 7.0, hipSpreadMax: 9, bloomPerShot: 2, bloomDecay: 3.0, adsSpread: 0.0,
    moveSpread: 3.0, airSpread: 6.0, crouchMult: 0.8,
    recoil: makePattern(5, 3301, { v0: 0.06, vGrow: 0, vMax: 0.06, hWalk: 0.015, hBias: 0 }),
    firstShotMult: 1.0, adsRecoilMult: 0.7, hipRecoilMult: 1.0,
    kick: { z: 0.06, rotX: 0.2, rotRand: 0.03, adsMult: 0.3 },
    adsTime: 0.36, adsFov: 1 / 6, adsSens: 0.22, adsMove: 0.6,
    reload: { tactical: { duration: 2.6, magout: 0.55, magin: 1.6 }, empty: { duration: 3.3, magout: 0.55, magin: 1.6, bolt: 2.55 } },
    raiseTime: 0.6, lowerTime: 0.36, sprintOutTime: 0.32,
  },
  lmg: {
    id: 'lmg', name: 'BRUTUS LMG-7', short: 'BRUTUS', slot: 0, auto: true, mode: 'AUTO', cls: 'LIGHT MACHINE GUN', action: 'bolt', style: 'mag',
    stats: { damage: 66, fireRate: 64, range: 78, mobility: 22, control: 46 }, eject: 0.6,
    rpm: 660, mag: 100, reserve: 300, speed: 860, gravityScale: 1,
    damage: 31, falloff: [{ dist: 0, mult: 1 }, { dist: 40, mult: 0.88 }, { dist: 80, mult: 0.75 }],
    tracerEvery: 3,
    hipSpread: 3.6, hipSpreadMax: 7.5, bloomPerShot: 0.28, bloomDecay: 4.0, adsSpread: 0.05,
    moveSpread: 2.4, airSpread: 5.0, crouchMult: 0.7,
    recoil: makePattern(100, 5591, { v0: 0.0095, vGrow: 0.00018, vMax: 0.0135, hWalk: 0.012, hBias: 0.0007 }),
    firstShotMult: 1.3, adsRecoilMult: 0.66, hipRecoilMult: 1.1,
    kick: { z: 0.026, rotX: 0.055, rotRand: 0.035, adsMult: 0.45 },
    adsTime: 0.42, adsFov: 0.72, adsSens: 0.7, adsMove: 0.6,
    reload: { tactical: { duration: 4.6, magout: 1.0, magin: 2.9 }, empty: { duration: 5.3, magout: 1.0, magin: 2.9, bolt: 4.45 } },
    raiseTime: 0.72, lowerTime: 0.4, sprintOutTime: 0.34,
  },
  revolver: {
    id: 'revolver', name: 'RAVEN .44 MAG', short: 'RAVEN', slot: 1, auto: false, mode: 'DA', cls: 'REVOLVER', action: 'revolver', style: 'mag',
    stats: { damage: 82, fireRate: 26, range: 52, mobility: 82, control: 36 }, eject: 0,
    rpm: 170, mag: 6, reserve: 42, speed: 430, gravityScale: 1,
    damage: 62, falloff: [{ dist: 0, mult: 1 }, { dist: 20, mult: 0.86 }, { dist: 45, mult: 0.66 }],
    tracerEvery: 0,
    hipSpread: 2.2, hipSpreadMax: 5.5, bloomPerShot: 1.6, bloomDecay: 4.0, adsSpread: 0.05,
    moveSpread: 1.2, airSpread: 3.0, crouchMult: 0.8,
    recoil: makePattern(6, 6161, { v0: 0.038, vGrow: 0, vMax: 0.04, hWalk: 0.016, hBias: 0 }),
    firstShotMult: 1.0, adsRecoilMult: 0.75, hipRecoilMult: 1.0,
    kick: { z: 0.04, rotX: 0.32, rotRand: 0.05, adsMult: 0.6 },
    adsTime: 0.18, adsFov: 0.84, adsSens: 0.85, adsMove: 0.9,
    reload: { tactical: { duration: 2.15, magout: 0.62, magin: 1.45 }, empty: { duration: 2.15, magout: 0.62, magin: 1.45 } },
    raiseTime: 0.32, lowerTime: 0.22, sprintOutTime: 0.15,
  },
};

export const WEAPON_ORDER = ['ar', 'pistol'];
export const PRIMARIES = ['ar', 'smg', 'shotgun', 'sniper', 'lmg'];
export const SECONDARIES = ['pistol', 'revolver'];
export const ALL_WEAPONS = [...PRIMARIES, ...SECONDARIES];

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
