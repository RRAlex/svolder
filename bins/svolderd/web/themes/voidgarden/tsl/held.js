/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The last picture before the world changes, held for the pass that goes over from it to the new one.
//
//   createHeld(live, old, lay)   `live` the target the pass copies the chain's picture into, `old` the one that holds, `lay(renderer)` draws `live` into `old`.
//                          -> `{ on, fresh, before(renderer, changed) }`: `on` a picture is held; `fresh` (the pass sets it) `live` is of the last
//                          frame; `before`, called before the chain draws, holds it at the change and lets it go when there is none

export function createHeld(live, old, lay) {
  const self = {
    on: false,
    fresh: false,
    before(renderer, changed) {
      if (!changed) {
        self.on = false;
        return;
      }
      if (self.on || !self.fresh) return;
      if (old.width !== live.width || old.height !== live.height) old.setSize(live.width, live.height);
      lay(renderer);
      renderer.setRenderTarget(null);
      self.on = true;
    },
  };
  return self;
}
