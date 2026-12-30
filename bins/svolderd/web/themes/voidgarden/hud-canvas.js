/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The one 2D canvas of a panel over the scene, as large as the panel on the screen.
//
//   createSheet(win, root, canvas)   -> `{ context(), fit(c), again() }`: its context (null where there is none), asked for at the first draw; `fit` gives it
//                         the panel's size and the screen's density when they have changed, `again` makes the next `fit` do it in any case

export function createSheet(win, root, canvas) {
  let ctx;
  let sized = '';
  return {
    context: () => { ctx ??= canvas.getContext?.('2d') ?? null; return ctx; },
    again: () => { sized = ''; },
    fit(c) {
      const rect = root.getBoundingClientRect();
      const dpr = win?.devicePixelRatio ?? 1;
      const key = `${rect.width}x${rect.height}@${dpr}`;
      if (key === sized) return;
      sized = key;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
  };
}
