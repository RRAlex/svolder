/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The drawn kinds' debug words: each stands in the place of a world of the page for every seed while the address asks for it
// (`?vg-debug=world:<word>`). With no such word nothing but this module loads here; the kinds of a live set are ./places.js's.
//
//   KIND_HOSTS            the words and the world each one stands in for (its name is what the other layers read)
//   isKindWord(word)      whether `word` is `world:<one of them>`
//   hostOf(word)          the world shown for `world:<word>`: the host of a drawn kind, else the word itself
//   kindAsked(search)     the kind's word the address asks for, or null
//   loadKind(search)      a promise of `{ host, create() }`, or null

import { lightsAsked, lightsOf } from './index.js';
import { askedWords } from '../address.js';

export const KIND_HOSTS = Object.freeze({
  sea2: 'underwater', instrument: 'tunnel', cave: 'tunnel', machine: 'tunnel', library: 'tunnel',
});

export const isKindWord = (word) => word.startsWith('world:') && Object.hasOwn(KIND_HOSTS, word.slice(6));

export const hostOf = (word) => (Object.hasOwn(KIND_HOSTS, word) ? KIND_HOSTS[word] : word);

export function kindAsked(search) {
  return askedWords(search).find(isKindWord)?.slice(6) ?? null;
}

export async function loadKind(search) {
  const word = kindAsked(search);
  if (!word) return null;
  const asked = lightsAsked(search);
  const [{ createKindWorld }, kind, lights] = await Promise.all([import('./kind-world.js'), import(`./kind-${word}.js`), lightsOf(asked)]);
  return { host: KIND_HOSTS[word], create: () => createKindWorld(kind.default, KIND_HOSTS[word], lights, asked) };
}
