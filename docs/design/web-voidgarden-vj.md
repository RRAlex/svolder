<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the feed and the live VJ

What the scene reads (the features, the cues, the conductor) and the live VJ stepped after it: a layer of
surprises over the pure scene, which `frame(seed, t)` and the stills never see. The theme's page is
[web-voidgarden.md](web-voidgarden.md); this page owns the feed and the VJ. Everything here is pure and node-tested.

## The feed, the cues and the director

- **Features** (`features.js`) are ten numbers from the analysis frames: bass, mids, highs, loud,
  novelty, centroid, flatness and the left, right and width of the stereo image. Flatness is a map in
  dB, and the panel's words say it as `0.31 tonal` or `0.62 noisy`; the centroid is on a 30 Hz to
  14 kHz log axis, in Hz or kHz. `history.js` keeps 18 s of every feature.
- **Cues** (`cues.js`) are read from the page model: `mute`, `pause`, `changed` (the path changes the
  sound), `cross`, `weak`, `linkDrop`, `volume` and the rates. A weak link is a fresh reading
  (under 120 s, as the daemon's `SIGNAL_OLD_SECS`) below -80 dBm; the model carries the signal as
  words, so `facts.signal_age.head` is parsed. A stream silent for 2 s drifts as if paused; a
  player's paused or stopped status counts only after half a second of silence, and sound heard
  outranks the status, so a stale player under a playing sink does not stop the scene. The scene
  listens to the whole sink: a notification counts as heard.
- **The conductor** (`director.js`) turns the features into events: the beat (tempo and phase from the core's beat clock), hits of the kick, snare and
  hats (onsets against a slow mean, with a least gap each), peaks, morphs, the **section** (intro, build, drop, break, with hysteresis and a 3.5 s
  pending rule) and a reseed at a track change. It counts the beats for the whole theme: `vj/downbeat.js` hears which of four beats things begin on
  (what stops counts a quarter), and once it is sure enough (`ONE.move`, 0.3) the count goes on by the beats it was short, so a multiple of 4 is the
  first beat of a bar for whoever reads `state.beat` or a `beat` event's number. `state.one` has the place in the beat and the bar (0 to 1), the bar
  of the eight-bar phrase and how sure each is (0 to 1). After a second of silence, at a new track or a seek the count goes on and `sure` starts low;
  another tempo starts it anew. Its clock is the sum of the `dt` it is handed, so the same input gives the same events at any step rate.
- **No flash limit.** Void Garden is a party screen: it flashes with the music, and that is the point of a visualizer, so it keeps no limit on flashes
  (the other themes keep the house rule; this theme is the exception). Every peak, every drop's entry, every eruption, hero pulse and accent the music
  calls for flashes at the music's rate, up to 200 bpm and beyond. What stays is the Motion level: Calm has no flashes and gentle motion, Still is
  still, and Full is where a page starts, whatever `prefers-reduced-motion` says: the menu's Motion decides. Accents are never drawn in Calm or while muted. Spacings that remain are for the look: one
  accent kind does not restart within 0.1 s of itself (its 0.09 s rise must read; different kinds play together, a hat's barcode beside a peak's
  mosh), two peaks are at least 0.8 of a beat apart (0.4 s at most, so a clipping master is no strobe off the beat, and a peak on every beat to 200
  bpm passes), and two eruptions at least 0.25 s apart, each into its own quarter of the 520-particle pool so the last three fountains fly on while a
  new one starts.
- **Explore** (`director.explore(kind, { flash })`). Both take a later world of the track's set, picked by `scene-pick.js`. `seed` (*New look*) stays: the kind of scene on show, and in the valley and the mirror world its land too, in another sky and another colour program; the place is not counted as left, so `scene` still keeps away from the scenes before it. `scene` goes on: never the kind of scene on show (the ground a quarter of the presses), a sky from all twelve moods (the song part's own more often), no land of the last four scenes, another colour program, leaning to what the VJ's memory saw longest ago. `effect` fires one of the scene's two effects (no flash unless Motion is Full). A track change takes the set of worlds the title and the artist make and opens on a world of it not seen lately, another one each time the track comes round ([worlds](web-voidgarden-worlds.md), "The opening").
- **Determinism.** A seed and a time give the same frame: the noise reads a 32-bit integer lattice
  hash (the same in JS and in the shader, bit for bit), so every GPU draws the same land. A float hash
  would give each GPU other last digits, and a CPU mirror could never sit on the drawn land.

## The seams

The VJ is one preallocated state `V` (`vj/state.js`) that the feed's VJ (`vj/conductor.js`) writes
once a step, right after the director, and that the layers, the camera and the post chain read. No `V`
is a neutral `V`: a still, a frame of a seed and `?vg-debug=vj:off` all draw as the scene did before
the VJ. `V.level` is the Motion level (1 Full, 0.5 Calm, 0 Still): Calm softens,
Still stops every moment, hit, warp and drift. Void Garden keeps no flash limit.

- **Names** (`vj/state.js`, frozen, imports nothing): the parts `build`, `drop`, `groove`, `break`,
  `newtrack`; the moments, hits and warps; `JERKY` (Calm never picks), `HEAVY` (the `vjfx` rung's) and
  `RARE`. The categories the conductor swaps (shot, lens, object, river, light, moment, hit, warp) are
  `CATEGORIES` in `vj/categories.js`, which imports the layer modules, so no layer module imports it. The events the
  conductor pushes into a step's `events` are `vj-part`, `vj-swap`, `vj-moment`, `vj-hit`, `vj-warp`,
  `vj-accent` and `vj-title`.
- **The feed**: `createFeed` steps the VJ after the director and returns `V` as `vj`; it reseeds with
  the director. The wire hands the layers `vj` with the director's state, and the camera, the uniforms
  and the time as the timewarp (`vj/timewarp.js`) made them: with a neutral `V` its copies equal the
  rig's. `frameFor` (the stills) builds no VJ.
- **The post chain** (`tsl/post.js`): three stages made with it. The composite samples through
  `moments.uv(hits.uv(screenUV))`; the scene's colour goes through `drift.color`; the finished picture
  goes through `moments.color`, the vignette, then `hits.color` (a white flash is white to the
  corners), before the grain; the lens and the barcode strips read the picture through the same
  `vuv`; `drain` pulls the saturation toward the luma. `held` is the stages' pair of half-float
  targets (no depth), sized at the drawing buffer times the drift level when `held.capture()` copies
  the scene pass into `held[0]`; a shed drift keeps the half size, never the full one. The hit stage's
  strengths are the hits and the `inverse` and `blackout` moments; the flash warp is a `white` hit.
  Under a world's post hook the chain lays the plain composite over the hook's picture by the stage's `full`
  (the strength of white, black and strobe; the plug and the fog of war are pictures of the scene and keep the world's look): such a hit is the last word, never tinted.
  The negative is it over black and white alone (`turned`, its strength): the scene bursts out in its colours, turned over, and falls back into the grey.
  With a neutral `V` every strength is 0 and every stage's branch is skipped, as the datamosh's is.
- **Held draws**: a draw with `holdOf(V)` true (`tsl/hits.js`) is skipped, no paint and no budget
  sample, and the guard in `scene-wire.js` draws at the latest after 4 skipped draws, or sooner when
  one more skip would put the next draw over 100 ms after the last drawn, the next one taken as 1.3 times the
  longest of the last 6 intervals (a loop that jitters by 30 % almost never passes 100 ms: worst about 111 ms at 24 a second, rare). The events of a skipped
  draw go on to the next painted one (layers read their swaps, cues and the title from painted frames). The
  draw a new seed was built on is not sampled by the budget either.
- **The ladder** (`budget.js`): a slow card gives up size and detail, never an effect. On a desktop the group `vj` is the drift at half size alone, and
  every transition, moment, lens, glitch and scene effect can come at every step (at 2560x1440 each holds 28 to 30 draws a second on an integrated card).
  A phone has five more rungs, shed from its start (one backdrop step down, the sky at 0.5): the drift off, the heavy frame moments (`vjfx`), the abstract
  worlds' effects (`wfx`, [web-voidgarden-worlds.md](web-voidgarden-worlds.md)), the lenses at once 2 and 1. These rungs give no rate while `V` rests, so they
  are not steps of the 60 and 30 chases. A rung given up applies at the next start, never in the middle of an effect.
  A step back up into a VJ rung counts only the draws in which its feature drew (`sample`'s `drew`, from
  `scene-wire.js` `drewOf`: a drift held, a heavy moment or a frame warp, the world's own effects, the lenses at
  once): idle draws never bring one back; the trial waits (the way up shut, the kept tier the step below) until
  5 s of such draws held, so a phone climbs only where the feature really ran cheap.
- **Memory**: loaded when the scene mounts, saved 3 s after the first tick (the scene the page opened on), then every 60 s of the page's clock,
  on `pagehide`, when the page hides and on unmount, never before a picture was drawn. The wall clock reaches only `vj/memory.js`.
- **The words** (`?vg-debug=`): `vj:off`, `part:<part>`, `moment:<name>`, `hit:<name>`, `warp:<name>`,
  `journey:<kind>`, `title`, `memory:off` (and `world:<kind>`, the worlds' own word, which the conductor also takes for
  every world of the set, so its world changes never run another kind's journey). A forced moment, hit or warp fires on the next downbeat and again 2 bars after
  it ends, and obeys the level (the readout says `held by Still`). The readout's line is `vj <part>
  t<tension> · moment <kind|-> · hit <kind|-> · drift <on|off> · tokens <n>`.
  A forced word keeps its VJ rung on whatever the ladder has shed (`forcedRungs`, scene-wire's `budgetView`): a
  moment or warp `vjfx`, the drift moment or warp `drift` at full size, `world:` `wfx`; a look run shows what it
  forces. The readout's `shed:` line names what the budget has given up (`drift/2`, `vjfx`, `lenses:1`, `sky`...),
  a rung a word keeps on as `(vjfx kept)`.
  The words of the other parts (`land:`, `sky:`, `program:`, `flora:`, `water:`, `lens:`, `shape:`, `lenses:`, `obj:`,
  `beacon:`, `shot:`, `cut:`, `river:`, `light:`, `grid:`, `data:`) are read by `debug.js`; the Web UI guide lists them all.

## The conductor

The brain of the VJ is four pure modules under `vj/`, stepped by `createVj` right after the director; the
director's `jump(index, cover)` is its one hand on the world (see "The seams" for `V` and the events).

- **Parts** (`vj/grammar.js`): `newtrack` for the first 4 bars after a track's reseed; `drop` for the first 4
  bars of a `drop` section, then `groove`; `build` while the section is `build` (tension = bars into it over a
  seeded 8 to 16, eased, plus the flux's trend; `V.drain` is 0.25 x tension); `break` for `break` and `intro` (the picture keeps one colour there: [the contrast](web-voidgarden-contrast.md#when-one-colour-is-kept)).
  A 16-bar build with no drop turns `groove`. A *lift* (a peak and an energy rise of 0.15 over 4 bars, in a
  groove 16 or more bars after the last drop) starts a small `drop`, so a track with flat loudness still moves.
  Bars are the director's beats / 4: the parts follow the tempo, never a clock.
- **Spending** (`vj/conductor.js`, numbers in `TUNING`, `vj/surprise.js`): a *drop* brings a world change (a warp
  or a drift, one token; drift only while `afford.drift > 0`), a swing (2 categories; 3 to 5 on a big drop,
  energy 0.7 and over or louder than the track's earlier drops) and maybe a hit; a lift swings 2. A drop that
  changes the world picks and shows its swing in the step the new world shows (the change rebuilds the objects,
  the lens and the light, so a swap before it would be lost, its rare special spent unseen). A *section
  change* maybe brings a hit. A *groove* swaps one category at a time on a downbeat, the chance
  `swapBase + swapGain x density`, at least 4 to 8 bars apart (a break: 0.35 of it, after 8 bars). On a downbeat
  after the next one is due, a *crazy moment* starts (any part but a break): a seeded wait of `momentGapS` (33 s)
  and an exponential extra of mean `momentMeanS` (12 s) over `0.5 + density`, counted from the END of the last
  moment and drawn from a stream of its own, so about one a minute at a normal density, spaced at random, fewer in
  a calm track and a few more in a loud dense one (the sim: 0.86 a minute over the fixture songs). When the last
  surprise was a moment, the next waits for a warp, hit, journey or drift to come between, at most `momentWaitS`
  (25 s), so two crazy moments in a row are the exception and never closer than `momentGapS` + `momentWaitS`.
  A world change comes from the scene clock (`vj/scenes.js`), no token: a world stays 12 to 24 bars, its change STARTING by the 24th,
  later only while the song's loop has the picture ([the pattern](web-voidgarden-pattern.md)) (`SCENE.maxBars`, decided `retryBars` earlier, more at Calm; `SCENE.graceBars` = bars it may wait past the most while a drop is pending or a build, breakdown or drop runs: 0). It lands on
  a drop's first downbeat from 8 bars on (`SCENE.dropBars`) or the first after a breakdown from 12 (a pending drop gives it from the beat grid, its `section` event being 3.5 s
  late), else on the 8-bar grid (`cadence.gridBars`) from bar 16. No bar counts while quiet, paused, muted, gapped or at Still; a new track
  restarts it. (Where the song's seam hears the drop, the scene has it first and changes on a phrase: [the room](web-voidgarden-drop.md).) Bars come from `beat % 4 === 0` events, the director's beat count when none came for 3 s. A breakdown ends a running moment, and so does a change owed on a drop's downbeat (the drop wins) or in the scene's last bar.
  At Calm a journey that could not change the world by the scene's most is left out of the pick. Transitions: warps (the endless `zoom` of a build has its own page, [web-voidgarden-zoom.md](web-voidgarden-zoom.md); `streaks`, `portal`, `fold`, `flash`, `drift`, `dip` = a fade through black, not at a drop, `windows` = the world changes at once, the old picture flies on, tumbling windows open onto the new one a beat apart and the camera dives into the nearest on beat 8, `tsl/windows.js`, timed in beats: 9.5) and journeys, never a plain crossfade. A change is one memory pick among the warps and, when the two worlds have one, their journey (one item both ways; no `flip` at Calm, no `dissolve` at `vjfx` 0), so a journey takes its turn. `input.far` (the flight has come [far](web-voidgarden-flight.md#far-flights)) makes the next change off a drop a `dip`. **No frame holds at a world change**: on every downbeat the
  conductor has chosen the world the next change goes to (below, by the part the music heads to, a
  build heading for its drop) and pushes `vj-prepare { kind, seed }`, which the scene hands to the layers (worlds
  `prepare`: built and compiled in a scratch scene while the world on show draws); a visit's pick stands, and is made again only when a build begins (the same draws, other music weights), never while a drop is pending. A journey
  asks at its start (a forced one a bar before); a cut (warp or drift) waits until its world was prepared a bar before, so
  with none prepared a drop changes no world. A track change's fade and a user's pick prepare nothing; `vj-prepare` with
  `kind` null lets a world go (a new track sends it). Peaks and strong kicks in a build or a drop push `vj-accent` (amp = the onset).
  A track's `vj-title` (`titleChance`, 0.3 of the tracks, one draw from the seed; once, on the first downbeat in a
  break or groove 30 s in) never fires at Still: the layer refuses it there too. Every cadence has a seeded spread
  and a music term; the draws happen on downbeats and events only, so the timeline is the same at 30, 60 and
  144 steps a second.
- **The budget**: tokens cap 3, refill `0.5 + 2.5 x density` a minute (density = energy, flux and the hits'
  weight, smoothed over 6 s); a moment costs 1, a hit 0.5; a warp costs 1 from a bucket of its own (`warp`: cap 2,
  start 1.5, refill `0.1 + 0.5 x density` a minute), so a moment a minute never starves the world changes; two
  moments are `momentGapS` (33 s, one constant, the floor of the wait) after the last one ended. One moment, one hit, one warp at a time (a `flash` warp is a `white` hit with the world change
  at its peak); no moment during a drift; a warp never overlaps a moment. A moment lasts 2 to 8 s (a rewind at
  most 4, whatever the tempo does) and clears on a downbeat step, a bar late at most, with a seed at its start
  (hits and warps have one too), a hit its `HIT_SPEC` length in beats at the tempo (a freeze at least 0.4 s, a plug
  the last beat of its bar, half a second at most), the `inverse` and `blackout` moments a bar (Calm: whole bars, x1.5 rounded), a drift 1 to 4 bars
  resolving by `snap` (0.6) or `ease`. A drift's keyframe is the step it starts on; its world change follows
  0.1 s later. A drift used as a world change that snaps ends on a downbeat (the moments' window); one that
  eases ends at its length. `drift.k` is Calm's 0.5 alone: the rung sets the held size, never the strength.
- **Picks**: the candidates of a category in a seeded order, kept by the level (Calm: no `JERKY`) and the budget
  (`vjfx` 0: no `HEAVY`, no `streaks`, `portal`, `fold`, `windows` or `dissolve`, so a flash, a dip or a drift changes the world; `drift` 0:
  no drift); a rare special its roll allows is the pick, else the memory's. A world change takes a world of the track's
  set as `S` and `N` take theirs ([its rules](web-voidgarden-turns.md), with the music's `kindWeights` sharing the abstract kinds): never the kind, sky or colour program of the scene on show, no land of the last four scenes, leaning to what the hour's memory saw longest ago; a new track picks one the same way while its fade is out. A part of a song that comes back (`vj/song.js`) brings its colours and cables back, never its scene: `TUNING.backPerPart` (0) is how often a track a part may bring back the scene it was first heard in at the next world change (`vj-back`; not when that is the kind on show). `kindsOf` names what the world seed decides: the land, the archetype, the sky mood it starts in (any of the twelve), the flora, the water and the colour program; the palette is the track's pair and is left out. A forced word skips the budget's `afford`, so debugging can show a shed effect.
  The search looks at up to 1200 worlds and may read the lands of two dozen, so no step does all of it: asked for on a downbeat, it runs on over the steps of that
  bar (`lookAhead`, `SEARCH` in `vj/conductor.js`; `searchScene` counts its work, so the same song gives the same scenes on every machine), and is over at the
  next downbeat at the latest, before anything is decided there. What is decided is what a search all on the downbeat decides. The pick of a new track is made in one go.
- **Levels**: Calm halves strengths, stretches durations x1.5 and never picks the jerky kinds; Still
  fires no moment, hit, warp, drift or accent, only parts and swaps. Nothing is spent while the
  music is silent (loudness under 0.08), paused or muted. A step gap over 1 s (`sdt`, or the input's `gapS`: the
  page clock since the last step, which the scene passes only when the page was away (hidden, paused) since the
  last draw or the gap is over 5 s, else 0, so a slow frame is no gap; the time a draw spent rebuilding the layers for a world change is left out of the next step, so the scene's own rebuild is no gap either) ends every effect at once, drops a held picture and performs a world change a
  warp owed. A warp's jump reseeds the world, not the track: its `reseed` event carries `jump: true`, which the
  HUD skips (no DAC moment), and the director refuses a jump in a track change's fade.
- **Memory** (`vj/memory.js`): per category item -> last shown (wall clock ms); `pick` is the first ranked item
  not shown in the hour, else the least recent; `V.fresh` / `V.seen` bind it for the layers. Rare specials
  (`RARE`) show 5 min after the last rare (`rareAfterMs`), then with a 0.5 chance a pick (`rareChance`), and are remembered 2 h. Stored as
  `{ v: 1, cats, rare }` under `vg-memory-v1`, every storage call guarded, corrupt data dropped. The songs heard before lie beside it (`vj/songs.js`, [what a song builds](web-voidgarden-arc.md)).
- **By ear** (`by-ear.js`): what a scene, a rush or a passage chooses once and holds goes by one thing a listener hears, as
  a place among real songs (`proto/mood.js` `amongSongs`), its names in a row from the least of it to the most:

  | choice | goes by |
  |---|---|
  | how a rush is flown (`HOWS_BY_DRUMS`) | how many drums fall |
  | the figure the camera turns (`TURNS_BY_BASS`) | how much bass holds on between the beats |
  | where a rush looks first, which way a figure goes over, the side of the sun | the side that is louder than the song usually has it |
  | the light's way over a part (`TRIPS_BY_SOUND`), the sea's mood (`SEA_BY_SOUND`), the style of a passage's lens (`STYLES_BY_SOUND`) | how bright the sound is |
  | the grid's scheme (`GRID_BY_DRUMS`), the shapes of a passage's lens (`SHAPES_BY_DRUMS`) | how many drums fall |
  | the centre piece (`LEADS`) | what leads: a tune, the bass or the drums; the sphere while nothing does |
  | whether a visit has the cover's landscape | how loud it is: not the quietest fifth |

  The seed parts what fits about as well (`EAR.alike`), and chooses alone until a song's character is known (`MOOD.known`: six
  bars, or half a minute with no beat), in a still, and for a side where neither is louder. Each pick since a name was last shown lifts it by `EAR.turn`, and
  the one shown last waits: a song that goes on alike goes through them all, those near its own first and most often. The memory
  counts the picks (`pick` with a `fit`); the centre piece and the lens count their own.
- **Tuning**: `make voidgarden-vj-sim` plays a simulated evening (2 h) over the song fixtures and prints one line
  per event; `ARGS='--tune momentMeanS=20 --motion calm'` changes the table for a run. The look run judges the
  numbers.

## Motion image drift

A transition and a crazy moment (`warp:drift`, `moment:drift`): the old world is kept without a
keyframe and the new world's motion drags its colours along, as a broken video stream smears its last
picture. Written in `tsl/drift.js` (the stage) with a pure half the node harness checks
(`scripts/web-checks/node/voidgarden-drift.mjs`).

- **Episode** (`V.drift`: `on`, `age`, `dur`, `k`, `resolve`, `capture`): when `on` rises, or `capture`
  rises while it runs, the stage's `render` calls `held.capture()` before the chain, which copies the
  scene as the last draw left it (the old world; the chain lets no stage's pass draw this frame's scene
  early). Each later frame one advect pass reads `held[0]`, writes `held[1]` and the pair swaps.
- **The vector of a block**: blocks are 16 px of the held target; the depth of the scene pass at the
  block's centre is unprojected with this render's camera (`viewProjInv`) and projected with the last
  render's (`prevViewProj`), the difference being the block's vector, so every pixel of a block moves
  alike. A depth at the far plane (the sky) is a direction, so a turn smears it and a dolly does not.
  The depth is the last draw's, one frame behind (not visible in a smear).
  All uv are y-down like `screenUV` (the vector's y is flipped in and out of clip space). A camera that turned over
  0.5 rad since the last render or moved over 4 m (on a slow page: faster than 120 m a second, as no flight does) was
  cut or teleported: that render has no advect, the old picture stays. A capture before the chain's first draw waits.
- **Disocclusion**: where a vector leaves the frame the new picture replaces the held one; where a
  block's vector differs from a neighbour's by 2 to 7 px (an edge, an uncovered area) half of it is let
  in each frame, and the new world bleeds in as the drift ages (`driftEnvelope`: up to 0.5).
- **Resolve**: `snap` shows the old picture whole until `dur`, then it is gone in one frame (on the
  downbeat the conductor ends it on); `ease` fades it out over the last second (all of a shorter drift).
  `k` scales the whole effect. The composite blends `held[0]` over the scene's colour before the lens,
  under an `If` on the strength, so a rest costs what the chain did.
- **Ladder**: the `drift` rung (1, 0.5, 0) sets the held targets' size; at 0 no drift starts and no
  pass is drawn (one already running goes on to its end). The block datamosh (`mosh`) is separate.
- **Cost**: one advect pass at the half rung is five depth reads and reprojections a pixel of the held
  target; the number on the software renderer is in the task's report.

## Hits

`tsl/hits.js` draws the full-page hits and the two frame moments that are whole-picture grades, on the finished picture (`hits.color`, after the vignette and
before the grain) and on the coordinates the picture is read at (`hits.uv`). Void Garden has no flash limit: nothing here is gated on brightness or rate; only
the Motion level acts. A stage at rest costs two uniform tests (one in `uv`, one in `color`) and the graph's copies of the input (Costs, below).

| Kind | Look | Length | Calm |
| --- | --- | --- | --- |
| `white`, `black` | the picture to white or to black, fast in and a long tail (white) or a held trapezoid (black) | 0.5 / 0.25 beat | x0.5 (k) |
| `white` as the flash warp | beams of the scene's one colour over the other, out of a white middle (`flashLight`), full from 0.08 s before the world's switch until 0.12 s after it (the switch is hidden whole), then a 0.25 s fade (`flashEnvelope`) | 0.3 to 0.45 s to the switch, 0.37 s after it | x0.5 (k) |
| `plug` | the picture falls in to a band of 74 by 46 % of the screen (`PLUG`), its own reflection dimmed round it in the scene's two colours (`roundPlug`), its edge lit, and snaps back on the downbeat. Picked on a downbeat, it is owed (`pullPlug` in `vj/conductor.js`) and begins on the last beat of that bar, or is let go where something else has the picture by then | 1 beat, 0.5 s at most | x0.5 (k) |
| `negative` | every hue turns half a circle, and light and dark trade places from the mid-tones up (`turnedOver`, below) | 1 beat | x0.5 (k) |
| `strobe` | light and dark draws alternate at 16 a second | 1 beat | none |
| `tear` | bands of rows shift sideways (20 redraws a second) with a colour fringe on the shifted rows | 0.75 beat | none |
| `freeze` | the freeze burst, below | 1 beat | none |
| `inverse` (moment) | `negative` for a bar, whole within a 32nd note of its beat | 4 beats | x0.5 (k) |
| `blackout` (moment, the fog of war) | a bar of a dim, blurred, desaturated copy of the scene opened by the music's spots (web-voidgarden-atmospheres.md); back on the downbeat | 4 beats | x0.5 |

`HIT_SPEC` holds the lengths in beats and the Calm gate (1 shown, 0 not); `hitEnvelope(kind, age, dur, level)` is the strength 0 to 1 (0 at the start and at
`dur`, except the blackout, which holds; `V.hit.k` scales it). Still (`level` 0) draws nothing and holds nothing (no fog: the plain scene); Calm never shows the
jerky ones (`strobe`, `tear`, `freeze`), and the soft kinds are halved once, by `k` (the conductor writes 0.5 there; the envelope does not halve).

**No effect is a white screen.** A picture is near white (every channel over 0.72) for a quarter of a second at the most, whatever the scene. The negative
(`turnedOver`, `TURNED`) is therefore no complement: that turns a dark scene, which most are, into a white one. The dark stays dark in its other colour, the
mid-tones come out the brightest (0.66 of light at the most), the lights become dark figures, and what has no colour of its own takes the scene's two. The flash
between two scenes hides the change whole in the scene's colours; the camera flash is white at its crest and dies away through the same light; the covers of
both climbs, the dive and the flip, which last seconds, are cloud lit in the scene's two colours (`journeyCover`, `COVERS`; [how it is made](web-voidgarden-effects.md#the-cloud-of-a-flight)).
Nor is one a black screen: a pulled plug leaves a third of the screen to the picture and the scene's light round it, and the way into the tunnel is the bore's lamps ([web-voidgarden-tunnel.md](web-voidgarden-tunnel.md)). `node/voidgarden-glare.mjs` holds all of it.

The freeze burst is a shake, never a hung GPU: `freezePattern(seed, beatS, out)` makes 3 to 6 holds over about a beat, each 2 to 4 draws at 60 a second (33 to
67 ms) and almost never over 100 ms, with uneven gaps from the seed (at least 35 ms, so a draw shows between two holds at 30 a second or more; a short burst
holds fewer holds). `holdOf(V)` asks the pattern at the hit's age; the scene skips the draw (the canvas keeps its picture, at no cost) and its guard
(`createHoldGuard`) still caps a hold at 4 draws and 100 ms at any frame rate. The first draw after a hold is the jolt frame: the picture offset 1 to 2 % of the
frame in a seeded direction with a colour split (`joltOf(pattern, from, to)` finds the release between two draws, so skipped draws cannot lose it; a draw the
guard forces inside a hold ends that hold early and gets the jolt too). The tunable numbers are `FREEZE` and `STROBE_HZ`, judged at the look run.

Costs: a draw plus readback at 640x400 on the software renderer costs the same with a tear, with a jolt and with no hit, within the noise of the runs (about 600
ms in Chromium, 30 to 45 ms in Firefox). A tear adds three `h13` per pixel and every hit two `dFdx`; the blackout adds, inside its own `If`, one tap of its
blurred copy and one of a 160x90 openings texture the CPU fills (the spots, rasterised); the blur is two quarter-size passes of their own that draw only while
the fog shows (the fog of war's section: web-voidgarden-atmospheres.md). The slow-start option scales this cadence: web-voidgarden-slowstart.md.

Checks: `scripts/web-checks/node/voidgarden-hits.mjs` (the pure half: envelopes, the pattern, the guard at 30, 60 and 144 a second,
Calm and Still), `node/voidgarden-glare.mjs` (the shaders' own text on the pixels of twelve scenes: how long and how much of each is near white, and the negative's
colours and depth) and `scripts/web-checks/voidgarden_hits.py` (each kind read back from the canvas; the burst through the guard).

## Frame moments and warps

`tsl/moments.js` draws four moments and three warps in the post chain; each is a branch under `If(strength > 0)`,
so a stage at rest costs what the chain did. The strengths are the VJ's own `k` (`V.moment.k`, `V.warp.k`; Calm's
half is the conductor's) times a life that is 0 at both ends, so a look starts and ends on the plain picture. The
four heavy kinds (`HEAVY`: shatter, planet, screens, wire) and the three warps (streaks, portal, fold) obey the
budget's `vjfx`, read once when the moment or the warp starts (`latchOf`): one that began with it on runs to its end,
one that began without it draws nothing and takes no picture. No picture is held while a drift runs (`V.drift.on`; the
drift owns the pair). `V.level` 0 (Still) draws none. `looksOf(V, vjfx, out)` is the stage's pure half.

- **Shatter**: the frame as it was at the start (`held.capture()` once, in the stage's `render`) is cracked, then breaks into
  the 40 pieces of a table (`shardTable`, 8 x 5 sites, seeded, filled on the CPU at the start and uploaded as a uniform array)
  in one of five breaks (`SHARD_PATTERNS`), called by the music (`BREAK_CALLS`), never the last one again: shards that fall
  (loud), a honeycomb that turns on the spot (bright), plates that leave row by row (many drum hits), rings blown out (bass),
  slanted pieces drawn in (a tune). For the first half second (`SHATTER_S.crackS`) the frame stays whole while thin bright
  cracks run out along the pieces' edges from a seeded impact point (`crackAt`, `impactOf`); then the gap opens (`gapOf`), the
  live scene shows behind it darkened (`darkOf`, gone a second later) and each piece goes its way after its delay (up to 0.35
  s) for 1.5 s (`SHATTER_S.fallS`), fading out over the last third; the cracks' glow settles to a faint rim. A shatter moment
  lasts at least 3.4 s (the conductor rounds it up to whole bars). A pixel is mapped back through each nearby shard's move
  (`shardCore`, run on numbers as `shardAt` and on shader nodes) and is in the shard when that rest point is nearer the shard's
  site than its eight neighbours' and inside the frame. The shards are drawn in their own pass into a half-float target only
  while a shatter runs; the composite reads that picture (colour and cover) under the shatter's strength, so a stage at rest
  carries none of the shards' maths (a probe of the software WebGL2 renderer draws 2 a second with it out of the composite,
  0.46 with it in). The pass's shader is a function (`Fn`) of its own: the stage's nodes are built inside the composite's
  function, where the shards' `If`s and assignments would join the composite's stack and leave the pass covering nothing.
- **Planet**: a polar remap of the coordinates (`planetUv`): the ground at the middle, the sky at the rim, the angle
  mirrored about the vertical axis (no seam), eased in with the strength. It changes `vuv`, so the lens, the datamosh and
  the barcode strips are curled with it (browser case `planet_curls_inside_a_lens`).
- **Screens**: a wall of 4, 9 or 16 tiles of the one frame, the grid picked per moment from its seed (`gridOf`). Each
  tile is a seeded crop that shows 0.7 to 1 of the frame (never magnified past about 1.4x, so it stays sharp),
  mirrored or not, with a strong tint (`tileOf`'s hue: a checkerboard of two colours half a turn apart) and a wide
  black seam (`TILES.seam`). Each tile shows the frame held at the start (`held.capture()`, as the shatter) until
  its own delay, spread over the first 45 % of the moment, then the live picture, so the wall wakes tile by tile
  (the camera ring holds poses, not pictures: a per-tile delayed frame would need a render a tile). The tiles
  shuffle on each beat event of the frame (crop, mirror and tint are re-hashed from the seed and the beat count, 64
  shuffles to a wrap); no extra render.
- **Wire**: a pass of its own into a half-float target only while a wire runs (the composite reads it, so a stage at
  rest and every other moment carry none of its maths). It reads the stage parts' `depthTex` (the scene pass's
  depth, as the last draw left it): the jump of the linearised view depth between the pixel and four taps 1.4 px
  off (scaled to 1080p; `DEPTH_EDGE`) draws thick neon edges, 2 to 3 px at 1080p, in the palette's hue, near ones
  bright and far ones dim (`wireNear`); a faint scan grid, drifting with the moment, lies on the black; and the land
  is read as contour lines, a line each `CONTOUR.step` units of world height (the depth unprojected with
  `viewProjInv`) instead of speckle.
- **Streaks**: seeded radial rays and a wash at the middle and a pull of the coordinates toward it. Fast in, slow
  out: the pull rises over 0.7 to 1.1 s to the switch (the square of the way there) and eases back over about a bar
  after it (a half cosine, `streakPeak`, the bar at most 3.5 s), the rays narrowing and thinning out with it instead of
  being cut off.
- **Portal and fold** draw only after the switch (`V.warp.switched`); the stage takes `held.capture()` once, on the
  render of the switched edge, when the last draw is still the old world (a capture that returns false, before the
  first draw, copies nothing and is asked again). Portal: a ring grows from the middle, the live new world
  inside, the held old frame outside, a lit rim. Fold: the held frame is a page whose far side folds over along a seeded
  crease and away (the back darker, the crease lit, a shadow on the new world); the flap shows only where its mirror
  point is in the frame. A warp met after its switch with no
  held frame (`params.held` 0) shows the live picture and the rim only.
- The held texture's nodes are pointed at `held[0]` each update (the pair may swap). `held` is the held frame as the
  scene pass wrote it, toned and encoded as the composite does at the exposure of the moment it was captured. It has no
  bloom (the bloom pass is not kept), so the old world loses its glow at a portal's switch; left for the look run.

## Timewarp

The timewarp (`vj/timewarp.js`) sits between the rig and the layers: `step(dt, { cam, u, t, V, events, director,
terrain, gapS })` returns the same `{ cam, u, t, dt }` object each step, the rig's camera, uniforms and time with the
moment's changes on them. It records the live camera into a preallocated `Float64Array` ring (8 s at 30 a second: x,
y, z, look point, fov, roll, then the ring clock, `t`, `u.time`, `u.gt`), except while a rewind replays it. The ring
is emptied by a `reseed` event, by a rewind's cut and by a gap (`dt` or `gapS`, the page-clock seconds since the last
draw when the page was away, over 1 s), which also ends a camera moment on the live pose until a new one begins. A stutter or a rewind that
begins with under half a second in the ring is the live pose for the whole moment. It reads `cam`, `u`, `terrain`
and `director` (bar phase) and `V.moment` / `V.warp`; scene-wire hands them in (`warpIn`).

- **bullet**: `t`, `u.time`, `u.gt` stay at their first values and `dt` is 0 (so the particles and lights hold too)
  while the camera swings 180 to 270 degrees round a subject, the nearest of the sculpture and, but in a place or tube,
  the objects' lights and the beacon bases, 6 to 70 u away (`pickPivot`; with none, `SWING_PIVOT`, 24 u, ahead),
  looking at it; it stays 1.3 u over the land. A drawn place is made ahead of the flight only: there the camera goes to
  one side, across to the other and home, nearer on the way, at the most 55 degrees (`PLACE_SWING_DEG`; less in a wide
  picture, whose side edge stays within `PLACE_EDGE_DEG` of straight ahead) and as far as the place has room. A held or
  replayed pose keeps the flight's anchor of its moment too (the place and the centre piece are set by it), and `rise`
  looks as far ahead as it is high over such a place and stays under a room's ceiling. The frame stage drains a slight share of the colour (`BULLET_DRAIN`
  0.4, eased in and out) while time is held.
- **stutter**: `dt` 0 (a step with no time shows no lightning: a flash held there kept the picture white); on each half bar (every second beat of the director's bar phase) the pose and the times jump
  back to the start of the last whole half bar (two beats, the one before the current half bar when it began).
- **rewind**: the ring played backwards at 2 to 4 times (at most the ring's span over the moment's length, so it
  never meets the end), `t` running back and `dt` 0.
- **planet**: a climb to 80 to 120 u looking down, eased over the first 40 % (the curl is the frame stage's).
- **warps**: streaks punch the fov +20 degrees into the switch and let go along the streaks' curve, portal dollies 22 u forward (over the land), fold
  rolls the camera to a side from `V.warp.seed` (sign of cos(fract(seed * 0.37) * 2 pi)); each peaks at `switchAt`.
- **Ends**: when `V.moment.kind` clears the next step is the live pose, a cut (the conductor ends a moment on a
  downbeat). `V.moment.k` / `V.warp.k` scale every move (Calm sets 0.5: the one owner of the halving); Still and no
  `V` are the rig's own. The numbers come from the moment's seed (`rng.js`). Proof: `voidgarden-timewarp.mjs`.

## The parts in the scene

The camera (`motion.js`), the lens (`layers/lens.js`), the light rig (`layers/light-rig.js`), the objects
(`layers/objects-plan.js`) and the river (`layers/river-pulse.js`) read `V` (`input.vj`; none is today's
behaviour, and a neutral `V` gives every pick and number the scene had, exactly) and the conductor's
`vj-swap` events of their category in the step's `events`.

- **Ranked picks.** Each picker has a ranked form whose first item is today's pick, the rest drawn from a
  stream of their own by the same weights: `rankShots`, `rankLenses` (with `lensOfStyle` for the shape of
  a style that is not today's), `rankObjects`, `rankPatterns`, `rankActions`. The items are the names of
  `CATEGORIES`. At its own pick a module asks `V.fresh(cat, ranked)` and tells `V.seen(cat, item)`; a
  still has no `V`, so it takes the first.
- **Swaps.** A `vj-swap` applies its item at once and holds it until the module's next own pick: the shot
  (a section's change or the music's share; while a journey owns the camera it waits for the landing, and the
  landing step takes no drop cut), the lens style (it runs its bars, then the next pick), the
  river pattern (until the next section), an object (starts now; when three are up the oldest's life is
  cut to its fade-out and the kind starts as that slot frees, dropped at the next own pick; the moon stays
  out under the sky's own) and the light (a cue fires on the spot in a build, drop or groove; a break is
  soft light and ignores it; a forced word ignores it too). A river `reseed` event carrying `jump` (a
  warp's world change) leaves the section alone.
- **Build tension** `t` (only while `V.part` is `build`, times `V.level`, so Calm halves it and Still
  has none): the flight speed x(1 - 0.3 t), the field of view x(1 - 0.12 t) (a push-in), the lens radius
  x(1 - 0.3 t) and the light's gap x(1 - 0.6 t), read at each downbeat so a rising tension quickens a
  gap already running. Lens motion is the content wave's.
- **Break**: the shot pick weights the aerial and the orbit x3 (`boost`); the light keeps no gaps of its
  own. **Drop**: a swap of `light` is a cue at once. **Groove**: only swaps.

## The title

The track's title never lands as a slam or an overlay: it shows only inside the world, once a track at most, for 4 to
6 s (the seed picks the life and the form), fading in and out of the haze. The conductor's `vj-title` event asks for it;
the marks layer (`layers/marks-plan.js`) takes the page's `track.headline`, folds it with `titleGlyphs` (NFD, accents
dropped, a small table for the letters NFD leaves such as Ø Æ Œ Ł, upper case, the atlas's characters, any run of
other characters or whitespace between them one space, 24 glyphs, a longer title cut back to its last whole word) and writes one of three forms:
star letters in the sky (`STAR_FONT`, now every atlas character, at most 14 glyphs and 224 dots, about 40 units across,
on the side opposite the key's stars while they are up), letters lying on the
land beside the river, or lights over the river tracing the letters (12 glyphs) that drift down with the water.
The letters stand close (`MARKS.title`: the land letters 72 units ahead, up to 8 high; the stars 125, about 36
across; the river lights 84), so they read large in the frame, and sit in the scene: the hues are the palette's (never
white), the alpha is a little under 0.6, the letters on the land have a soft glowing edge, and the marks layer lights
them with the sky's light and draws them through its fog (`look.z` of the glyph, 1 for the title only).
Every piece has a world anchor ahead of the camera; Still and the budget's effects rung show none.
`?vg-debug=title` asks for it.
