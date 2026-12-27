# MARKET STREET — a procedural browser FPS

A playable first-person shooter inspired by modern Call of Duty, built with **Three.js r187**, **Rapier 0.21** physics
and **Vite**. Surfaces use photo-scanned CC0 textures and a photographed HDRI sky from Poly Haven. Guns and soldiers are
free CC-BY 4.0 models from Sketchfab (see [Credits](#credits)). Animation, sound, effects and the rest of the city are
generated in code. If any asset fails to load, the game falls back to its procedural version.
Hold a 120 m dusk / blue-hour souk street — lanterns, string lights and backlit signs against a blue-purple sky — against waves of squad-based AI.

![Firefight with three soldiers at dusk](docs/screenshots/combat.jpg)

## Screenshots

| | |
|---|---|
| ![Market stalls under string lights](docs/screenshots/market.jpg) | ![Setting sun at the far end of the street](docs/screenshots/sunset.jpg) |
| Market stalls under string lights | Setting sun, looking back up the street |
| ![The street with backlit shop signs](docs/screenshots/street.jpg) | ![Firing the KESTREL AR-9](docs/screenshots/ar_fire.jpg) |
| Backlit shop signs along the street | Firing the KESTREL AR-9 |
| ![Kill through the sniper scope](docs/screenshots/sniper.jpg) | ![Loadout picker](docs/screenshots/loadout.jpg) |
| Kill through the MARROW .338 scope | Loadout picker |

**Weapons**

| VESPER SMG-9 | BRAMBLE 12 |
|---|---|
| ![VESPER SMG-9](docs/screenshots/gun_smg.jpg) | ![BRAMBLE 12 shotgun](docs/screenshots/gun_shotgun.jpg) |
| **MARROW .338 LR** | **BRUTUS LMG-7** |
| ![MARROW .338 LR](docs/screenshots/gun_sniper.jpg) | ![BRUTUS LMG-7](docs/screenshots/gun_lmg.jpg) |
| **RAVEN .44 MAG** | |
| ![RAVEN .44 MAG](docs/screenshots/gun_revolver.jpg) | |

## Build & run

```bash
npm install
npm run dev        # http://127.0.0.1:5173  (hot reload)
npm run build      # production bundle in dist/
npm run preview    # serve dist/
```
Requires Node 18+ and a WebGL2 browser. Click **CLICK TO DEPLOY** to capture the mouse; **Esc** pauses.

## Controls

| Input | Action |
|---|---|
| W A S D | Move |
| Shift | Sprint (lowers weapon, cancels reload) |
| Space | Jump. Facing a ledge: vault (≤1.15 m) or mantle (up to 2 m) |
| C (toggle) / Ctrl (hold) | Crouch. While sprinting: slide |
| Q / E | Lean left / right |
| Left mouse | Fire |
| Right mouse (hold) | Aim down sights |
| R | Reload (tactical 2.05 s, empty 2.65 s with bolt release) |
| 1 / 2 / mouse wheel | Primary / secondary weapon |
| B | Open the loadout picker (also on the death screen) |
| Shift while scoped | Hold breath (sniper) |

Health regenerates after ~4 s without taking damage. When you die you respawn and the current wave restarts.

### Weapons & loadout

Pick a primary and a secondary on the start screen, or press **B** in game. The choice is saved in your browser.
A new choice applies at once before the first wave, between waves or while dead. Mid-wave, it applies on the next respawn.

| Weapon | Class | Notes |
|---|---|---|
| KESTREL AR-9 | Assault rifle | 750 RPM, 30 rounds, holo sight |
| VESPER SMG-9 | Submachine gun | 900 RPM, 32 rounds, fast aim, steep damage falloff |
| BRAMBLE 12 | Pump shotgun | 9 pellets, shell-by-shell reload that firing can interrupt |
| MARROW .338 LR | Bolt-action sniper | 5 rounds, one body shot kills, 6x scope with hold-breath steadying |
| BRUTUS LMG-7 | Light machine gun | 100-round belt, heavy recoil, long box swap |
| WARDEN P-12 | Pistol | Semi-auto, 12 rounds |
| RAVEN .44 MAG | Revolver | 6 rounds, swing-out cylinder with speedloader |

Each gun has its own procedural model, recoil pattern, reload animation and synthesized gunshot.

### URL options
`?quality=low|medium|high|ultra` · `?perf=1` (FPS / draw-call overlay) · `?adaptive=0` (lock quality) · `?difficulty=easy|normal|hard`
· `?god` · `?noai` · `?nowaves` · `?aidebug=1` (nav grid, paths, cover, AI states) · `?seed=N` · `?vol=0..1` · `?nopost`
· `?cam=x,y,z,yawDeg,pitchDeg` (spectate position, used by the render harness).

## Architecture

`src/core/` holds the game loop (60 Hz fixed physics step plus per-frame update), the Rapier wrapper with collision
groups and per-collider surface metadata, an event bus, input and geometry batching. **[CONTRACTS.md](CONTRACTS.md)**
defines every cross-subsystem API and event. Each subsystem was built by a separate agent against those contracts:

| Folder | Subsystem |
|---|---|
| `src/world/` | 120 m market street: 16 buildings (2–4 storeys), 3 enterable ground floors (café, through-shop, workshop with stairs to a balcony room), 6 cross alleys and 2 back alleys for flanking, 214 cover points, closed map edges, background skyline |
| `src/weapons/`, `src/hud/` | Procedural viewmodels and arms, spring-based sway, bob and kick, ADS, recoil patterns, spread bloom, reload state machine, pooled projectiles with travel time and gravity drop, penetration of thin walls, tracers, surface-specific impacts and decals, hitmarkers, killfeed, damage arcs, compass |
| `src/player/` | Rapier kinematic character controller: walk, sprint, crouch, slide, jump, vault/mantle, lean, camera rig with recoil recovery and shake, health and regen, death and respawn |
| `src/characters/` | Procedural soldiers in 3 uniform variants, procedural locomotion and aiming, per-bone hitboxes (head/neck/torso/pelvis/arm/leg), hit reactions, Rapier ragdolls with joint constraints (capped at 8) |
| `src/ai/` | Navigation grid built from physics queries, time-sliced A* with path smoothing, cover scoring checked against the threat's line of sight, perception with a reaction delay, 3–4-soldier squads with anchor/flanker roles and spacing, wave director and scoring |
| `src/fx/` | Seamless PBR textures baked on the GPU (21 materials), dusk sun and blue-hour sky with environment lighting, height fog, a player-following shadow map, half-res AO, bloom, colour grade, SMAA/FXAA, fully synthesized WebAudio (layered gunshots, street and room reverb, 3D enemy fire, whiz/crack, foley, ambience), living atmosphere (lantern motes, circling swifts, rooftop smoke), adaptive quality with dynamic resolution |

## Testing

`scripts/harness.mjs` runs headless Chrome (SwiftShader) against the Vite dev server with the game loop stopped, so
tests drive the simulation deterministically.

```bash
node scripts/test.mjs tests/*.test.mjs    # 18 behaviour suites (weapons_shots.test.mjs is a render helper needing WSPEC=spec.json)
node scripts/shot.mjs shots/x.png "cam=0,0,55,0,-2&noai" 30   # render + draw calls / triangles / JS ms
node scripts/film.mjs --video out.mp4 --dur 30                  # record a scripted gameplay take (needs ffmpeg)
```
Examples of what the tests check:
- Movement: walk 4.5 m/s, sprint faster, mantle onto 1.0 m and 1.6 m ledges, slide 4.1 m, no walking through walls.
- Ballistics: arrival delay and drop at 100 m and 300 m, damage falloff, no pool leaks after 2,000 shots.
- Reloads: stage timings and ammo counts for tactical and empty reloads.
- Characters: correct hit-part detection; ragdolls settle without NaNs.
- AI: A* through doorways, cover hidden from the player's eye, flanking angle 76–87°, no firing without line of sight, squad spacing.
- Map: collision coverage, doorway clearance, cover-point validity, spawns hidden from the player.

## Performance budget & trade-offs

Measured at player spawn on the real map (final build): **225 draw calls** (about 48 of them shadow), **0.85 M triangles**, and a JS tick of **0.6 ms** idle and **1–2.5 ms** with 10 live enemies in combat. The budget is ≤250 calls, ≤1.2 M triangles, ≤3 ms JS.
The target is 60 fps at 1080p on a GTX 1660 / M1-class GPU. Note that the harness uses a CPU rasterizer, so it could not measure real GPU frame rates; the
numbers above are the budget proxies.

| Preset | Draw calls | Post-processing |
|---|---|---|
| Ultra (default on capable GPUs) | ~244 | 2048² textures, 4096 shadow map, full-res AO, sun shafts, eye adaptation, extra facade and ground detail, denser soldiers |
| High | ~218–225 | Half-res AO, bloom, grade, SMAA |
| Medium | ~214 | No AO, FXAA |
| Low | ~205 | Grade only, textures baked at 0.5× |

Quality steps down automatically when frame time stays high. Ultra costs about +300 MB of GPU texture memory. Its JS frame time measured about 3.9 ms on the shared 2-core build machine, over the 3 ms target, so adaptive quality drops to high on weaker machines.

Trade-offs made for frame rate:
- **One shadow-casting sun**, with a 2048² map that follows the player and snaps to texels. Shadows cover about 72 m; fog hides the cut-off. Interior bulbs cast no shadows.
- **Static geometry is merged per material**, so the whole map is about 100 draw calls before shadows. Repeated props are instanced and small clutter is distance-culled. As a result, tinting is limited to a few colours per material.
- **AO works from depth only at half resolution.** It is cheap but can leave faint halos.
- **Box colliders for architecture.** Facade colliders are flat, so recessed windows stop bullets about 0.2 m early.
- **Pooling everywhere:** projectiles, tracers, 150 decals, particles, 4 flash lights, 48 audio voices with per-category caps, 8 ragdolls.
- **Startup cost buys zero downloads.** Texture baking takes about 2.3 s and audio synthesis about 4 s (in chunks after the first click) on the 2-core build machine.
- **AI navigates the ground floor only.** Upper floors are player-only vantage points. Pathfinding is time-sliced to about 1 ms per frame and line-of-sight checks are staggered.


## Atmosphere & performance upgrade

- **Living air:** warm lantern motes drift around the camera (GPU-wrapped, one draw call),
  a kettle of swifts circles a thermal above the rooftops with shader-flapped wings, and slow smoke columns rise
  from rooftops and wrecks. All procedural and deterministic from `?seed=`; counts scale with quality and vanish on low.
- **Richer grade:** local-contrast clarity in the grade pass, stronger split-tone (cool shadows / warm highlights),
  deeper AO and bloom, subtle chromatic aberration on high/ultra, and sun shafts now run on high as well as ultra.
- **Blue-hour light:** deep-orange setting sun at ~10°, blue-purple sky/fog, festoon string lights, brass lanterns,
  backlit signs, lit windows and warm light pools on cobblestone; cool fill keeps enemies readable. 16x anisotropic
  filtering on high/ultra so street textures stay sharp at grazing angles.
- **Faster under load:** dynamic resolution scaling (1.0 -> 0.85 -> 0.70) reacts within ~2 s of sustained slow frames
  before any quality preset is dropped, and shadow-map updates are throttled on medium (every 2nd frame) and low
  (every 3rd), the single biggest GPU saving on weaker hardware. `?perf=1` shows the current render scale.

## Visual review status (honest)

A separate critic agent that did not build the game reviewed it over **four rounds**. Each round it made its own renders,
judged each one first, then compared it with real MW2019 / MWII / MWIII frames (official screenshots and gameplay
thumbnails viewed in a cloud browser). Reference images could not be downloaded to the build machine, so the comparison was
side by side but **not truly blind**. The engineers fixed its findings between rounds (renders were saved to `shots/`, which is not committed; regenerate them with `scripts/shot.mjs`).

| Area | Round 1 | Round 2 | Round 3 | Round 4 (final) |
|---|---|---|---|---|
| Map & environment | 6 | 6.5 | 7 | **7 — pass** |
| Weapons, viewmodel, FX, HUD | 4 | 4.5 | 5 | **5.5 — borderline reject** |
| Characters & ragdolls | 3 | 4 | 4.5 | **5 — borderline reject** |
| AI as seen in frames | 3 | 6 | 5 | **6.5 — pass** |
| Lighting, materials, post | 6 | 6.5 | 6.5 | **6.5 — pass** |

The critic's final verdict: at a glance, in motion, it passes as a convincing stylised take on a modern CoD souk map.
Up close it still reads as a high-end indie game rather than MW-grade.

Bugs the critic found and that were fixed:
- the viewmodel arm "breaking apart" during sustained fire (brass casings spawning inside the arm, and the flash light blowing out the sleeve);
- enemies never reaching the street, because squads spawned in an alley dead-end;
- the viewmodel overlapping the ammo HUD;
- black slabs, scribble lines and blobs in the map;
- ragdoll line artifacts;
- a full-screen red wash at low health;
- reloads with no left hand.

After round 4, the weapons agent rebuilt the reload so the left hand swaps the mag, and the HUD/PostFX low-health effect was confined to the screen edges. The critic did not re-score those two fixes.

### Known gaps & issues
- **Characters** are built from procedural primitives. Limbs and plate carriers still read as stylised low-poly up close, with no cloth simulation or authored folds. This is the biggest fidelity gap against CoD's scanned assets.
- **Viewmodel:** the gun's materials are flat next to CoD's authored PBR. The gun gets large and canted mid-reload.
- **Props:** vehicles and sandbag walls are simpler than the reference clutter.
- **AI:** squad spacing averages 4.9–6.4 m while moving, but can briefly drop to 1–3 m. Navigation covers the ground floor only. No grenades.
- **Ragdolls:** `tests/char_humanoid.test.mjs` fails about 1 run in 3. When 8 corpses are piled up, the last body is still moving at about 0.31 m/s at the 4 s check (the limit is 0.3). Nothing goes NaN or falls through the floor, and the other 7 are frozen.
- **Frame rates:** no real-GPU fps was measured, because the build machine has no GPU. The budgets above are proxies.

## Assets

| Folder | Contents |
|---|---|
| `public/textures/` | 18 Poly Haven PBR sets as WebP (incl. cobblestone, sand, clay roof tiles, checked awning fabric): colour, OpenGL normal, and AO/roughness/metal packed into one map. 1k, plus 2k for the five largest surfaces on ultra. `manifest.json` records each set's real-world tile size, so tiling matches reality |
| `public/hdri/` | Qwantani Dusk 1 (Pure Sky) HDRI, 2k `.hdr`, loaded with RGBELoader for the visible sky and reflection/ambient lighting, rotated so its sun lines up with the shadow-casting sun; procedural blue-hour sky (with first stars) is the fallback and the low-tier sky |
| `public/models/` | Guns and soldier as meshopt-compressed GLB with 2k WebP textures. `public/models/ph/` holds Poly Haven CC0 market props (barrels, wine barrels, wooden crates, brass lanterns, a covered car, pomegranates) as 1k glTF, instanced per map chunk with procedural stand-ins until they load (skipped on low). Guns are pre-rotated so the muzzle points down −Z, scaled to real length and centred. The soldier faces −Z at 1.80 m. Licences are in `public/models/licenses/` |

The raw Sketchfab downloads came to about 600 MB. After the pipeline (`gltf-transform optimize`, then a normalise step) the models total about 11 MB, and textures plus sky about 28 MB.

An optional `public/asset-map.json` maps a file path to another URL, which hosts that store large binaries separately can use. The repo ships an empty map. Diagnostic switches: `?noscan` uses procedural textures only, and `?nohdri` uses the procedural sky.

## Credits

**3D models**, all CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), via Sketchfab:

| Model | Author | Link |
|---|---|---|
| Sand soldier (outdated) | buh | https://sketchfab.com/3d-models/sand-soldier-outdated-98e1431914c1408f958d9c694352cc92 |
| M16 Assault Rifle | Mateusz Woliński | https://sketchfab.com/3d-models/m16-assault-rifle-339d0f7b21024387853dd926a5d51b50 |
| HK MP5 SMG | dani-zzz | https://sketchfab.com/3d-models/hk-mp5-smg-fad0226e1dcf4af180f707a5509d3a4e |
| Remington 870 Shotgun | Milin Andrei | https://sketchfab.com/3d-models/remington-870-shotgun-6db0ad4764d14eee8f063eea3600071b |
| Hunting Rifle | Charlie Tinley | https://sketchfab.com/3d-models/hunting-rifle-5df7cc598b134b1cb19d41669df05c4b |
| RPK-16 | 42manako | https://sketchfab.com/3d-models/rpk-16-700a3bdda1c1464db970b0f5555ba07d |
| G19 Pistol, Game Ready, Free version | Rotuma | https://sketchfab.com/3d-models/g19-pistol-game-ready-free-version-e3412d9803f04bdaa97ad9b68ed665d7 |
| GameReady: Colt Python Revolver | HYQQM | https://sketchfab.com/3d-models/gameready-colt-python-revolver-3def6e3980e64dfa832f298004ce1b94 |

All models were changed for this game: they were rescaled, re-oriented and recompressed, and the pistol was cut out of its display set. In game the guns carry fictional names.

**Textures, HDRI and market props**, CC0, from [Poly Haven](https://polyhaven.com). No credit is required, but thanks to Rob Tuytel, Dimitrios Savva, Rico Cilliers, Dario Barresi, Charlotte Baglioni, Jenelle van Heerden, Amal Kumar, Greg Zaal and Jarod Guest.
