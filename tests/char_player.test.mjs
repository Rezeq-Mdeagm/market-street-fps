import { arena } from './char_util.mjs';
export default async function ({ open, assert, log }) {
  const page = await open('noai');
  await arena(page);
  const r = await page.evaluate(async () => {
    const g = window.__game, p = g.player, I = g.input, A = window.__arena;
    const V = (x, y, z) => new g.camera.position.constructor(x, y, z);
    const step = (n) => window.__step(n, 1 / 60, false);
    const press = (k) => { I.simKey(k, true); step(1); I.simKey(k, false); };
    const out = {};
    const events = {};
    for (const e of ['player:footstep', 'player:jump', 'player:land', 'player:mantle', 'player:slide', 'player:damaged', 'player:died', 'player:respawn'])
      g.events.on(e, (d) => { (events[e] ??= []).push(d); });
    const at = (x, z, yaw = 0) => { p.teleport(V(A.OX + x, 0, A.OZ + z), yaw, 0); step(20); };
    // --- walk 2 s
    at(0, 20);
    let z0 = p.position.z; I.simKey('KeyW', true); step(60); const zm = p.position.z; step(60); I.simKey('KeyW', false);
    out.walk = z0 - p.position.z; out.walk2ndSec = zm - p.position.z; out.walkGrounded = p.state.grounded;
    out.steps = (events['player:footstep'] ?? []).length;
    step(30);
    // --- sprint 2 s
    at(0, 20); z0 = p.position.z; I.simKey('KeyW', true); I.simKey('ShiftLeft', true); step(120);
    out.sprintState = p.state.sprinting; out.canFireSprinting = p.canFire();
    I.simKey('ShiftLeft', false); I.simKey('KeyW', false);
    out.sprint = z0 - p.position.z; step(30);
    // --- crouch
    at(0, 20); const eyeStand = p.eye.y - p.position.y; press('KeyC'); step(40);
    out.crouchEyeDrop = eyeStand - (p.eye.y - p.position.y); out.crouching = p.state.crouching;
    z0 = p.position.z; I.simKey('KeyW', true); step(120); I.simKey('KeyW', false); out.crouchWalk = z0 - p.position.z;
    press('KeyC'); step(30); out.stoodUp = !p.state.crouching;
    // --- jump
    at(0, 20); let maxY = -1; press('Space');
    for (let i = 0; i < 90; i++) { step(1); maxY = Math.max(maxY, p.position.y); }
    out.jumpApex = maxY; out.jumpLanded = p.state.grounded; out.jumpEv = (events['player:jump'] ?? []).length;
    // --- wall: 4m tall, 0.3 thick wall at z = -2
    A.box(0, 2, -2, 3, 2, 0.15);
    at(0, 0); I.simKey('KeyW', true); step(180); I.simKey('KeyW', false);
    out.wallZ = p.position.z - A.OZ; // must stay > -2 + 0.15 + 0.35
    // --- mantle onto 1.0 m deep box (x=+8)
    A.box(8, 0.5, -2, 1, 0.5, 1.5);
    at(8, 0); I.simKey('KeyW', true); step(10); press('Space'); step(60); I.simKey('KeyW', false); step(20);
    out.mantle1 = { y: p.position.y, z: p.position.z - A.OZ, ev: events['player:mantle']?.at(-1) };
    // --- mantle onto 1.6 m ledge (x=-8)
    A.box(-8, 0.8, -3, 1.5, 0.8, 2);
    at(-8, 0); I.simKey('KeyW', true); step(10); press('Space'); let sawNoFire = false;
    for (let i = 0; i < 70; i++) { step(1); if (p.state.mantling && !p.canFire()) sawNoFire = true; }
    I.simKey('KeyW', false); step(20);
    out.mantle16 = { y: p.position.y, z: p.position.z - A.OZ, ev: events['player:mantle']?.at(-1), sawNoFire };
    // --- vault over thin 1.0 m cover (x=16)
    A.box(16, 0.5, -2, 1.2, 0.5, 0.2);
    at(16, 0); I.simKey('KeyW', true); step(10); press('Space'); step(60); I.simKey('KeyW', false); step(30);
    out.vault = { y: p.position.y, z: p.position.z - A.OZ, ev: events['player:mantle']?.at(-1) };
    // --- too high (3m) must not mantle
    A.box(-16, 1.5, -2, 1.5, 1.5, 1);
    at(-16, 0); const nM = (events['player:mantle'] ?? []).length; I.simKey('KeyW', true); step(10); press('Space'); step(60); I.simKey('KeyW', false);
    out.noMantleHigh = (events['player:mantle'] ?? []).length === nM; out.highY = p.position.y;
    // --- kerb / step 0.3
    A.box(24, 0.15, -3, 2, 0.15, 2); A.box(24, 0.3, -9, 2, 0.3, 4.5);
    at(24, 2); I.simKey('KeyW', true); step(150); I.simKey('KeyW', false); step(10);
    out.stepY = p.position.y; out.stepZ = p.position.z - A.OZ;
    at(26, 2); press('KeyC'); step(10); I.simKey('KeyW', true); step(200); I.simKey('KeyW', false); step(10);
    out.stepCrouchY = p.position.y; press('KeyC'); step(10);
    // --- slide
    at(-24, 20); I.simKey('KeyW', true); I.simKey('ShiftLeft', true); step(60); I.simKey('ShiftLeft', false);
    press('KeyC'); out.sliding = p.state.sliding; z0 = p.position.z;
    let slideFrames = 0; while (p.state.sliding && slideFrames < 120) { step(1); slideFrames++; }
    I.simKey('KeyW', false);
    out.slide = { dist: p.lastSlideDistance, frames: slideFrames, ev: (events['player:slide'] ?? []).length, crouchAfter: p.state.crouching };
    step(30);
    // --- ceiling blocks uncrouch: 1.4 m high slab
    A.box(-30, 1.55, 10, 2, 0.15, 2);
    at(-30, 14); press('KeyC'); step(10); I.simKey('KeyW', true); step(70); I.simKey('KeyW', false); step(5);
    press('KeyC'); step(10); out.underSlabCrouched = p.state.crouching; out.underSlabZ = p.position.z - A.OZ;
    // --- damage / regen / death / respawn
    at(0, 20); p.health = 100;
    const res = p.takeDamage({ amount: 60, dir: V(0, 0, 1), point: p.eye.clone() });
    out.dmg = { h: p.health, ev: events['player:damaged']?.at(-1), res };
    step(60 * 3); out.hAfter3 = p.health; step(60 * 2.5); out.hAfter55 = p.health;
    p.takeDamage({ amount: 150, dir: V(1, 0, 0) });
    out.dead = { alive: p.alive, died: (events['player:died'] ?? []).length, canFire: p.canFire() };
    const eyeBefore = p.eye.y - p.position.y; step(90); out.deathEyeH = p.eye.y - p.position.y; out.deathEyeBefore = eyeBefore;
    I.simKey('KeyW', true); const dz = p.position.z; step(30); I.simKey('KeyW', false); out.deadMoved = Math.abs(p.position.z - dz);
    p.respawn(); step(5);
    out.resp = { alive: p.alive, h: p.health, ev: (events['player:respawn'] ?? []).length, pos: p.position.toArray() };
    // --- recoil recovery
    at(0, 20); const p0 = p.pitch; for (let i = 0; i < 5; i++) { p.addRecoil(0.01, 0.002); step(6); }
    const pk = p.pitch; step(90); out.recoil = { kick: pk - p0, after: p.pitch - p0 };
    // --- aim state
    p.setAimState({ fovScale: 0.6, sensScale: 0.6, moveScale: 0.7 }); step(60); out.fovAds = g.camera.fov;
    p.setAimState({ fovScale: 1, sensScale: 1, moveScale: 1 }); step(60); out.fovHip = g.camera.fov;
    // perf of player update
    const t0 = performance.now(); for (let i = 0; i < 200; i++) { p.fixedUpdate(1 / 60); p.update(1 / 60); } out.playerMs = (performance.now() - t0) / 200;
    out.nan = [p.position.x, p.position.y, p.position.z, p.eye.x, p.eye.y].some(Number.isNaN);
    return JSON.parse(JSON.stringify(out));
  });
  log(JSON.stringify(r));
  assert(r.walk > 8.4 && r.walk < 9.6, `walk 2s ~9m got ${r.walk}`);
  assert(r.steps >= 3 && r.steps <= 7, `footsteps while walking ${r.steps}`);
  assert(r.sprint > 12.5 && r.sprintState && !r.canFireSprinting, `sprint ${r.sprint}`);
  assert(r.crouchEyeDrop > 0.45 && r.crouching, `crouch eye drop ${r.crouchEyeDrop}`);
  assert(r.crouchWalk > 4.5 && r.crouchWalk < 5.6, `crouch walk ${r.crouchWalk}`);
  assert(r.stoodUp, 'stand up');
  assert(r.jumpApex > 0.6 && r.jumpApex < 1.1 && r.jumpLanded && r.jumpEv >= 1, `jump apex ${r.jumpApex}`);
  assert(r.wallZ > -1.55, `wall blocks ${r.wallZ}`);
  assert(Math.abs(r.mantle1.y - 1.0) < 0.1 && r.mantle1.z < -1.0 && r.mantle1.ev?.type === 'mantle', `mantle 1.0 ${JSON.stringify(r.mantle1)}`);
  assert(Math.abs(r.mantle16.y - 1.6) < 0.1 && r.mantle16.z < -1.3 && r.mantle16.sawNoFire, `mantle 1.6 ${JSON.stringify(r.mantle16)}`);
  assert(r.vault.y < 0.1 && r.vault.z < -2.6 && r.vault.ev?.type === 'vault', `vault ${JSON.stringify(r.vault)}`);
  assert(r.noMantleHigh && r.highY < 0.1, 'no mantle on 3m wall');
  assert(Math.abs(r.stepY - 0.6) < 0.08 && r.stepZ < -5 && Math.abs(r.stepCrouchY - 0.6) < 0.08, `autostep ${r.stepY} ${r.stepZ}`);
  assert(r.sliding && r.slide.dist > 3.5 && r.slide.dist < 6.5 && r.slide.ev >= 1, `slide ${JSON.stringify(r.slide)}`);
  assert(r.underSlabCrouched, 'cannot stand under slab');
  assert(r.dmg.h === 40 && r.dmg.ev && r.dmg.ev.fromDir, 'damage');
  assert(r.hAfter3 === 40 && r.hAfter55 === 100, `regen ${r.hAfter3} ${r.hAfter55}`);
  assert(!r.dead.alive && r.dead.died === 1 && !r.dead.canFire, 'death');
  assert(r.deathEyeH < 0.5 && r.deadMoved < 0.05, `death cam ${r.deathEyeH} moved ${r.deadMoved}`);
  assert(r.resp.alive && r.resp.h === 100 && r.resp.ev === 1, 'respawn');
  assert(r.recoil.kick > 0.02 && r.recoil.after < r.recoil.kick * 0.6 && r.recoil.after > 0.005, `recoil ${JSON.stringify(r.recoil)}`);
  assert(Math.abs(r.fovAds - 72 * 0.6) < 1 && Math.abs(r.fovHip - 72) < 1, `fov ${r.fovAds} ${r.fovHip}`);
  assert(!r.nan, 'nan');
  await page.close();
}
