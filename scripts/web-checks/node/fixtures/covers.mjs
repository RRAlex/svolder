/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Twelve covers as their colour clusters: one colour, two, small accents, metals, pale ones, and three without colour (null: as good as none).

const c = (L, C, h, w = 1) => ({ L, C, h, w });
export const COVERS = [
  [c(0.55, 0.2, 25)], [c(0.5, 0.19, 25, 0.6), c(0.45, 0.2, 265, 0.4)], [c(0.6, 0.12, 195, 0.6), c(0.7, 0.17, 55, 0.4)],
  [c(0.65, 0.27, 340, 0.5), c(0.85, 0.15, 195, 0.5)], [c(0.75, 0.14, 85, 0.7), c(0.4, 0.07, 60, 0.3)], [c(0.5, 0.13, 145, 0.7), c(0.7, 0.13, 110, 0.3)],
  null, null, [c(0.5, 0.2, 300)], [c(0.8, 0.09, 10, 0.5), c(0.8, 0.08, 250, 0.5)], [c(0.45, 0.18, 255)], [c(0.88, 0.18, 98, 0.8), c(0.5, 0.16, 20, 0.2)],
];
