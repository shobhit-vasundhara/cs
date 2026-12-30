# Technical Design — Browser Tactical FPS (working title "Sandline")

Status: Phases 1–3 implemented against this document, plus offline practice vs bots on de_dust2 (PBR + HDR sky). Phase 4 next.
Last updated: 2026-12-10.

Version facts below were checked against the npm registry on 2026-12-10:
`playcanvas 2.24.4`, `three 0.187.0`, `@babylonjs/core 9.39.0`, `@dimforge/rapier3d-compat 0.21.0`,
`colyseus 0.18.x` / `@colyseus/sdk 0.18.x`, `vite 8.4`, `typescript 7.0`.

---

## 1. Technology comparison and engine choice

| Criterion | PlayCanvas 2.x (engine-only) | Three.js r187 | Babylon.js 9 |
|---|---|---|---|
| WebGPU + WebGL2 | One API. `createGraphicsDevice({deviceTypes:[WEBGPU, WEBGL2]})` picks the first that works. Shader chunks exist in both GLSL and WGSL. | `WebGPURenderer` falls back to a WebGL2 backend. Fallback is mature, but older `ShaderMaterial` GLSL code does not port; you must use TSL nodes. | Mature WebGPU engine and WebGL2 engine. Choosing between them is explicit and async. |
| Draw-call overhead | Static batching (`BatchManager`), hardware instancing, frustum culling and layer sort are built in. A small per-draw CPU path. | Lean, but batching is manual (`BatchedMesh`, `InstancedMesh`) and there is no scene-level batcher. | Instancing and thin instances are built in. Per-mesh CPU cost is highest of the three: it has a large feature surface per mesh. |
| Skinned animation | Anim state graph with layers and masks (upper body fire + lower body run). GPU skinning. | `AnimationMixer`. You build the state machine yourself. | Animation groups, blending and a node-based state machine. |
| Physics | ammo.js integration (heavy, and not needed here). | None. | Havok (WASM) is first-party. |
| Asset loading | glTF/GLB, Draco, Basis/KTX2 transcoding in workers, asset registry with preload and streaming. | glTF loader with Draco, KTX2 and Meshopt. | glTF with KTX2 and Draco. |
| Multiplayer | Engine-agnostic. | Engine-agnostic. | Engine-agnostic. |
| Tooling | Optional cloud editor. Engine-only + Vite + TS works well, and the engine ships `.d.ts`. | Largest ecosystem and community. | Inspector and playground are excellent. |
| Package size (npm unpacked) | 66 MB (the runtime bundle is about 1.6 MB min) | 21 MB | 75 MB |

**Decision: PlayCanvas 2.x, engine-only, with TypeScript and Vite.**
- It has the cleanest single-API WebGPU-to-WebGL2 fallback. Rule: never depend on WebGPU.
- It gives built-in static batching and instancing for a brush-based map, and a layered anim graph for third-person characters.
- Babylon offers more, but at a higher per-mesh CPU cost. Three.js would mean hand-building batching and anim graphs.

**Physics decision: a custom shared collision and movement module, not Rapier.**
CS movement is not rigid-body physics. It is the GoldSrc `pmove` kinematic algorithm: trace hull, clip velocity, step up and stick.
Rapier's `KinematicCharacterController` has different step and slide semantics, so CS feel would mean fighting it.
A custom convex-brush hull tracer (Quake `CM_TraceThroughBrush` style) has these properties:
- Exact for brush geometry, deterministic and allocation-free.
- Window glass is a brush marked `pane`: it stops boxes (people, grenades), while lines without size (shots, sight) pass through it.
- Runs unchanged on the client (prediction) and the server (authority) from `packages/shared`.
- Adds zero dependencies.

Rapier stays an option for non-player dynamics (ragdolls, debris), loaded lazily on the client only.

**Networking decision: Colyseus 0.18 for room lifecycle and matchmaking. Game traffic uses raw binary messages, not Schema sync.**
- Colyseus `Schema` delta sync suits slow state: scores, round phase, economy, roster.
- Per-tick snapshots need custom quantization, per-client visibility culling and lag-comp history.
  The client sends inputs as `Uint8Array` messages (`room.send` with a bytes payload) and the server sends snapshots the same way.
  So the hot path is ours and measurable.
