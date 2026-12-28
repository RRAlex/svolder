/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Signal's list: the core's list of options next to the chip that opened it, dressed in
// Signal's classes and kept inside its page, under it.

import { dressList } from '../../core/preset-asks.js';

export { closeList, closeOf } from '../../core/list.js';

export const openList = dressList({
  classes: { list: 'sg-list', option: 'sg-opt' }, root: '.sg', place: 'below',
});
