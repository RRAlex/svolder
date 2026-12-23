/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The blacklight atmosphere: deep violet, with the edges, the river and the centre piece glowing fluorescent and pulsing
// on the beat. The body writes the sky's and the land's light violet each frame, pushes the palette's two colours (the
// river and the sparks read them: `u.colA`, `u.colB`) toward fluorescent cyan and magenta, and puts a glow, a halo, on
// the centre piece wherever the `ctx.hero` record says it is (`at` and its size: whatever kind of centre piece shows),
// so a phone with the world effects off still reads blacklight. With the effects on (`ctx.atmo.wfx`) a post hook of its own
// (tsl/atmo/blacklight.js `blacklightHook`, one more pass in the chain's world-hook seam, existing only while the
// blacklight shows) takes the picture to violet, draws its edges in fluorescent light and keeps the saturated parts
// glowing. The pulse rolls on the beat events (`frame.events`), never on a free clock: nothing pulses in silence, and
// nothing at Motion Still or in reduced motion (the frame's level is 0), half as much in Calm. A blacklight that rolls
// into a visit at a section change has the body only (a hook changed mid-visit would compile at once).
//
//   createBlacklight()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), warm(ctx, on), extras }`
//   VIOLET               the target of a light's colour: a lightness `l` becomes `l * mul + add` in each channel

import { blacklightHook, haloMesh } from '../../tsl/atmo/blacklight.js';

/** The size the halo takes from a centre piece of size `size` as the atmosphere rolls in (`k`, 0 to 1): eased down to at most 5, so a big piece's
 * halo does not flood the lower half. Other readers of the piece's size are not touched. */
export const haloSizeOf = (size, k) => size - k * Math.max(0, size - 5); // 0.46.0 4.3 hook
import { LIGHTS } from './noir.js';

export const VIOLET = Object.freeze({ mul: Object.freeze([0.55, 0.1, 1.1]), add: Object.freeze([0.02, 0.004, 0.06]) });

/** The fluorescent targets of the palette's two colours: cyan, then magenta (linear). */
const TO_A = Object.freeze([0.1, 0.85, 1.0]);
const TO_B = Object.freeze([1.0, 0.2, 0.85]);

/** The Motion level a frame asks (the VJ's and the rig's, the lower). */
const levelOf = (frame) => Math.min(frame.vj?.level ?? 1, frame.u?.light ?? 1);

/** A colour taken `k` of the way to its violet. */
function violet(c, k) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  c.r += (l * VIOLET.mul[0] + VIOLET.add[0] - c.r) * k;
  c.g += (l * VIOLET.mul[1] + VIOLET.add[1] - c.g) * k;
  c.b += (l * VIOLET.mul[2] + VIOLET.add[2] - c.b) * k;
}

export function createBlacklight() {
  let parts = null;
  return {
    name: 'blacklight',
    extras: true,

    build(ctx) {
      const { atmo } = ctx;
      const halo = haloMesh(ctx);
      // shown while it is made only to be compiled (its level is 0, it draws nothing): a hidden object is not compiled
      halo.mesh.visible = atmo.warm === true;
      atmo.root.add(halo.mesh);
      parts = { halo, pulse: 0 };
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('blacklight', () => {
          const hookParts = { amount: ctx.S.uniform(1), beat: ctx.S.uniform(0) };
          return { hook: blacklightHook(ctx, hookParts), parts: hookParts };
        });
        atmo.post = made.hook;
      }
    },

    warm(ctx, on) {
      if (parts) parts.halo.mesh.visible = on;
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, u, atmo } = ctx;
      const level = levelOf(frame);
      const events = frame.events;
      parts.pulse *= Math.exp(-(frame.dt ?? 0) * 4);
      if (events) {
        for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') parts.pulse = Math.min(1, level);
      }
      const made = atmo.hooked('blacklight');
      if (made) {
        made.parts.amount.value = k;
        made.parts.beat.value = parts.pulse;
      }
      if (env) {
        for (let i = 0; i < LIGHTS.length; i++) violet(env[LIGHTS[i]].value, k * 0.9);
        env.stars.value = Math.max(env.stars.value, 0.5 * k);
        env.sunI.value *= 1 - 0.6 * k;
      }
      if (u) {
        const boost = 1 + 0.7 * parts.pulse * k;
        const a = u.colA.value;
        const b = u.colB.value;
        a.r += (TO_A[0] - a.r) * 0.8 * k;
        a.g += (TO_A[1] - a.g) * 0.8 * k;
        a.b += (TO_A[2] - a.b) * 0.8 * k;
        b.r += (TO_B[0] - b.r) * 0.8 * k;
        b.g += (TO_B[1] - b.g) * 0.8 * k;
        b.b += (TO_B[2] - b.b) * 0.8 * k;
        a.multiplyScalar(boost);
        b.multiplyScalar(boost);
      }
      // the centre piece's halo, wherever the record puts it this frame
      const hero = ctx.hero;
      const { halo } = parts;
      if (hero?.at && hero.t === frame.t && hero.at.size > 0) {
        halo.at.value.set(hero.at.x, hero.at.y, hero.at.z);
        halo.radius.value = haloSizeOf(hero.at.size, k) * 1.8; // 0.46.0 4.3 hook
        halo.level.value = k * (0.3 + 0.9 * parts.pulse);
        halo.mesh.visible = true;
      } else {
        halo.mesh.visible = false;
      }
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      const { atmo } = ctx;
      const held = atmo.held ?? null;
      const { mesh } = parts.halo;
      atmo.root.remove(mesh);
      if (held) held.push(mesh.geometry, mesh.material, mesh);
      else {
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose?.();
      }
      if (atmo.post === atmo.hooked('blacklight')?.hook) atmo.post = atmo.identity;
      parts = null;
    },
  };
}