- Fallback: if Colyseus overhead measures badly, the same protocol runs over plain `ws`.

## 2. Multiplayer architecture (implemented)

```
Client (60 Hz)                                 Server (Node + ws, one process, many rooms)
sample input into UserCmd                      Room.tick at 60 Hz
send unacknowledged cmds                       run each player's cmds through stepPlayer
predict with stepPlayer (same code)            command budget limits speed hacks
on snapshot: reset to server state,            shots: rewind targets to cmd.rt (15 ticks at most)
  replay cmds newer than the ack               30 Hz binary snapshot per player, own state in f64
draw others 6 ticks in the past                events, match state and roster as JSON messages
```

- `packages/shared/src/game/sim.ts` is the authoritative match. `net/room.ts` wraps it with connections, `net/net-client.ts` is the predicting client. None of them touch a browser or a socket.
- Offline play runs the same Room inside the page over an in-memory transport, so there is one code path.
- The client sends intent only: buttons, angles, wanted slot, buy requests. Health, ammo, money, hits and rounds are decided on the server.
- The client predicts its own shots, impacts, reloads and throws. The server leaves those out of that player's events. Events about other players are delayed to the moment at which that player is drawn.
- The plan named Colyseus, PostgreSQL and Redis. Plain `ws` was enough and there is nothing to store yet.

## 3. FPS controller architecture (implemented in Phase 2)

`packages/shared/src/movement/pmove.ts` is a port of GoldSrc/CS 1.6 `pm_shared` semantics. It is written from the algorithm description; no code was copied.

- **Units.** GoldSrc units (1 u ≈ 1 inch). The sim is **Y-up** (GoldSrc is Z-up; axes are remapped). The position is the **feet** (hull bottom-centre).
- **Hulls.**
  - Standing: 32×72×32, eye 64.
  - Crouched: 32×36×32, eye 30 (GoldSrc `VEC_DUCK_VIEW`).
- **Per command:**
  1. reduce timers
  2. duck
  3. categorize ground (2 u down-trace, ground if normal.y ≥ 0.7, airborne if vy > 180)
  4. jump: edge-triggered (no auto-bhop); `v = sqrt(2·800·45)`; stamina penalty
  5. half gravity
  6. friction, then walk move (accelerate, slide, step-up 18 u, stick); or air move (air-accelerate, wishspeed capped at 30 → air strafing)
  7. categorize
  8. half gravity
- **CS constants** (live in `config/movement.ts`, no magic numbers in code):
  - accelerate 5, airaccelerate 10, friction 4, stopspeed 75, gravity 800, stepsize 18, maxvelocity 2000
  - walk ×0.52, duck ×0.333, duck time 0.4 s
  - jump stamina: 1315.789 ms, ratio `(100 − s·0.019)/100`
- **Weapon maxspeed** comes from the held weapon: knife/pistols 250, M4A1 230, AK-47 221, AWP 210, MP5 250.
- **Counter-strafing is not a special case.** It emerges from friction plus reverse acceleration, as in CS.
  The test suite asserts the stop time, so tuning regressions are caught.
- **Fixed timestep.** Pmove runs at 60 Hz on the client and the server.
  Rendering interpolates between the previous and current predicted states (alpha = accumulator/dt).
  View angles are **not** interpolated: the camera uses the latest mouse angles at render time, so aim never lags.
- **Input.**
  - Keys are latched between ticks, so a tap shorter than a tick is never lost.
  - Mouse deltas use `movementX/Y` × sensitivity × 0.022°/count. This matches CS `m_yaw`/`m_pitch`, so existing sensitivities carry over.
  - Pointer lock requests `unadjustedMovement: true` (raw input) and falls back when unsupported.

## 4. Weapon mechanics architecture (Phase 3)

- `packages/shared/src/weapons/defs/*.ts`: one data file per weapon. Each defines:
  - damage, range modifier, penetration power, armor ratio
  - cycle time, magazine and reserve sizes, reload time and type
  - recoil: CS-style kick parameters (`KickBack(up_base, lateral_base, up_modifier, lateral_modifier, up_max, lateral_max, direction_change)`) plus a pattern table option
  - accuracy model (base, divisor, offset, max) and spread function inputs (air, moving, crouched, standing), keyed on velocity thresholds
  - maxspeed, deploy time, sounds and animations by key
