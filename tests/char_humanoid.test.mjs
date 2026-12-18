import { arena } from './char_util.mjs';
export default async function ({ open, assert, log }) {
  const page = await open('noai');
  await arena(page);
  const r = await page.evaluate(async () => {
    const { Humanoid } = await import('/src/characters/Humanoid.js');
    const g = window.__game, A = window.__arena, V = g.camera.position.constructor;
    const step = (n) => window.__step(n, 1 / 60, false);
    const out = {};
    // --- hitbox ray tests
    const ent = { hits: [], takeDamage(i) { this.hits.push(i); return {}; } };
    const h = new Humanoid(g, { entity: ent, variant: 0 });
    h.setTransform(new V(A.OX, 0, A.OZ), 0);
    for (let i = 0; i < 5; i++) { h.update(1 / 60, { velocity: new V(), aimYaw: 0, aimPitch: 0, aiming: false }); step(1); }
    const ray = (y, x = 0) => { const hit = g.physics.raycast(new V(A.OX + x, y, A.OZ - 5), new V(0, 0, 1), 10); return hit?.meta?.part ?? null; };
    out.parts = { head: ray(1.72), torso: ray(1.35), pelvis: ray(0.92, 0.0), leg: ray(0.45, 0.1), neck: ray(h._wp[3].y + 0.03) };
    out.side = (() => { const hit = g.physics.raycast(new V(A.OX + 5, 1.25, A.OZ), new V(-1, 0, 0), 10); return hit?.meta?.part; })();
    out.entityOk = (() => { const hit = g.physics.raycast(new V(A.OX, 1.35, A.OZ - 5), new V(0, 0, 1), 10); return hit?.meta?.entity === ent; })();
    const mz = h.getMuzzle(new V()), ey = h.getEye(new V());
    out.muzzle = mz.toArray().map((v) => +v.toFixed(2)); out.eye = ey.toArray().map((v) => +v.toFixed(2));
    // --- walk: feet should not slide (planted foot world-stationary during stance)
    let pos = new V(A.OX + 4, 0, A.OZ + 10); const vel = new V(0, 0, -1.6); h.setTransform(pos, 0);
    let maxSlide = 0; const prevFoot = [null, null];
    for (let i = 0; i < 180; i++) {
      pos.addScaledVector(vel, 1 / 60); h.setTransform(pos, 0); h.update(1 / 60, { velocity: vel, aimYaw: 0, aimPitch: 0 });
      if (i > 60) for (const [k, b] of [[0, 13], [1, 16]]) {
        const fp = h._wp[b];
        if (fp.y < 0.085 && prevFoot[k]) maxSlide = Math.max(maxSlide, Math.hypot(fp.x - prevFoot[k].x, fp.z - prevFoot[k].z));
        prevFoot[k] = fp.y < 0.085 ? fp.clone() : null;
      }
    }
    out.footSlidePerFrame = maxSlide;
    // perf: 10 humanoids
    const hs = [];
    for (let i = 0; i < 10; i++) { const x = new Humanoid(g, { entity: ent, variant: i % 6 }); x.setTransform(new V(A.OX - 10 + i * 2, 0, A.OZ + 20), 0); hs.push(x); }
    const v2 = new V(0.5, 0, -3);
    let t0 = performance.now();
    for (let f = 0; f < 60; f++) for (const x of hs) x.update(1 / 60, { velocity: v2, aimYaw: 0.3, aimPitch: 0.1, aiming: f % 2 === 0, firing: true });
    out.ms10 = (performance.now() - t0) / 60;
    // --- ragdolls: kill 10
    for (const [i, x] of hs.entries()) x.die({ part: ['head', 'torso', 'leg', 'arm', 'pelvis'][i % 5], dir: new V(Math.sin(i), 0, -Math.cos(i)), point: x._wp[2].clone(), force: 40 + i * 8 });
    h.die({ part: 'torso', dir: new V(0, 0, -1), force: 60 });
    out.ragCount = g._ragdollMgr.list.length;
    let maxDuring = 0;
    for (let f = 0; f < 240; f++) { step(1); for (const rd of g._ragdollMgr.list) for (const b of rd.bodies) { const lv = b.linvel(); maxDuring = Math.max(maxDuring, Math.hypot(lv.x, lv.y, lv.z)); } }
    let minY = 9, maxV = 0, nan = false, frozen = 0;
    for (const rd of g._ragdollMgr.list) { if (rd.frozen) frozen++; for (const b of rd.bodies) { const t = b.translation(), lv = b.linvel(); if (![t.x, t.y, t.z].every(Number.isFinite)) nan = true; minY = Math.min(minY, t.y); maxV = Math.max(maxV, Math.hypot(lv.x, lv.y, lv.z)); } }
    out.rag = { minY, maxV, nan, frozen, maxDuring, n: g._ragdollMgr.list.length };
    out.hitboxesGone = g.physics.raycast(new V(A.OX, 1.35, A.OZ - 5), new V(0, 0, 1), 10)?.meta?.entity !== ent;
    return out;
  });
  log(JSON.stringify(r));
  assert(r.parts.head === 'head' && r.parts.torso === 'torso' && r.parts.pelvis === 'pelvis' && r.parts.leg === 'leg' && r.parts.neck === 'neck', `parts ${JSON.stringify(r.parts)}`);
  assert(r.side === 'arm' || r.side === 'torso', `side ${r.side}`);
  assert(r.entityOk, 'entity meta');
  assert(r.footSlidePerFrame < 0.012, `foot slide ${r.footSlidePerFrame}`);
  assert(r.ms10 < 1.5, `10 humanoids ms ${r.ms10}`);
  assert(r.ragCount === 8, `cap ${r.ragCount}`);
  assert(!r.rag.nan && r.rag.minY > -0.1 && r.rag.maxV < 0.3, `ragdoll ${JSON.stringify(r.rag)}`);
  await page.close();
}
