# Engine contracts (read before touching any subsystem)

Stack: Three.js r187, Rapier 0.21 (`@dimforge/rapier3d-compat`), Vite, plain ES modules (no TypeScript).
**No external assets.** Every mesh, texture and sound is generated in code. No fetched images/models/audio files, no CDN.

## Art direction (shared target)
Modern Call of Duty (MW2019 / MWII / MWIII) look: a fictional **Middle-Eastern/Mediterranean market street ("souk")**
at **dusk / blue hour** — the sun has nearly set (deep-orange raking key at ~10°, long shadows), blue-purple sky and
fog haze, and the street is carried by warm practicals: festoon string lights, brass lanterns, backlit shop signs,
lit windows and fake light pools on cobblestone. Cooler desaturated plaster facades with teal/terracotta accents,
jewel-tone checked awnings, rolled-steel shutters, market stalls, scanned barrels/crates, produce, hanging cables,
satellite dishes, AC units, signage with invented text (never real brands), parked/burnt/covered cars, sandbags,
Jersey barriers. Enemies must stay readable: cool hemisphere + camera fill, never pitch black.
Photoreal-leaning, grounded, gritty: dirt/grime gradients at wall bases, edge wear, roughness variation, no flat colours,
no "programmer art" primitives left un-detailed. Deterministic: use `game.rng` (seeded) for all procedural variation.

## Coordinates & units
- Metres, **Y up**, street ground at y = 0 (sidewalks/kerbs y = 0.15).
- Street runs along **Z**, from z = −60 to z = +60 (~120 m). Road ~9 m wide (x ∈ [−4.5, 4.5]), sidewalks to x = ±8,
  building facades start at |x| ≈ 8, buildings extend to |x| ≈ 20. Side alleys allowed. Playable bounds ≈ x ∈ [−24, 24], z ∈ [−64, 64].
- Player spawns near z = +55 facing −Z. Enemies spawn at the −Z end and side alleys.
- Yaw convention (player, camera, humanoids): forward = (−sin yaw, 0, −cos yaw); yaw 0 looks down −Z. Camera rotation.order = 'YXZ'.
- Humans: ~1.80 m tall. Player capsule radius 0.35, eye 1.62 m standing / 1.05 crouched.

## Game object (`src/core/Game.js`)
`game.renderer, scene, camera, physics, events, input, rng, params, time, materials, lighting, post, audio, perf,
world, ballistics, player, weapons, hud, ai`. Systems implement any of `fixedUpdate(dt)` (60 Hz, before physics step),
`update(dt)`, `lateUpdate(dt)`. Update order: perf, lighting, audio, world, ballistics, player, weapons, hud, ai, post.
`game.paused` stops simulation. `game.headless` = harness mode (loop stopped).

## Physics (`src/core/Physics.js`)
- Groups `G.WORLD | PLAYER | ENEMY | HITBOX | RAGDOLL | DEBRIS | TRIGGER`; `groups(member, filterMask)`.
- `BULLET_MASK = WORLD|HITBOX|DEBRIS|RAGDOLL`. Enemy shots add `G.PLAYER`.
- Every collider SHOULD have meta: `physics.setMeta(collider, { surface, entity?, part?, cover?, vaultable?, penetrable? })`.
  surfaces: `concrete asphalt metal wood glass plaster fabric dirt flesh cardboard tile plastic`.
- Helpers: `addStaticBox(center, half, meta, rot?)`, `addStaticBoxFromMesh(mesh, meta)`, `addStaticTrimesh(mesh, meta)`,
  `raycast(origin, dir, maxDist, {mask, excludeCollider, excludeBody, predicate, includeSensors}) → {toi, point, normal, collider, meta} | null`,
  `hasLineOfSight(a, b)`. Raw Rapier: `physics.R`, `physics.world`.

## Geometry helpers (`src/core/geom.js`)
- `worldBox(w,h,d)`, `worldUV(geometry)` — **all architecture uses world-scale UVs: 1 UV unit = 1 metre.**
- `StaticBatcher` — merge static meshes per material (draw-call budget). Material key `"name"` or `"name|{json opts}"`.

## Materials (`game.materials`, owner: FX agent)
`get(name, opts?)` → shared `MeshStandardMaterial` (or physical). `surfaceOf(name)` → physics surface string.
Names: `asphalt concrete sidewalk plaster plaster_painted brick wood wood_dark metal metal_painted rust glass fabric tile
cardboard plastic dirt rubber skin cloth_uniform gear cobble sand rooftile awning`. opts: `{ color?: hex tint, variant?: int }` (e.g. painted plaster colour,
awning fabric colour). Textures are procedural (canvas/GPU), tile at world scale (texture repeat assumes 1 UV = 1 m; the
material decides texels-per-metre). `await materials.ready()` is called before first frame.

## World (`game.world`, returned by `buildMap(game)`, owner: Map agent)
```
{ bounds: Box3, playerSpawn: {pos, yaw}, enemySpawns: [{pos, yaw}],
  coverPoints: [{ pos: Vector3 (standing spot on the ground, behind cover), normal: Vector3 (points from cover toward
                  the side the threat is on, i.e. the direction you'd peek), height: 'low'|'high' }],
  navBounds: Box3 (ground-floor walkable region the AI may grid), surfaceAt(point) → surface,
  interiors: [Box3] (enterable rooms, for audio reverb / lighting), update?(dt) }
```
Doorways ≥ 1.4 m wide, ≥ 2.2 m tall. Low cover 0.9–1.15 m (vaultable, meta.vaultable=true), high cover ≥ 1.7 m.

