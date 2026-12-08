/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The categories the conductor swaps and the memory keeps fresh, each its list of names: the shots,
// the lens styles, the objects, the river patterns, the light actions and the VJ's moments, hits and
// warps (vj/state.js), and the veils (layers/veil-kinds.js: seeded scene content, so the conductor never
// picks one; the category names them for the checks and the readout). It imports the layer modules, so
// no layer module imports it.

import { ACTIONS } from '../layers/light-rig.js';
import { STYLES } from '../layers/lens.js';
import { NAMES } from '../layers/objects-plan.js';
import { PATTERNS } from '../layers/river-pulse.js';
import { VEILS } from '../layers/veil-kinds.js';
import { SHOTS } from '../motion.js';

import { HITS, MOMENTS, WARPS } from './state.js';

export const CATEGORIES = Object.freeze({
  shot: SHOTS,
  lens: STYLES,
  object: NAMES,
  river: PATTERNS,
  light: ACTIONS,
  moment: MOMENTS,
  hit: HITS,
  warp: WARPS,
  veil: VEILS,
});
