/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Night drive's list: the core's list of options next to the chip that opened it, dressed in
// Night drive's classes and kept inside its page, over it in the lower half of the page, else under it.

import { dressList } from '../../core/preset-asks.js';

export { closeList, closeOf } from '../../core/list.js';

export const openList = dressList({
  classes: { list: 'nd-list', option: 'nd-opt' }, root: '.nd', place: 'auto',
});
