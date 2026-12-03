<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the checks

The second page of [Void Garden](web-voidgarden.md): how the theme is held. It runs the contract
every theme keeps ([web-themes.md](web-themes.md), `contract.py`, `completeness.py`, `keys.py`, the
contrast and phone sweeps) and adds its own checks, which are in `scripts/web-checks/` and described
at length in its `README.md` and `COVERAGE.md`.

## What the checks may read

A check reads **numbers, not pictures**: a count of draws, a float field, a statistic of a small
readback, a rule such as "inside the window", "clear of the menu button", "a thumb's size". None reads
a colour, a place or a density of the scene, and none asserts a frame rate or a GPU time: the look is
a person's to change, and it lives in the contrast and phone baselines and in the stills of
`make voidgarden-shots`. The scene's time is moved by the check (the fade runs on a fake clock), so
nothing depends on the machine's pace.

## Cells

A cell is one engine (Chromium or Firefox) at one tier:

| Cell | What it is |
| --- | --- |
| `none` | both 3D APIs off: the scene is the still, so the page is what is under test |
| `webgl2` | the stock browser, the WebGL2 tier (the live scene, on software rendering in a gate) |
| `webgpu` | Chromium with the four SwiftShader switches, Firefox with `dom.webgpu.enabled` |

Both engines run on software renderers, never the machine's GPU. Chromium: SwiftShader (the four
switches above for WebGPU; its WebGL2 is SwiftShader too). Firefox is a snap and cannot see the host's
Vulkan drivers, so `common.Firefox` starts geckodriver with `VK_ICD_FILENAMES` and `VK_DRIVER_FILES` set to
the mesa snap's lavapipe (`/snap/mesa-*/current/mesa-*/usr/share/vulkan/icd.d/lvp_icd.json`, WebGPU) and
`LIBGL_ALWAYS_SOFTWARE=1` (llvmpipe, WebGL2). With no lavapipe ICD found, the launch fails with a message
rather than running on the GPU. `voidgarden_adapter.py` reads the WebGPU adapter info and the WebGL2
renderer string in every cell of both engines and fails on anything that is not a software renderer.
Firefox's rate is therefore low, as Chromium's is.

Every check that is not about the scene loads the theme in the `none` cell: on software rendering a
live scene blocks the page's main thread for seconds at each draw, even in Still, and a sweep loads the
page hundreds of times. The live scene is the `webgl2` cell of `voidgarden_theme.py`, the tier checks
and the stills.

## The checks

