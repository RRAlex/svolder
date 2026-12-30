<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: even frames

What keeps one frame about as dear as the next. A picture that costs 8 ms on average and 60 ms now and then stutters; what can be
spread over frames is spread, and what is known already is not worked out again.

## The land's heights in script

What stands on the land asks the terrain's script mirror (`layers/land.js` `createTerrain`) for its height: four or five octaves
of noise a time, the unit all of this is counted in. A height depends on the terrain and on its drift (`terrain.morph.key`) alone.

| Who asks | How it is spread |
| --- | --- |
| The forest (`layers/flora.js`) | each grid keeps its cells (`keptCells`): a step of the flight plants only the cells that came into the grid, `PLANTED` of them a frame at most (a new land grows over some frames, the near trees first; a wood that stands is left until its next one is whole). A step of the drift renews `RENEWED` trees a frame and hands the grid over when the last is done. |
| An eruption (`layers/beacons.js`) | the table of heights the sparks fall on is made ring by ring from the vent (`heightTable`): `TABLE.first` in the eruption's own frame, `TABLE.more` in each after it, long before a spark flies that far. |
| The city (`layers/city.js`) | `SETTLED` towers a frame take the ground as it drifted. |
| The liquid's look for a place among the towers (`layers/liquid.js`) | it says how far on it will look (`ctx.cityAhead(z)`), and the city makes `MADE_AHEAD` cells a frame up to there. |

A still, a seek and a build do all of it at once (`frame.whole`), so the same place always gives the same picture.

`node/voidgarden-even-frames.mjs` flies the real layers over a renderer that draws nothing and counts the heights asked in each
frame: it is a number, the same on any machine, and `MOST` bounds it.

## The land's tiles

A pass costs the script (its command buffer, its submit) whatever it draws. The land's texture cache (`layers/land-cache.js`)
draws a rectangle of tiles into a level's layer of its three textures in one pass, and one drawing serves the five levels: its numbers are
written before each level (`take`), so there are two shaders in all, without and with the cell types' block, where the start
and each land made ahead wait for them.

## Shaders

A world's materials are compiled beside the frames (`gpu.js` `compile`), but the text of one shader is written in one go: a big
material holds the page for that long. On WebGL2 the browser links beside the page only where it has `KHR_parallel_shader_compile`;
without it every link is waited for, and a start takes as long as all the links together.

## Reading the GPU's time

The budget walks by the GPU's own time. A draw that copies the picture made so far (glass, a lens) cuts its pass in two;
`timeWholePasses` (`gpu.js`) gives the second part timer slots of its own, so the time read is the whole pass's.
