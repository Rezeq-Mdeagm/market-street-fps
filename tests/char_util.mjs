// Shared in-page helpers for char tests. Injected via page.evaluate.
export const ARENA = `
window.__arena = (function(){
  const g = window.__game, THREE_ = g.scene.constructor; // not used
  const P = g.physics, OX = 300, OZ = 300;
  const made = [];
  function box(cx, cy, cz, hx, hy, hz, meta = { surface: 'concrete' }) {
    P.addStaticBox({ x: OX + cx, y: cy, z: OZ + cz }, { x: hx, y: hy, z: hz }, meta);
    made.push([cx, cy, cz, hx, hy, hz]);
  }
  box(0, -0.5, 0, 40, 0.5, 40, { surface: 'concrete' });
  return { OX, OZ, box, made };
})();
`;
export async function arena(page) { await page.evaluate(ARENA); }
