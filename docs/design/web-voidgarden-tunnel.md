<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the tunnel

The tunnel is one of the worlds ([web-voidgarden-worlds.md](web-voidgarden-worlds.md) has their seams); the theme's page is
[web-voidgarden.md](web-voidgarden.md), what stands in the tube is in [web-voidgarden-fill-worlds.md](web-voidgarden-fill-worlds.md).

The land's own ring, bent into a tube (`worlds/tunnel.js`, the shader twin in `tsl/tunnel.js`); the land layer, its
terrain cache and its art modes are untouched, so the walls are the ground's shading seen from inside.

- **The bend** (`bendOf`, the vertex hook): a ring vertex keeps its flat place `(x, h, z)`; `u = x - path(z)` becomes an
  angle `phi = u / arc` (clamped to a half turn each side, so the far vertices fold into the roof's seam) and the
  vertex goes to `path + (a - d) sin phi`, `axisY - (b - d) cos phi`: an ellipse (`a` 34 wide, `b` 22 high) round the
  flight line. `d` is the push of the land's height (rock bulging in, up to 3.2 units, full at height 18) and of a
  rib every 36 units (1.6). `arc` is 14 so the whole circumference (88 units) is inside the nearest ring's reach
  (72 each side): the land's ring cut-out measures x in world places and would leave a hole in the roof otherwise.
- **The flight line** is the tube's: `path(z)`, two waves of the seed (10 and 4 units, 340 and 131 long). The axis'
  height follows the camera's (smoothed over 1.2 s, never more than 4 units off it, the camera 0.55 `b` under the
  axis), so the tube is round the camera whatever the shot's altitude (the high shots fly 48 units up, the low ones
  skim); the first frame of a visit is at the camera at once. The centre follows the camera across too: `axisX`
  starts at the camera's offset from the flight line (the journey leaves it up to 58 units off) and eases back to
  the line over 1.2 s, the camera never more than 17 units from the centre. A build unprimes the axis, and until the
  visit's first `update` the flight reads the flat ground's floor, so a still does not depend on the frames before
  it. The tube is also the camera's cross-section to roam (the flight note): `seam.tube` is `TUBE`, `seam.roamY`
  the part of the camera's height the axis does not follow. `seam.height` is the tube's floor while the world shows (the lower wall plus the most the walls bulge, so
  the flight's clearance covers them) and is put back on dispose; `off` is the river, flora, beacons, marks and
  objects (they stand on the flat land or along the river line).
- **The look** (colour hook): the land's detail (and its art modes) lit by the palette's two colours round the wall,
  a glow at each rib, a lane down the floor, a strip along the roof, the far end falling to nearly black at 330
  units. The beat's pulse in the lights is the extras, gated by `wfx` and Motion (`light`).
- **The approach** (`approachMove`, `MOVES.approach`, about 8 s in whole bars): going in (ground -> tunnel) it flies into the cave mouth (the next
  bullet); with no mouth to fly into (no terrain seam) and on the way out (tunnel -> ground) the camera rushes on 12 units, dips 2 and
  the lens opens 12 degrees over the first 55 %, then settles back; everything is still at k = 0 and 1. The lens opens 12 degrees at
  the middle either way. The world changes in the middle and the journey camera bridges the terrain swap as for every
  journey, and keeps the camera 2.4 units over the land under it (and 2 over a world's own `floorAt`) while it does (`pose`'s `seam`).
- **The way through the end** (`vj/way-out.js` the timing, `tsl/way-out.js` the pass, `ctx.chain.wayOut` in `tsl/post.js`,
  `layers/journey-cover.js` `wayOut` writes it each frame). Out of the tunnel: the round at its end opens onto the coming scene's own sky
  (below) and comes nearer, thrown by each beat (`nearOf`, down to `OUT.near` of its distance). The journey is as many whole bars before the change as
  after it (`lengthOf`), so the worlds change on a bar's first beat; where the tempo was read a little wrong, a bar line up to `OUT.early` before the
  middle brings it, a beat from `OUT.beat` after it, any moment from `OUT.late`. At the change the last picture of the tunnel is held and
  drawn as the wall of a tube being flown through (a point at `1/x` of the picture's middle looks up `1 / (1/x + s)`), cut into plates that
  come loose, tilt, show their lit edge and fall away round the opening, and the live new world is in the opening. Each beat throws the opening
  wider (`openOf`, never narrower); on the fourth (`OUT.beats`) the last of the wall goes past the edges and the journey ends. A drop on the way
  changes the worlds at once and bursts the wall from wherever the opening is, over one beat (`OUT.burst`), and does not end the journey. At Calm it opens evenly, without throws or tilting plates.
  The way in ends alike: the camera flies into the mouth, the lamps of the bore stream past in the scene's two colours (`COVERS.approach` `lit`, tsl/hits.js `litBore`), and on
  the bar line the bore breaks open onto the tunnel. The bore is the last picture held, so its lamps go on streaming past round the opening: neither the wait for a bar line,
  nor for a tunnel that is still compiled, nor the four beats of the opening are black.
  It is the usual way out of a passage (a tunnel or a drawn room) into the open: the conductor starts it exactly as many bars before the scene's end as it
  needs (`flightOut`); held up on that bar it does not fly, and another change comes on the line. Or it starts in a build once its tension passes `OUT.build`; then it creeps on (`OUT.wait`) so the drop finds it nearly open, and is over
  with the wall, by the drop's fifth beat. No flight begins in a drop's first phrase (`vj/drop-room.js`), and none creeps on past the most a scene stands. The music
  asks for another way with a drop that falls at that moment, a breakdown quieter than `OUT.hush`, the ink scene, or a missing pass; and a flight that has come far
  (a long mix) goes through black on the line, where its depth starts over.
  How the wall goes is picked by the means of the last seconds (`mannerOf`, `MANNERS`: tiles, slabs, splinters, sand, a shutter, a star), never one of
  the last two; energy sets how fast and how torn, the highs how fine, the bass how far the pieces tilt.
- **The coming sky** (`layers/outside.js`, `tsl/outside.js`): a disc in the opening draws the next scene's sky, sun, fog and ground with the sky layer's own
  code, from uniforms painted ahead for the coming seed, kind and palette (`ctx.shading.coming`, `layers/sky.js` `writerOf`; its air from
  `layers/atmo/ahead.js`), so nothing changes colour when the worlds change places. It is made only for a way out and hidden outside it. Under black light
  it wears that visit's inks and outlines too (`tsl/atmo/blacklight.js` `blacklightAhead`), for there the scene's colours come from a pass over the whole picture.
- **The pass** compiles when the journey starts (`J.clear` says it stands ready) and costs nothing outside it. Where it is not ready or shed, the bore's
  lamps cover the change for a moment (out of the tunnel `COVERS.approach.back`: k 0.44 to 0.56; into it as above) and the change comes at 0.5. A pass that is compiled only after the change holds
  nothing: the opening is counted from the change (`J.out`), so a picture held later would stand frozen until the journey's end.
- **The cave mouth** (`worlds/cave-mouth.js`; the layer `cavemouth`, drawn in the backdrop with the land): going in, a mound of rock stands
  on the flight line ahead, its front cut by a round opening with a rough edge that bores 18 units into the hill. The hill is an ellipsoid
  (62 to 80 wide, 28 to 38 high, 50 to 64 deep, the opening 8 to 11 across, all from the visit's seed: `shapeOf`) written into one mesh of
  1.5 thousand vertices (the same arrays, rewritten in place for a seed, never a new buffer), its face lumpy, the opening's rim waving
  (`rimAt`). One draw (`count` 1) in the journey's first half, `count` 0 otherwise (the mesh stays visible, so the scene's compile
  warms it with the first frame of the page and its first frame builds nothing; a phone draws the same mesh). Its colour is the ground's
  own light (the sky layer's shading nodes: sun, sky, fog, the height mist), the rock in a grey-brown mixed with the palette, lit from the
  camera's side whatever way the mood's sun lies (a sun behind the hill would leave a silhouette), dark at the lip and black down the
  bore, coming out of the haze over the journey's first fifth.
  The move plants the mouth (`MOUTH`, the record the move, the layer and the tunnel share): while `k` is under 0.15 it follows the rig,
  placing the pole (the middle of the rim) 7 units before the goal, the goal where the rig will be when the camera is in (`IN_AT`, `k` 0.49, at the
  rig's measured speed, 10 to 30 units a second) on the flight line, the floor the highest terrain over the patch. From then it is planted.
  The camera keeps the rig's pace along the flight, corrected toward where the plan had the rig (so it is at the goal exactly at
  0.49 whatever the rig's pace did), and is lined up on the bore's axis in height and across by 0.26 and looks down it: it passes inside the rim
  at about k 0.42 and is 7 units in the bore at 0.49. The cover is the bore's inside, its lamps in the dark: it rises later for this kind (0.38 to 0.48:
  `COVERS.approach.from`, `to`) so the hillside is seen first, and stays until the tunnel stands (`J.open`), when the way through takes it apart; without that
  pass it is full to 0.52 and clears by 0.64 (`fallFrom`, `fallTo`) so the tube's first metres show. The tunnel's real build ends the way in (`MOUTH.entered`): the camera is released to the old rush (the journey camera bridges
  the rig change), and the hillside is gone (a build made ahead on a stage leaves it alone).
  The first metres: the tube's colour hook adds daylight after the surface's colour (so every fill surface wears it): warm, on the wall's
  own rock (the land's shaded colour, a seventh of the surface's colour kept), `1 - smoothstep(36, 72, entry - z)` along the flight from the entry
  (`daylightAt`: full over the first 36 units), times a strength (`mouthK`) that is 1 until the cover has lifted (k 0.64) and eased to 0 by the
  journey's end (0 outside this journey and on the way out). Two uniforms (`mouthK`, `mouthZ`) in the graph every tube already has: the take adds no build for it.
  The hill is made once with the layers; at rest it makes no draw (the count-0 mesh is still in the render list and the node update) and in the first half of a journey one small draw.
  The plan measures the journey's own length (a Calm journey is longer) and the pole's x is drawn toward the rig's heading (most of the way, 12 units at most off the flight line). A crash hit (`vj/timewarp.js`) does not push the camera while the steer runs.
- **Proofs**: `node/voidgarden-cave-mouth.mjs` (the hillside on the flight line ahead, the opening where the camera is steered, the camera inside the rim and
  never in rock over 32 runs, the cover full only with the camera in the bore, the light full at the entry and none past its reach, the same seed
  the same hillside, one mesh in the first half only, nothing per step allocating) and `voidgarden_cave_mouth.py` (the hillside in the picture, the view dark at
  the cover's peak, the first metres lit, no node build or pipeline on the hillside's first frame and none added at the take).
- **Proofs** (the tube): `node/voidgarden-tunnel.mjs` (the mirror closes the tube; the camera stays inside the ellipse over 60 s
  of every section with the drag's swing and the timewarp's moments, against the real bent wall; the approach keeps the camera inside the wall and over the ground, both ways; the approach is continuous through the rig, the journey camera and the
  swap; hooks installed and put back; nothing per frame allocates) and `scripts/web-checks/voidgarden_worlds_tunnel.py` (the shader's
  vertex function read back against the mirror). The tunnel's second kind, the sponge corridor: [web-voidgarden-sponge.md](web-voidgarden-sponge.md).
