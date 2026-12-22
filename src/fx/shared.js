import * as THREE from 'three';
// Uniform objects shared by every FX-managed material (same object instances => one update reaches all programs).
export const MAX_INTERIORS = 16;
export const MAX_BULBS = 12;

export const FX = {
  uFxMacro: { value: null },
  uFxIntMin: { value: Array.from({ length: MAX_INTERIORS }, () => new THREE.Vector3(1e5, 1e5, 1e5)) },
  uFxIntMax: { value: Array.from({ length: MAX_INTERIORS }, () => new THREE.Vector3(-1e5, -1e5, -1e5)) },
  uFxIntCount: { value: 0 },
  uFxIndoorAmb: { value: 0.34 },    // indirect light multiplier inside interiors (dusk: bulbs carry rooms)
  uFxBulbPos: { value: Array.from({ length: MAX_BULBS }, () => new THREE.Vector3()) }, // VIEW space, updated per frame
  uFxBulbCount: { value: 0 },
  uFxBulbCol: { value: new THREE.Color(1.0, 0.58, 0.26).multiplyScalar(20) },
  uFxWindowCol: { value: new THREE.Color(0.14, 0.18, 0.34) },  // blue-hour spill through windows (linear)
  uFxBulbRange: { value: 9.0 },
};