## Player (`game.player`, owner: Character agent)
`position` (feet), `velocity`, `yaw`, `pitch`, `eye` (world eye Vector3), `collider`, `health`, `maxHealth`, `alive`,
`state { grounded, sprinting, crouching, sliding, mantling, speed, leaning }`,
`addRecoil(pitchRad, yawRad)` (camera kick, player handles recovery), `setAimState({fovScale, sensScale, moveScale})`,
`canFire()` (false while sprinting/mantling/dead), `shake(intensity, duration)`, `takeDamage({amount, dir, point, source})`,
`teleport(pos, yaw, pitch)`, `respawn()`. Player owns camera transform + FOV (base vertical FOV 72° × fovScale).
Player collider meta: `{ surface: 'flesh', entity: player, part: 'torso' }`, group `G.PLAYER`.

## Humanoid (`src/characters/Humanoid.js`, owner: Character agent; used by AI)
```
new Humanoid(game, { entity, variant: int, weapon: 'ar' })  // entity receives damage via hitbox meta
.root (Group; position = feet; faces local −Z at yaw 0)   .alive
.setTransform(pos, yaw)
.update(dt, { velocity: Vector3(world), aimYaw, aimPitch, crouch: 0..1, aiming: bool, firing: bool, lean: -1..1 })
.getMuzzle(outV3) / .getEye(outV3)          // world positions
.hitboxes: colliders with meta { surface:'flesh', entity, part: 'head'|'neck'|'torso'|'pelvis'|'arm'|'leg' }
.hitReact({ part, dir, point, force })      // additive flinch, no state change
.die({ part, dir, point, force })           // converts to Rapier ragdoll; auto-cleanup (max ~8 ragdolls)
.dispose()
```

## Ballistics (`game.ballistics`, owner: Weapons agent)
`fire({ origin, dir, speed (m/s), damage, falloff?: [{dist, mult}], gravityScale=1, owner, ownerTag:'player'|'enemy',
weaponId, mask?, excludeCollider?, predicate?, tracer?: bool })` — simulated projectile with travel time & drop, swept
raycasts per frame. On hit: `meta.entity?.takeDamage({ amount, part, point, dir, source: owner, sourceTag, weaponId, normal })`
which returns `{ killed, headshot }`. Emits `bullet:impact`; for player shots also `hit:confirm`.

## Damage
Part multipliers live in the **receiver** (Enemy.takeDamage): head ×2.2 (CoD-like), neck ×1.5, torso ×1, pelvis ×1, limbs ×0.8.

## Events (`game.events.on/emit`) — payload fields
| event | payload |
|---|---|
| `weapon:fire` | `{ pos, dir, weaponId, ownerTag, owner, suppressed }` |
| `weapon:reload` | `{ stage: 'start'|'magout'|'magin'|'bolt'|'end'|'cancel', weaponId, ownerTag }` |
| `weapon:dryfire` `weapon:switch` `weapon:ads` | `{ weaponId, on? }` |
| `weapon:shell` | `{ pos, surface }` (casing hits ground) |
| `bullet:impact` | `{ point, normal, surface, entity, ownerTag, dir }` |
| `bullet:whiz` | `{ point, dir }` (enemy round passing within ~2 m of player) |
| `hit:confirm` | `{ entity, part, killed, headshot, damage }` (player's hits only) |
| `player:damaged` | `{ amount, fromDir, health }` |
| `player:died` `player:respawn` | `{}` |
| `player:footstep` | `{ surface, speed, crouch, sprint }` |
| `player:jump` `player:land` `player:mantle` `player:slide` | `{ impact? }` |
| `enemy:footstep` | `{ pos, surface }` |
| `enemy:callout` | `{ pos, kind: 'contact'|'reloading'|'flank'|'grenade'|'mandown' }` |
| `enemy:died` | `{ entity, headshot, by }` |
| `game:wave` | `{ wave, enemies }` · `game:score` `{ score, kills }` · `game:pause` / `game:resume` / `game:ready` |
| `fx:explosion` | `{ pos, radius }` |

## Performance budget (enforced)
- Typical gameplay view: **≤ 250 draw calls**, **≤ 1.2 M triangles**, JS `tick` without render **≤ 3 ms** (measured
  in harness) with 10 live enemies. Target 60 fps @1080p on a mid-range GPU (GTX 1660 / M1 class), 120+ high end.
- One shadow-casting directional light (cascaded or player-following), shadow map ≤ 2048². Point lights are pooled
  (max ~4 dynamic for flashes), no per-shot light allocation. No per-frame allocations in hot paths (reuse vectors).
- Merge static geometry (StaticBatcher), InstancedMesh for repeated props, share materials, LOD/cull small props by distance.

## Harness (headless Chrome + SwiftShader; loop stopped)
- `node scripts/shot.mjs shots/x.png "cam=x,y,z,yawDeg,pitchDeg&noai" [steps]` → PNG + `{calls, tris, jsUpdateMs}` + console errors.
- `node scripts/shot.mjs --spec file.json` for many shots; `node scripts/test.mjs tests/foo.test.mjs` for scripted tests.
- In page: `window.__game`, `__step(n, dt, render)`, `__render()`, `game.input.simKey/simButton/simMouseMove`.
- SwiftShader is a CPU rasterizer: absolute FPS there is meaningless; budgets are calls/tris/JS ms.
- URL params: `cam`, `seed`, `noai` (AI must skip spawning), `perf=1` (overlay), `quality=low|medium|high`, `god`.