| Script | Holds |
| --- | --- |
| `voidgarden_theme.py` | what mounts (the layers in order, the slot last), the menu's rows and their kept choices (across a reload, with storage refused), the keys `A` `S` `N` `E` and the volume keys, the dash, the driver, reduced motion, the fade by opacity alone |
| `voidgarden_states.py` | the card and `Try now`, a lost stream, reading again and resting, no capture, a guest, a refused write, a card arriving while faded |
| `voidgarden_phone.py` | at 360, 390, 768 and 844 wide: no sideways scroll, the dash and keys in the window and a thumb's size, the menu button clear, the modules above the dash; Chromium's finger |
| `voidgarden_timing.py` | the serial lane: no draw while hidden, each level's pace as a ceiling, a held key's pace |
| `voidgarden_gpu.py` | the tiers: the forced tier, the same frame for the same seed and time, the live pixels, the budget stepping down and up under a forced draw time, the analysis held only while shown, the still and quiet line, the palette's colours, a neighbour read, the sprites |
| `voidgarden_adapter.py` | the renderer each cell really runs on: the WebGPU adapter info and the WebGL2 renderer string name a software renderer (SwiftShader, lavapipe, llvmpipe), never the machine's GPU |
| `voidgarden_overlay.py` | the HUD's rows and the panel's three modes, the fade, the words at 4.5:1 over the worst backdrop (the no-GPU cell only) |
| `voidgarden_land.py` | sky, land, river and flora: materials compile, the switches, the uniforms follow the cues, the vertex function against the JS mirror (per ground form too), `land:`/`ground:`/`arch:` reach the theme, the lattice hash; the twelve sky moods (each held, drawn alone, none the same picture, each effect mood's own dome, only in its mood) and the eleven colour programs |
| `voidgarden_hero.py` | the fourteen forms and the sculpture's fifteen, a morph, the wires' hues and the rim's contrast, each stage of the life, the particle counts against the budget and the cap, the swarm's neighbour pass |
| `voidgarden_fx.py` | the beacons (each new kind kept on by name, the pillars' beam range quiet against loud), the post chain's effects, the grit and bloom steps, the lean composite at rest (the full one's picture, the full one with an effect in force), eruptions landing on the terrain |
| `voidgarden_perf.py` | the chain draws the scene once per frame and the `?vg-debug` switches do what they say |
| `voidgarden_vj.py` | the live VJ's seams: the post chain built with its three stages draws what it drew before while the VJ is neutral (recorded numbers, per engine and tier; `make voidgarden-vj-record WEB=<web dir>` re-records them when the stills' look changes), the held targets keep their size when the drift is shed, the scene left in the middle of a drift or a hold disposes the held targets, the next theme draws and a remount has no effect in force |
| `voidgarden_drift.py` | the motion image drift: across a world change the frame half a second in is the old world (correlates with the captured frame above 0.6, with a fresh render of the new world below 0.4) and equals the live render once resolved, a turn and a tip of the camera shift the held content by the pixels a pinhole predicts (within 2, sign checked), a strafe moves the held ground more than the held sky, a teleport leaves the old picture in the frame, leaving the theme disposes the held pair and the field target, and at the ladder's step where the drift rung is 0 no pass runs; prints one advect pass's cost |
| `voidgarden_moments.py` | the frame moments and warp looks: each word (shatter, planet, four screens, wire, streaks, portal, fold) changes the picture and settles back to equal, the portal shows the new world inside and the held old frame outside, the budget's `vjfx` takes the four heavy kinds away (the three warps go with them), the held frame follows a swap of the pair, the shards' own pass covers the frame with a held frame that has content at the start of a break, a planet curls inside a lens; the draw cost of each look is printed |
| `voidgarden_content.py` | the content seams (0.43.0 3.1): lens slots 2 and 3 draw when asked and draw nothing at strength 0, `u.dim` darkens the picture and restores it, a kept `obj:lasers` draws (the picture differs from the layer off) |
| `voidgarden_fire_flyers.py` | the fire and flyers objects (0.43.0 3.3): each of the nine new kinds and the flock, kept in view by `obj:<name>`, puts sprites on the screen and changes the picture against the layer off, a Calm frame still draws (`VG_SHOTS=<dir>` saves a still of each) |
| `voidgarden_space.py` | the space objects (0.43.0 3.6): the eclipse-to-black-hole set piece at its phases (sun, ring of fire with a dimmed sky, corona at totality, the black hole's shadow, arched disk and brighter side), the ringed giant, and every new kind changing the picture; stills to target/web-shots/voidgarden-space |
| `voidgarden_film.py` | the film objects (0.43.0 3.5): the bike (with its light wall), the terminal tower, the car and the TV sets each kept in view change the picture against the layer off, the wall is visible, the tower has 5 or 6 columns of screens, four TV sets stand on a held frame, no console warning; stills, kept in view and at the flight's default camera, to `target/web-checks/film` |
| `voidgarden_vj_live.py` | the live VJ end to end, the real conductor on the real chain: every forced word (`moment:`, `hit:`, `warp:`, `part:` each, and `title`) fires on a downbeat and ends, a warp's world change arrives, never a moment with a warp or a drift, the scene left for Night drive in the middle of a conductor-started drift and in a freeze hit disposes the held targets and the drift's field, a remount starts neutral, `vj:off` stays neutral |
| `voidgarden_worlds.py` | the world seams: the ground's `frame(seed, t)` equals the base's (recorded), each `world:<kind>` shows its stub and hides the layers the module says, each `journey:<kind>` fires on a downbeat, changes the world in its middle and ends; a forced world is built once; the chain draws a world's post hook through a pass of its own and a journey's cover over the picture |
| `voidgarden_worlds_tunnel.py` | the tunnel world: the vertex hook read back through a float target equals the JS bend over the whole circumference and past it, `world:tunnel` hides the river, flora, beacons, marks and objects and draws a lit tube with stable hooks |
| `voidgarden_worlds_water.py` | the underwater and mirror worlds: `world:underwater` hides the sky, river and flora and is water-coloured; its post hook is the identity (the plain composite) with `wfx` shed and a pass of its own with it; `world:mirror` is symmetrical about the horizon (plain with `wfx` shed, rippled with it); `journey:dive` and `journey:flip` move and turn the camera continuously and end by themselves |
| `voidgarden_looks.py` | the retuned looks (0.43.0 L2.3): each `underwater:<mood>`, `tunnel:<style>`, `grid:<scheme>` and `horizon:<name>` word draws a lit frame no other shares, the underwater world adds its jellyfish and flecks, the horizon's quad is in the scene for a look and absent for none, the data world's cubes are one draw, and the dissolve's and glyph rise's covers forced to their peak are never one flat colour (colour count, largest share, luminance spread) and their quad is in the scene only while forced |
| `voidgarden_worlds_grid.py` | the grid and data worlds: each `grid:<style>` and `data:<style>` word draws a lit frame no other style shares and not the ground's, the grid's ground is squashed, the data world adds the columns' one draw and has the marks atlas, and on one page the journey into the data world and back leaves the ground's own objects |
| `voidgarden_worlds_sky.py` | the sky and space worlds (0.43.0 2.5): `world:sky` draws the cloud sea (hides the land, river, flora), `world:space` the stars and nebula (and hides the sky layer); both seeded, the same seed and time the same frame; the effects rung sheds the extras (the puffs, the second nebula and the dust); `journey:climb` and `journey:climb-further` keep the page's camera and gaze continuous |
| `voidgarden_worlds.py` | the world seams: the ground's `frame(seed, t)` equals the base's (recorded), each `world:<kind>` shows its stub and hides the layers the module says, each `journey:<kind>` fires on a downbeat, changes the world in its middle and ends |
| `voidgarden_flora.py` | the flora and water kinds: each `flora:<word>` (the five new plants) and `water:<word>` (ice, oil, lava, data) draws on the cell's tier, logs nothing, is the same frame twice and differs from the plain frame; stills in `/tmp/svolder/2.4/stills` |
| `voidgarden_shots.py` | stills for looking (`make voidgarden-shots`), not a check |

The layer checks run in the `webgl2` and `webgpu` cells of both engines; `contrast`, the phone sweep,
`contract`, `completeness` and `keys` run all five themes. The node harnesses (`node/voidgarden-*.mjs`:
beacons, budget, cues, dash, director, feed, fx, hero, hud, mount, moments, palette, rig, scene, sky, terrain, vj, vj-seams, vj-integration, drift, content: the content seams, worlds, world-griddata, tunnel, journey-floor: the journey camera's eased ground floor, its clearance kept within the step cap, space: the space physics, objects-fire-flyers: the fire and flyers objects, objects-art-light: the art and light-show objects, objects-film: the film objects) hold the pure
rules: the terrain's mirror against the reference land's numbers, the worlds, the trees, the waterfalls,
the cache's texel mirror, the budget's ladder and its trials, the HUD's rows and moments, the dash's
first-tap rule, the director's determinism and the VJ brain's rules (`vj`: parts, spending, the
moments' concurrency, Calm and Still, the shed rungs, a gap, six hours of memory).

## Measuring on a real GPU

`make voidgarden-measure ARGS='1920x1080 full step:0,4 settle:60 still:out.png'`
(`scripts/web-checks/voidgarden_measure.py`) drives headless Chromium on the machine's own GPU (the
WebGL2 tier; the renderer string is printed and must not name SwiftShader) against a throwaway fake
daemon and prints one JSON line a case. It is never a gate and asserts nothing; its numbers are for
tuning. The cases: `full[:switches]` (the cost of a frame at the top, with named layers off),
`step:N[,M]` (the GPU time, rate and scale of a held ladder step, at 60 or `@30`), `settle[:secs]` (what
the budget settles on and how long it took, and any flapping after), `still:PATH`, `pair:PREFIX` (the
top step and the settled step drawn at the same seed and time, to judge the loss and nothing else),
`shot:PATH[:seed[:t[:step]]]` (a frame at a seed and time for comparing two builds) and `load[:cpu[:mbit]]`
(a phone's first load under a slowed CPU and network: the bytes, the module parse, the renderer, the
layers' build and the first draws). The checks drive the ladder with `driver.forceDrawMs(ms)` and
`driver.hold(step, fps)`, and draw one frame with `driver.freeze()` and `driver.still(seed, t)`.

## Limits of the checks

The software renderer is not a GPU: the pixel checks are statistics, and a frame there takes seconds.
The WebGPU tier is not measured on the test machine's GPU (the browser gives no adapter there), so every real-GPU
number is the WebGL2 tier's. Contrast over the live scene is `voidgarden_overlay.py`'s worst backdrop
alone, and the no-GPU line's contrast is held in the baseline as a known failure.

[Back to the web themes](web-themes.md).