- `WeaponSim` (shared, deterministic given a seeded RNG):
  - fire gating
  - ammo
  - accuracy accumulation (`shotsFired`) and decay
  - spread vector (seeded by `cmd.seq` + server shared seed, so client prediction matches the server's spread)
  - punch angle recoil and its decay
- `HitResolver` (server): ray against map brushes (penetration through thin brushes), then against lag-compensated hitboxes (oriented capsules and boxes per bone).
  Zones and multipliers: head ×4, chest/arms ×1, stomach ×1.25, legs ×0.75; armor reduction per weapon.
- Client effects (tracers, impacts, muzzle flash, viewmodel animation) are cosmetic only. They are driven by predicted fire events, and the server corrects them.

## 5. Rendering and performance strategy

- WebGPU is preferred, with WebGL2 fallback. Device type is shown in the perf panel; `?gfx=webgl2` or `?gfx=webgpu` forces one.
- **Map geometry.**
  - Brushes are converted to polygons, then merged into one mesh per material and 1536 unit square of the map, drawn near to far.
  - Static, frustum culled. Sky light, one bounce of sunlight and the sun's shadows are baked by `npm run bake` (`tools/bake-light.ts`) and loaded by `render/lightmap.ts`. The same tool bakes a grid of light for players and guns (`render/light-grid.ts`). The only real-time shadows are those of players on the ground (`render/shadows.ts`).
  - Curved furniture is laid down as grids whose faces share their points and their light (`Batcher.grid`, `Lightmap.grid`).
  - Only one map is on the graphics card: the old one is freed before the next one loads (`Worlds.leave`).
- **Textures** are block-compressed (BC1, BC3) in workers while loading (`render/textures.ts`), with plain RGBA as the fallback.
- **Characters and props.** Instancing for repeated props. Players behind walls are not drawn, and animated at a quarter of the rate or less.
- **Zero per-frame allocation** in sim, input and camera code (scratch vectors are reused). The GC is checked in a Chrome profile each phase.
- **Adaptive quality.**
  - Presets: Low, Medium, High, Ultra (pixel ratio and post effects; Low and Medium draw into a target of their own, which `render/screen.ts` copies or stretches to the screen; High and Ultra use the engine's `CameraFrame`).
  - While a map loads, `chooseLook` measures the graphics card and picks edge smoothing (4, 2 or no samples; WebGPU has no 2) and full or plain shading.
  - `AutoScale` lowers the resolution, to half per side at the least, only when the graphics card misses the frame rate, and raises it again later.
- **Instrumentation** is real measurements only:
  - FPS
  - frame time (avg, p99, max)
  - CPU time, measured around update + render submit
  - GPU time from PlayCanvas `gpuProfiler` (timestamp queries) where the device exposes it
  - JS heap (`performance.memory`, Chromium only)
  - draw calls and triangles from `app.stats`
  - later, ping, loss, server tick and bandwidth

## 6. Asset pipeline

- **Source assets** in `assets-src/`:
  - Blender `.blend` files for the map and props
  - characters rigged on one shared skeleton (Phase 6)
  - original textures
  - CC0/licensed audio, with a `LICENSES.md` entry per file
- **Export.** glTF 2.0 → `gltf-transform` (meshopt, dedupe, prune) → textures as KTX2/Basis (UASTC for normals, ETC1S for albedo) → `apps/client/public/assets/`.
- **Scale.** Blender is in meters and the game in GoldSrc units. Import multiplies by 39.37, applied once at load.
- **Collision** is never taken from the render mesh. The map ships a brush list (`*.brushes.json`), authored as Blender objects named `COL_*` with convex hulls and exported by a script, or hand-authored in TS during blockout. Render and collision are validated against each other by a debug overlay.
- **Weapons and characters.** `tools/assets/*.py` run in Blender. They take CC BY source models and write GLBs in game units, with the magazine and bolt as separate nodes, the hands' grip poses, and locomotion clips retargeted to both operators. At runtime the clips are evaluated by hand and IK puts the hands on the weapon.

## 7. Folder structure

```
cs/
  package.json                 npm workspaces
  tsconfig.base.json
  docs/                        this file, KNOWN_LIMITATIONS.md
  packages/shared/             runs in browser AND node, no DOM/engine imports
    src/math/                  vec3 helpers (alloc-free)
    src/config/                movement constants (CS values), later weapons/economy
    src/physics/               brushes, hull trace, broadphase grid
    src/movement/              pmove, usercmd, player state
    src/map/                   map definitions (brush lists, spawns, zones)
    src/net/                   binary protocol, room, predicting client
    src/weapons/               weapon defs, deterministic weapon sim, penetration
    test/                      node --test suites (movement + collision)
  apps/client/                 PlayCanvas + Vite
    src/render/                device creation, map mesh builder, dev materials, lighting
    src/input/                 keyboard/mouse, bindings, pointer lock
    src/camera/                first-person camera
    src/game/                  session, events to effects and sound
    src/ui/                    HUD, menus, crosshair, perf panel
    src/settings/              persisted settings
  apps/server/                 Node server: rooms, codes, static files
```

## 8. Milestones

Phases 1 to 6 are done. Phase 7 is open: see KNOWN_LIMITATIONS.md.

| Phase | Deliverable | Exit test |
|---|---|---|
| 1 Foundation | PlayCanvas renders the test range on WebGPU and WebGL2, with a perf panel. | Both device types render, typecheck is clean, the build passes. |
| 2 Controller | CS pmove, pointer-lock mouse look, crouch/jump/walk, stairs and ramps. | Unit tests: top speed, accel and stop times, jump height, step-up, wall slide, duck. Manual feel test. |
| 3 Weapons | 8 weapons with spread, recoil, reload and switch; viewmodel; audio. | Deterministic spray tests; range targets; server-sim parity test. |
| 4 Netcode | Colyseus server, prediction/reconciliation, interpolation, lag comp. | 2+ clients; a 10-bot load test; injected 100 ms/2 % loss shows no visible teleporting. |
| 5 Competitive | Bomb mode, rounds, economy, buy menu, scoreboard, kill feed. | A full scripted 5v5 match (bots plus humans) completes. |
| 6 Content | Five maps, characters, weapon models, baked lighting, SFX. | Art review; draw calls ≤ budget. |
| 7 QA/Perf | Profiling, compat matrix, load test, reconnect. | Acceptance criteria in section 17 of the brief. |

## 9. Technical risks

1. **Art production.** Full-quality characters, weapons and the map need a 3D artist or Blender time. CC BY models cover weapons and characters today; a consistent art style would still need an artist.
2. **Cross-engine float determinism.** `Math.sin`/`cos` can differ in the last ulp between V8, SpiderMonkey and JSC. Reconciliation absorbs it, and angles are quantized in UserCmd to shrink the error.
3. **Browser input latency.** Some compositors add a frame. `desynchronized` canvas and `unadjustedMovement` help where supported. Safari lacks raw input.
4. **WebGPU driver variance.** Always keep the WebGL2 path tested; the `?gfx=` override exists for QA.
5. **Colyseus 0.18 API churn.** The hot path is isolated behind our own protocol layer.
6. **Disk space on this dev machine.** About 1.4 GB free. Keep dependencies minimal.
7. **Tick-rate cost.** At 60 Hz, 10 players and lag comp, the server CPU is about trivial for pmove. Hitbox rewinds per shot must be measured.

## 10. Testing strategy

- **Shared sim:** `node --test` suites run headless (Node 24 strips TS types natively). They cover:
  - movement constants and timing
  - collision edge cases (corners, steps, ceilings, startsolid)
  - weapon determinism
  - protocol round-trip
- **Client:** `tsc --noEmit`, `vite build`, and a manual playtest checklist per phase (docs/PLAYTEST.md, added as phases land).
- **Netcode:** a headless bot client (Node) driving N connections, with a latency/loss injector proxy. The server logs tick time histograms.
- **Perf:** the in-game panel, plus Chrome Performance traces saved per milestone. No numbers are reported unless measured.
