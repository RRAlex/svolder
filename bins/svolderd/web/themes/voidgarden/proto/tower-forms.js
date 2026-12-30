/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The clock tower's four forms (kind-machine.js puts a visit's two together): the music that brings each, the sizes the song sets, and the measures
// of the tower they share. Each is drawn in a file of its own; what its acts bring is the same in all of them (./tower-acts.js):
//   hall      the works behind the clock faces, wheels on both walls (./tower-hall.js)
//   orrery    a model of the planets: suns on columns, spheres on long arms round them, under a chart of the night (./tower-orrery.js)
//   bells     the chamber at the top: bells in frames of timber along pale walls, the morning through tall slatted openings (./tower-bells.js)
//   apart     a watch taken apart, its pieces in their order along the way in a bright air (./tower-apart.js)
//
//   FORMS, sizesOf(mood)     the forms (./forms.js), and what the music sets of their sizes when a visit is made

import { sized } from './forms.js';

export const FORMS = Object.freeze({
  hall: Object.freeze({ by: Object.freeze({ loud: 0.8, dense: 0.9 }) }),
  orrery: Object.freeze({ by: Object.freeze({ hum: 0.9, tempo: 0.1 }) }),
  bells: Object.freeze({ by: Object.freeze({ tune: 0.9, bright: 0.8 }) }),
  apart: Object.freeze({ by: Object.freeze({ dense: 0.1, loud: 0.2 }) }),
});

export const TAU = Math.PI * 2;
/** The room: the floor's height, the walls' distance from the middle, how long a bay is, and how far apart the toothed rings stand. */
export const FLOOR = -10.5;
export const WALL = 18;
export const BAY = 48;
export const RING = 96;
/** The works: how big a tooth is, the teeth of a train's three wheels and of a ring, and how far the works go in a step. */
export const MODULE = 0.34;
export const TEETH = Object.freeze([34, 17, 12]);
export const RINGTEETH = 78;
export const STEP = 0.62;
/** The clock faces: their radius, the height of their middle. */
export const DIAL = Object.freeze({ r: 8.4, y: 2.4 });
/** The bells of the act: how far each hangs behind the first, how far across, how big. */
export const BELLS = Object.freeze([[0, 0, 1.36], [17, -9.6, 0.95], [23, 9.4, 0.84]]);
export const PENDULUM = 24;

/** What is little and what is much of each size, and the measure that sets it. */
export const SIZES = Object.freeze({
  /** How big the planets and their suns are. */
  planets: Object.freeze([0.9, 1.25, 'bass']),
  suns: Object.freeze([2.4, 3.6, 'loud']),
  /** The bells in their frames: how big, and how far they swing out. */
  bells: Object.freeze([0.94, 1.2, 'bass']),
  swing: Object.freeze([0.45, 0.95, 'loud']),
  /** The wheels of the watch taken apart: how big. */
  parts: Object.freeze([0.85, 1.1, 'loud']),
});
export const sizesOf = (mood) => sized(SIZES, mood);
