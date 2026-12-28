/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Paper's list: the core's list of options next to the word that opened it, dressed in
// Paper's classes and kept inside its page, under it.

import { dressList } from '../../core/preset-asks.js';

export { closeList, closeOf } from '../../core/list.js';

export const openList = dressList({
  classes: { list: 'plist', option: 'p-opt' }, root: '.paper', place: 'below',
});
