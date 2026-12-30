/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The words the page's address asks for: `?vg-debug=nosky,world:cave`. Pure, and it imports nothing: what each word means is with what it asks of
// (debug.js knows them all).

/** The words of an address's query, in small letters. */
export const askedWords = (search) => (new URLSearchParams(search ?? '').get('vg-debug') ?? '')
  .split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);

/** Whether it switches the fill off (`fill:off`): a world then wears one style of its own, with no set pieces and no life. */
export const fillOff = () => askedWords(globalThis.location?.search).includes('fill:off');
