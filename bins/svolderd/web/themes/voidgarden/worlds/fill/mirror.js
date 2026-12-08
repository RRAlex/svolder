/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mirror's fill: its forms. The mirror has no wall to put a pattern on and no flight line to stand pieces along, so its
// fill is the schedule alone: the forms are the surfaces (`horizon`, `side`, `four`, `kaleido`, in the order of tsl/mirror.js
// `FORMS`), the kit runs them along the flight like any world's surfaces, and the world's post hook draws the pair on
// show (worlds/mirror.js). A form is a function `(ctx, uvw) -> fold` where `uvw` is `{ p, parts }` (the point in
// aspect-corrected centred coordinates and the hook's uniforms) and the fold is tsl/mirror.js's `{ x, y, dist, refl, line }`
// (where the picture is read, how far into a reflected part the point is, whether it is reflected, the distance from the
// nearest fold line), not a colour. `mirror:<form>` forces one. No pieces, no life.

import { registerFill } from '../fill.js';
import { FOLDS, FORMS } from '../../tsl/mirror.js';

const surfaces = Object.fromEntries(FORMS.map((name) => [name, (ctx, uvw) => FOLDS[name](ctx.S, uvw.p, uvw.parts)]));

export default registerFill('mirror', { surfaces, pieces: {}, life: [] });
