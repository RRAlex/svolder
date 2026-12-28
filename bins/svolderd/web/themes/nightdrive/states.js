/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the scene shows of the page's mood (core/page-mood.js).

/** Whether the scene is drawn dull (greys, nothing moving): the device is out of reach, or the page is lost or waiting. */
export const dullMood = (mood) => mood === 'unreachable' || mood === 'lost' || mood === 'wait';

/** Whether the mountains lie flat: the device is out of reach, or the stream is lost. */
export const flatMood = (mood) => mood === 'unreachable' || mood === 'lost';
