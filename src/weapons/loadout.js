import { PRIMARIES, SECONDARIES } from './defs.js';

// Loadout persistence (localStorage, guarded — private mode / disabled storage must not break the game).
const KEY = 'marketstreet.loadout.v1';
export const DEFAULT_LOADOUT = ['ar', 'pistol'];

export function loadLoadout() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(v) && PRIMARIES.includes(v[0]) && SECONDARIES.includes(v[1])) return [v[0], v[1]];
  } catch { /* ignore */ }
  return DEFAULT_LOADOUT.slice();
}
export function saveLoadout(l) {
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* ignore */ }
}
