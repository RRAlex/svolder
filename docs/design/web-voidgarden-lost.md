<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: a lost GPU

What the scene does when the browser takes the graphics away: a driver's reset, a graphics process that died, a
context taken back. The code is `reset()` in `themes/voidgarden/scene-wire.js`; the rest of the renderer is in
[web-voidgarden.md](web-voidgarden.md#the-scenes-loop-and-the-tiers).

Nothing is restored in place, since every texture and pipeline went with the device. Scene and renderer are let go, the
still says `The browser reset its graphics. The scene comes back by itself.`, the feed goes on, and the theme is mounted
anew: a TV has nobody at hand to reload it.

- **When**: 3 s after the loss; when the graphics are then refused or lost again, 30 s later; and once more after 2
  minutes, because Chromium gives an address no graphics for over a minute after two losses in a row. A page that is
  hidden, or has a menu or a popup open, waits for that to end (a mount shuts them), and so does a switch of themes that is
  going. Nobody asked for the mount, so the focus is not moved to the menu button; one that was inside the theme's own page
  goes with that page.
- **Not for ever**: a scene may itself be what brings the graphics down. After the third return the words are `The browser
  reset its graphics. Reload the page to get the scene back.` and nothing more is tried. The count starts over once a
  scene has drawn for an hour (seconds drawn, so a hidden page heals nothing). It is kept for the page's life, so a
  reload starts over too.
- **True words**: graphics refused in a tab that lost them before (`svolder-vg-lost` in `sessionStorage`, so also after a
  reload) are told as the reset, not as `This theme needs WebGPU or WebGL2`.
- **The tier** is chosen again. A browser that then gives WebGL2 alone draws on it until the next mount; nothing is kept
  of it.
