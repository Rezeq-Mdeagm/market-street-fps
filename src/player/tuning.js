import * as THREE from 'three';

export const PLAYER_TUNING = {
  radius: 0.35,
  heightStand: 1.8, heightCrouch: 1.2,
  eyeStand: 1.62, eyeCrouch: 1.05, eyeSlide: 0.86,
  walk: 4.6, sprint: 6.8, crouch: 2.6, backMul: 0.82, strafeMul: 0.92,
  groundAccel: 18, groundDecel: 16, airAccel: 5.5,
  gravity: 9.81 * 1.18,
  jumpSpeed: 4.35,                // ~0.82 m apex
  slideMinSpeed: 5.4, slideBoost: 8.6, slideA: 2.0, slideB: 0.9, slideEnd: 3.0, slideMaxTime: 1.05, slideCooldown: 0.35,
  stepHeight: 0.38, snap: 0.32, maxSlope: THREE.MathUtils.degToRad(50),
  regenDelay: 4.0, regenRate: 60,
  stride: { walk: 1.85, sprint: 2.25, crouch: 1.35 },
};
