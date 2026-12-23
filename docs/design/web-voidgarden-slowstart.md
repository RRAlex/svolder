<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the slow-start option

An option for a calmer start, off by default, in Void Garden's web menu only (a `Slow start` check row under the
`Motion` heading, after Motion's own rows): nothing in the TUI, the config, the daemon or a key. The pref is `slow-start`
(`states.js` `slowStartOn`), kept like the other rows.

## What it does

One pace `k` in `[0.55, 1]` scales only the live VJ's own cadence (`vj/conductor.js`, the `5.2` hooks): the wait
between crazy moments (`momentGap`, divided by `k`), the groove swap chance and the cover-lens offer chance
(multiplied by `k`). The music keeps every hit it asks for: a drop, a peak, an accent, the camera and the post are untouched
("music wins"). Off, the pace is exactly 1 and the conductor is as it was.

`paceOf` (`vj/slowstart.js`) is a pure function of its numbers (`on`, `sessionS`, `level`, `forced`, `word`); nothing in it
reads a clock or an hour:

| When | Pace |
| --- | --- |
| off, Motion Still, any forced VJ word (`part:`, `moment:`, `hit:`, `warp:`, `journey:`), `slowstart:off` | 1 |
| the first 20 min of live music | smoothstep 0.55 to 1 |
| after that | 1 (the full pace) |

Motion Calm keeps its own calm and multiplies it over the pace. Overrides (Still, forced words, `slowstart:`) change only the
output, never the curve underneath. The word `?vg-debug=slowstart:warm|full` pins 0.55 and 1 (for cards and checks; a
pinning word turns the option on by itself, `slowstart:off` forces 1).

## The session

`createStart` (same file) counts only seconds of live music the conductor steps: not quiet, paused, muted, gapped,
hidden or at Still. 45 minutes without live music, or turning the option off and on, starts a new start; so does a
change of Renderer, which mounts the theme anew as a reload does. The page
only hands in `on` and the word at the Motion poll; the curve and the conductor read no clock.

## What it never touches

`frame(seed, t)`, the seeded scene and the stills: the pace reaches only the conductor's live draws.

## Checks

`node/voidgarden-slowstart.mjs` (the table, the session, no hour read, the pace never stepping, the conductor over a 20-minute
fixture: fewer moments and swaps in the start, a drop still fires its hit, the same events twice), `node/voidgarden-dash.mjs`
(the row and its place under Motion), `voidgarden_slowstart.py` (the row in the menu, kept across a reload, the live pace,
a still equal on and off).
