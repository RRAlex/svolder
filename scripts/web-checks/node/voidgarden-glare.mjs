/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the show's full-picture effects (themes/voidgarden/tsl/hits.js, tsl/flash.js, vj/journey.js) on pictures of the scenes:
// fixtures/scene-pixels.json has a grid of pixels of twelve of them, dark and bright, lands, drawn places and tunnels, and the shader's own text is worked
// out on each pixel (fixtures/tsl-numbers.mjs). The negative is a picture with colours and depth of its own and never a white one, however dark the scene is,
// and no effect keeps a picture near white for longer than a quarter of a second. "Near white": every channel over 0.72. Nor does one leave a black screen.
// Run: node voidgarden-glare.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme (an old one, to see a case red); `VG_GLARE=1`
// prints the numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { okLater: ok } = cases(process.argv[2]);
const say = process.env.VG_GLARE ? (...x) => console.log('   ', ...x) : () => {};

const {
  HIT_SPEC, FLASH, coverPlay, coverTones, createHitStage, flashLength, hitEnvelope, journeyCover,
} = await load('tsl/hits.js');
const { BODIES, darkOf, levelOf } = await load('tsl/flash.js');
const { COVERS, JOURNEYS, coverOf } = await load('vj/journey.js');
const { bakeSheet, sheetAt, sheetOf } = await load('tsl/cloud-sheet.js');
const { createV } = await load('vj/state.js');
const { OUT, lengthOf, radiusOf, startOut, stepOut } = await load('vj/way-out.js');
const { reachOf } = await load('tsl/way-out.js');
const { composeHook, noirHook } = await load('tsl/atmosphere.js');
const { worldOutput } = await load('tsl/post.js');

const NEAR_WHITE = 0.72;
/** The longest a picture may be near white, seconds. */
const MOST = 0.25;
const STEP = 1 / 60;
/** The seconds an effect's length in beats is at the slowest music that is not a rest. */
const slow = (beats) => (beats * 60) / 90;

/** The scenes: a name, the two colours (as the screen shows them) and `px`, each `{ c, x, y }`, a pixel and its place on the screen. */
const file = JSON.parse(readFileSync(new URL('./fixtures/scene-pixels.json', import.meta.url), 'utf8'));
const PICTURES = file.scenes.map(({
  name, a, b, rgb,
}) => {
  const bytes = Buffer.from(rgb, 'base64');
  const px = Array.from({ length: file.w * file.h }, (_, i) => ({
    c: [0, 1, 2].map((k) => bytes[i * 3 + k] / 255), x: ((i % file.w) + 0.5) / file.w, y: (Math.floor(i / file.w) + 0.5) / file.h,
  }));
  return {
    name, a, b, px,
  };
});
/** The same with every fourth pixel, for what is worked out at sixty moments a second. */
const FEW = PICTURES.map((scene) => ({ ...scene, px: scene.px.filter((_, i) => i % 4 === Math.floor(i / file.w) % 4) }));

const clamp = (v) => Math.min(1, Math.max(0, v));
const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const chroma = (c) => Math.max(...c) - Math.min(...c);
const white = (colours) => mean(colours.map((c) => +(Math.min(...c) >= NEAR_WHITE)));
const spread = (colours) => {
  const l = colours.map(luma).sort((x, y) => x - y);
  return l[Math.floor(l.length * 0.9)] - l[Math.floor(l.length * 0.1)];
};
const own = (scene) => scene.px.map(({ c }) => c);

/** The shader's words; `screenUV` is the place `at`, moved from pixel to pixel by `drawn`. */
const at = words.vec2(0.5, 0.5);
const S = Object.freeze({
  ...words,
  screenUV: at,
  dFdx: () => words.float(0),
  atan: (y, x) => words.float(Math.atan2(read(y)[0], read(x)[0])),
  smoothstep: (p, q, v) => {
    const [x, y] = [read(p)[0], read(q)[0]];
    const t = clamp((read(v)[0] - x) / (y - x));
    return words.float(t * t * (3 - 2 * t));
  },
  clamp: (v, p, q) => words.max(words.min(v, q), p),
});
/** The sheet of cloud, read as the graphics card reads it. */
const cloud = bakeSheet();
const sheet = (place) => words.vec4(...sheetAt(cloud, ...read(place), [0, 0, 0, 0]));
/** The colours of `scene` through `pixel(c)`. */
const drawn = (scene, pixel) => scene.px.map(({ c, x, y }) => {
  at.v = [x, y];
  return pixel(c).map(clamp);
});
/** The scene's colours as the shaders have them: linear. */
const coloursOf = ({ a, b }) => {
  const linear = (c) => words.vec3(...c.map((v) => v ** 2.2));
  return { colA: linear(a), colB: linear(b), colAccent: linear(b), time: words.float(2) };
};

/** `scene` through the hit stage: `(slots) => its colours`, with those slots of the VJ's state running (`{ hit: { kind, age, dur } }`). */
function staged(scene) {
  const stage = createHitStage({ S, u: coloursOf(scene), lib: { h13: () => words.float(0.3) } });
  const V = createV();
  return (slots) => {
    for (const name of ['hit', 'moment', 'warp']) Object.assign(V[name], { kind: null, k: 1, seed: 3 }, slots[name]);
    stage.update(V, null);
    return drawn(scene, (c) => read(stage.color(words.vec3(...c))));
  };
}
const slotOf = (kind) => (['inverse', 'blackout'].includes(kind) ? 'moment' : 'hit');

/** The scene that `make(scene)`, its colours at a time, keeps near white the longest over `dur` seconds: over a third more of it than is so by itself. */
function longest(dur, make) {
  const most = { s: 0, name: '-' };
  for (const scene of FEW) {
    const show = make(scene);
    const from = white(own(scene)) + 0.33;
    let run = 0;
    for (let t = STEP / 2; t < dur; t += STEP) {
      run = white(show(t)) > from ? run + STEP : 0;
      if (run > most.s) Object.assign(most, { s: run, name: scene.name });
    }
  }
  return most;
}
/** Whether each of `kinds` is short enough: `run(kind)` is what `longest` gave for it. */
function allShort(kinds, run) {
  const late = [];
  for (const kind of kinds) {
    const { s, name } = run(kind);
    say(kind.padEnd(14), `${s.toFixed(2)} s (${name})`);
    if (s > MOST) late.push(`${kind}: ${name} is near white for ${s.toFixed(2)} s`);
  }
  assert.deepEqual(late, []);
}

for (const kind of ['negative', 'inverse']) {
  const held = (scene, p) => staged(scene)({ [slotOf(kind)]: { kind, age: p * 2, dur: 2 } });

  await ok(`${kind}_never_turns_a_scene_white`, async () => {
    for (const scene of PICTURES) {
      const was = mean(own(scene).map(luma));
      const got = held(scene, 0.5);
      const light = mean(got.map(luma));
      say(scene.name.padEnd(22), `near white ${(white(own(scene)) * 100).toFixed(0)} -> ${(white(got) * 100).toFixed(0)} %, mean ${was.toFixed(2)} -> ${light.toFixed(2)}`);
      assert.ok(white(got) <= 0.02, `${scene.name}: ${(white(got) * 100).toFixed(0)} % of it is near white`);
      assert.ok(light < 0.6 && light < Math.max(0.42, was + 0.2), `${scene.name}: as light as ${light.toFixed(2)} (it was ${was.toFixed(2)})`);
      assert.ok(white(held(scene, 0.06)) <= 0.05, `${scene.name}: white on its way in`);
    }
  });

  await ok(`${kind}_is_a_strong_change_with_colours_and_depth`, async () => {
    for (const scene of PICTURES) {
      const [was, got] = [own(scene), held(scene, 0.5)];
      const change = mean(got.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - was[i][k])))));
      const [colour, wasColour] = [mean(got.map(chroma)), mean(was.map(chroma))];
      say(scene.name.padEnd(22), `change ${change.toFixed(2)}, colour ${wasColour.toFixed(2)} -> ${colour.toFixed(2)}, depth ${spread(was).toFixed(2)} -> ${spread(got).toFixed(2)}`);
      assert.ok(change > 0.14, `${scene.name}: only ${change.toFixed(2)} from the picture`);
      assert.ok(colour > wasColour * 0.9, `${scene.name}: its colours fade (${wasColour.toFixed(2)} -> ${colour.toFixed(2)})`);
      assert.ok(spread(got) > Math.min(0.2, spread(was) * 0.6), `${scene.name}: it goes flat (${spread(was).toFixed(2)} -> ${spread(got).toFixed(2)})`);
    }
  });
}

// Black and white is drawn over the finished picture (tsl/atmosphere.js `noirHook`): it takes the colours out, and where a thing keeps its own it lifts
// their light. The negative is the last word there: it stands in its own colours however far the grey has come, and goes back into it on its last beat.
await ok('the_negative_of_a_black_and_white_scene_is_its_own_picture_and_no_white_one', async () => {
  const BW = { ...S, screenUV: at, screenCoordinate: words.vec2(40, 60), length: words.length ?? ((v) => words.sqrt(words.dot(v, v))) };
  const rest = {};
  const bad = [];
  for (const [says, keeps] of [['all of it grey', 0], ['half of its colours out', 0.5], ['every colour out', 1]]) {
    for (const grey of [0.25, 0.5, 1]) {
      for (const scene of PICTURES) {
        const u = coloursOf(scene);
        const stage = createHitStage({ S, u, lib: { h13: () => words.float(0.3) } });
        const parts = { amount: words.float(grey), grain: words.float(1), kept: u.colA, hue: 0.25 };
        const hook = composeHook(BW, rest, noirHook({ S: BW, u }, { ...parts, keep: () => words.vec4(...read(u.colA), keeps) }), rest);
        const V = createV();
        const shown = (kind) => {
          Object.assign(V.moment, { kind, k: 1, seed: 3, age: 1, dur: 2 });
          stage.update(V, null);
          return drawn(scene, (c) => {
            const tex = { sample: () => ({ level: () => ({ rgb: stage.color(words.vec3(...c)) }) }) };
            return read(worldOutput(BW, hook, tex, stage.uniforms.full, stage.uniforms.turned)).slice(0, 3);
          });
        };
        const [plain, got, bare] = [shown(null), shown('inverse'), staged(scene)({ moment: { kind: 'inverse', age: 1, dur: 2 } })];
        const change = mean(got.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - plain[i][k])))));
        if (grey === 1) say(scene.name.padEnd(22), `${says}: near white ${(white(plain) * 100).toFixed(0)} -> ${(white(got) * 100).toFixed(0)} %, change ${change.toFixed(2)}`);
        const where = `${scene.name}, ${says}, the grey ${grey} of the way`;
        if (white(got) > 0.02) bad.push(`${where}: ${(white(got) * 100).toFixed(0)} % of the negative is near white`);
        if (got.some((c, i) => c.some((v, k) => Math.abs(v - bare[i][k]) > 0.01))) bad.push(`${where}: the grey is drawn over the negative`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

await ok('the_negative_is_whole_on_its_beat_and_gone_on_the_beat_it_ends_on', async () => {
  for (const [kind, beats] of [['negative', 1], ['inverse', 4], ['inverse', 8]]) {
    for (const bpm of [90, 128, 174]) {
      const beat = 60 / bpm;
      const dur = beats * beat;
      assert.ok(hitEnvelope(kind, beat / 8, dur, 1) > 0.95, `${kind} of ${beats} beats at ${bpm}: ${hitEnvelope(kind, beat / 8, dur, 1).toFixed(2)} a 32nd note after its beat`);
      assert.ok(hitEnvelope(kind, dur - beat / 2, dur, 1) > 0.95, `${kind} of ${beats} beats at ${bpm} goes before its last half beat`);
    }
  }
});

await ok('no_hit_keeps_a_picture_white_for_over_a_quarter_of_a_second', async () => {
  allShort(['white', 'plug', 'negative', 'strobe', 'inverse'], (kind) => {
    const dur = slow(HIT_SPEC[kind].beats);
    return longest(dur, (scene) => { const show = staged(scene); return (age) => show({ [slotOf(kind)]: { kind, age, dur } }); });
  });
});

// The pulled plug draws the picture in and leaves room round it: at every moment of it the picture is there to be read, and what is round it is the scene too.
await ok('a_pulled_plug_leaves_a_picture_and_no_black_screen', async () => {
  const dur = 0.5;
  const V = createV();
  const bad = [];
  const dark = (colours) => mean(colours.map((c) => +(luma(c) < 8 / 255)));
  for (const scene of PICTURES) {
    const u = coloursOf(scene);
    const stage = createHitStage({ S, u, lib: { h13: () => words.float(0.3) } });
    const show = (age) => {
      Object.assign(V.hit, { kind: 'plug', k: 1, seed: 3, age, dur });
      stage.update(V, null);
      return scene.px.map(({ x, y }) => {
        at.v = [x, y];
        const place = read(stage.uv(words.vec2(x, y)));
        const [i, j] = [place[0] * file.w, place[1] * file.h].map((v, k) => Math.min([file.w, file.h][k] - 1, Math.max(0, Math.floor(v))));
        return { x, y, c: read(stage.color(words.vec3(...scene.px[j * file.w + i].c))).map(clamp) };
      });
    };
    const was = own(scene);
    let [least, most, light] = [1, 0, 1];
    for (let t = STEP / 2; t < dur; t += STEP) {
      const got = show(t);
      const { plugW, plugH } = stage.uniforms;
      const outside = got.filter(({ x, y }) => Math.abs(x - 0.5) > plugW.value + 0.02 || Math.abs(y - 0.5) > plugH.value + 0.02).map(({ c }) => c);
      least = Math.min(least, 4 * plugW.value * plugH.value);
      most = Math.max(most, dark(got.map(({ c }) => c)) - dark(was));
      if (outside.length > 20) {
        light = Math.min(light, mean(outside.map(luma)));
        const own0 = mean(was.map(luma));
        if (mean(outside.map(luma)) > Math.max(0.3, own0 * 0.85)) bad.push(`${scene.name}: as light round the picture as in it at ${t.toFixed(2)} s`);
        if (mean(outside.map(chroma)) < Math.min(0.03, 0.4 * mean(was.map(chroma)))) bad.push(`${scene.name}: no colour round the picture at ${t.toFixed(2)} s`);
      }
    }
    say(scene.name.padEnd(22), `the picture has ${(least * 100).toFixed(0)} % of the screen at the least, ${(most * 100).toFixed(0)} % more of it is black, round it a light of ${light.toFixed(3)}`);
    if (least < 0.3) bad.push(`${scene.name}: the picture is ${(least * 100).toFixed(0)} % of the screen`);
    if (most > 0.05) bad.push(`${scene.name}: ${(most * 100).toFixed(0)} % of the screen turns black`);
    if (light < 0.03) bad.push(`${scene.name}: a light of ${light.toFixed(3)} round the picture`);
  }
  assert.deepEqual(bad, []);
});

await ok('the_flash_between_two_scenes_hides_the_change_and_is_no_white_screen', async () => {
  const switchAt = FLASH.inS[1];
  const dur = flashLength(switchAt);
  const make = (scene) => {
    const show = staged(scene);
    return (age) => show({ hit: { kind: 'white', age, dur }, warp: { kind: 'flash', age, dur, switchAt } });
  };
  // nothing of the scene shows through at the change
  const [dark, bright] = [PICTURES[0], { ...PICTURES[6], a: PICTURES[0].a, b: PICTURES[0].b }].map((scene) => make(scene)(switchAt));
  dark.forEach((c, i) => c.forEach((v, k) => assert.ok(Math.abs(v - bright[i][k]) < 0.01, 'the change shows')));
  assert.ok(mean(dark.map(luma)) > 0.3, 'it is a flash of light');
  allShort(['flash'], () => longest(dur, make));
  // two opposite colours meet with no dark ring between them, and in beams, not in circles
  const opposite = { ...PICTURES[0], a: [1, 0.4, 0.05], b: [0.05, 0.75, 0.95] };
  const lit = make(opposite)(switchAt).map((c, i) => {
    const { x, y } = PICTURES[0].px[i];
    return { d: Math.hypot((x - 0.5) * (16 / 9), y - 0.5), light: Math.max(...c), l: luma(c) };
  });
  const least = (from, to) => Math.min(...lit.filter(({ d }) => d >= from && d < to).map(({ light }) => light));
  assert.ok(least(0.2, 0.8) >= least(0.8, 2) - 0.02, `between the two the light falls to ${least(0.2, 0.8).toFixed(2)}, at the corners it is ${least(0.8, 2).toFixed(2)}`);
  const ring = lit.filter(({ d }) => Math.abs(d - 0.6) < 0.06).map(({ l }) => l);
  assert.ok(Math.max(...ring) - Math.min(...ring) > 0.1, `at one distance from its middle it is ${Math.min(...ring).toFixed(2)} to ${Math.max(...ring).toFixed(2)}`);
});

await ok('no_flash_pattern_keeps_a_picture_white_for_over_a_quarter_of_a_second', async () => {
  const place = { seed: words.float(0.3), res: words.vec2(16 / 9, 1), centre: words.vec2(0.5, 0.5) };
  allShort(Object.keys(BODIES), (kind) => {
    const dur = slow(HIT_SPEC[kind].beats);
    return longest(dur, (scene) => {
      const u = coloursOf(scene);
      return (t) => {
        const p = t / dur;
        const [level, dark] = [levelOf(kind, p, 0.3), darkOf(kind, p, 0.3)];
        return drawn(scene, (c) => {
          const { rgb, alpha, hides } = BODIES[kind]({ S, u, uniforms: { ...place, phase: words.float(p) } });
          const cover = clamp(read(alpha)[0] * level);
          const back = Math.max(dark, cover * (hides ? read(hides)[0] : 0));
          return read(rgb).map((v, k) => v * cover + c[k] * (1 - back));
        });
      };
    });
  });
});

await ok('no_journey_between_two_worlds_keeps_a_picture_white_for_over_a_quarter_of_a_second', async () => {
  allShort(Object.keys(COVERS).filter((kind) => !COVERS[kind].own), (kind) => {
    const { dur } = JOURNEYS[kind];
    const now = {};
    return longest(dur, (scene) => {
      const u = coloursOf(scene);
      return (t) => {
        coverOf({ kind, k: t / dur }, now, 'post');
        if (now.strength === 0) return own(scene);
        const cover = {
          strength: words.float(now.strength), colour: words.vec3(now.r, now.g, now.b), lit: words.float(now.lit), q: at, time: words.float(t),
        };
        return drawn(scene, (c) => read(journeyCover({ S, u, sheet }, words.vec3(...c), cover)));
      };
    });
  });
});

await ok('a_flight_goes_through_cloud_with_detail_and_another_one_each_time', async () => {
  const u = coloursOf(FEW[0]);
  const flight = (kind, heard) => { const play = coverPlay(); play.step(true, Object.keys(COVERS).indexOf(kind), STEP, heard); return play; };
  const under = (play, { lit, strength = 1, c = [0, 0, 0] }) => (x, y) => {
    at.v = [x, y];
    return read(journeyCover({ S, u, sheet }, words.vec3(...c), {
      strength: words.float(strength), colour: words.vec3(0, 0, 0), lit: words.float(lit), q: at, time: words.float(2), play: { clock: words.float(play.clock), beat: words.float(play.beat), shape: words.vec4(...play.shape) },
    })).map(clamp);
  };
  const places = Array.from({ length: 24 * 14 }, (_, i) => [((i % 24) + 0.5) / 24, (Math.floor(i / 24) + 0.5) / 14]);
  const alike = (one, two) => {
    const [a, b] = [one, two].map((l) => { const m = mean(l); return l.map((v) => v - m); });
    const by = (p, q) => p.reduce((s2, v, i) => s2 + v * q[i], 0);
    return by(a, b) / Math.sqrt(by(a, a) * by(b, b));
  };
  const loud = { loud: 0.7, bass: 0.7, high: 0.2 };
  const pictures = [];
  for (const kind of Object.keys(COVERS).filter((name) => COVERS[name].lit % 2 === 1)) {
    const { lit } = COVERS[kind];
    const play = flight(kind, loud);
    const seen = under(play, { lit });
    // under the whole cover nothing of the scene is left, at none of it all of it is
    const [dark, bright] = [[0, 0, 0], [1, 1, 1]].map((c) => places.map(([x, y]) => under(play, { lit, c })(x, y)));
    assert.ok(dark.every((c, i) => c.every((v, k) => Math.abs(v - bright[i][k]) < 1e-6)), `${kind}: the change shows through the cloud`);
    assert.ok(places.every(([x, y]) => under(play, { lit, strength: 0, c: [0.2, 0.4, 0.6] })(x, y).every((v, k) => Math.abs(v - [0.2, 0.4, 0.6][k]) < 1e-6)));
    // half way it is torn: open in places, whole in others
    const open = places.map(([x, y]) => { const [a, b] = [[0, 0, 0], [1, 1, 1]].map((c) => under(play, { lit, strength: 0.4, c })(x, y)); return b[0] - a[0]; });
    assert.ok(open.some((v) => v > 0.9) && open.some((v) => v < 0.1), `${kind}: it comes as a veil over the whole picture`);
    // the light goes up and down from one few pixels to the next
    let rough = 0;
    for (let y = 0.1; y < 1; y += 0.1) for (let x = 0; x < 200; x++) { const [p, q, r] = [0, 4, 8].map((d) => luma(seen((400 + x * 2 + d) / 1280, y))); rough += Math.abs(p - 2 * q + r); }
    rough /= 9 * 200;
    say(kind.padEnd(14), `from four pixels to the next four the light bends by ${rough.toFixed(4)}`);
    assert.ok(rough > 0.003, `${kind}: a blur (${rough.toFixed(4)})`);
    pictures.push([kind, places.map(([x, y]) => luma(seen(x, y)))]);
    pictures.push([`${kind}, quiet`, places.map(([x, y]) => luma(under(flight(kind, { loud: 0.2, bass: 0.15, high: 0.4 }), { lit })(x, y)))]);
  }
  for (const [i, [one, a]] of pictures.entries()) for (const [two, b] of pictures.slice(i + 1)) assert.ok(Math.abs(alike(a, b)) < 0.6, `${one} and ${two} are one cloud (${alike(a, b).toFixed(2)})`);
  // a kick drives it on, and what is heard twice looks the same twice
  const [calm, kicked] = [0, 1].map((kick) => { const play = flight('climb', loud); const from = play.clock; play.step(true, 0, 0.1, { ...loud, kick }); return play.clock - from; });
  assert.ok(kicked > 1.8 * calm && calm > 0);
  const lies = () => { const play = flight('dive', loud); return [play.clock, ...play.shape]; };
  assert.deepEqual(lies(), lies());
});

await ok('the_cloud_is_worked_out_a_step_a_frame_and_a_flight_that_comes_sooner_finds_it_whole', async () => {
  class DataTexture { constructor(data) { this.data = data; this.sent = 0; } set needsUpdate(on) { this.sent += on ? 1 : 0; } }
  const slow = sheetOf({ DataTexture });
  let frames = 1;
  while (!slow.grow()) frames += 1;
  assert.ok(frames > 40 && frames < 180, `${frames} frames: a second or two, none of them long`);
  assert.deepEqual(slow.texture.data, cloud, 'the same cloud as at once');
  const sent = slow.texture.sent;
  assert.ok(slow.grow() && slow.texture.sent === sent, 'it is sent once');
  const soon = sheetOf({ DataTexture });
  for (let i = 0; i < 7; i++) soon.grow();
  soon.whole();
  assert.deepEqual(soon.texture.data, cloud, 'finished by the flight');
});

await ok('the_colours_of_a_cover_glide_from_the_scene_it_hides_to_the_next_one', async () => {
  const tone = (...c) => ({ c, lerp(to, k) { this.c = this.c.map((v, i) => v + (to.c[i] - v) * k); return this; } });
  const [red, teal, green, pink] = [tone(1, 0.1, 0.1), tone(0, 0.8, 0.9), tone(0, 0.7, 0.2), tone(0.9, 0.1, 0.8)];
  const far = (one, two) => Math.max(...one.c.map((v, i) => Math.abs(v - two.c[i])));
  const tones = [tone(0, 0, 0), tone(0, 0, 0)];
  // no cover: they are the scene's own at once, also when a picture stands alone
  coverTones(tones, [red, teal], false, STEP);
  assert.ok(far(tones[0], red) < 1e-9 && far(tones[1], teal) < 1e-9);
  // the scene changes under the cover: no frame takes over an eighth of the way, and after a second they are there
  let most = 0;
  for (let t = 0; t < 1; t += STEP) {
    const before = tones[0].c.slice();
    coverTones(tones, [green, pink], true, STEP);
    most = Math.max(most, far(tones[0], { c: before }));
  }
  assert.ok(most > 0 && most < 0.125, `the largest step is ${most.toFixed(3)}`);
  assert.ok(far(tones[0], green) < 0.05 && far(tones[1], pink) < 0.05);
  coverTones(tones, [red, teal], true, 0);
  assert.ok(far(tones[0], red) < 1e-9, 'a still has no time to glide in');
  // and the clouds and the lamps are drawn in them, not in the colours of the scene that is there already
  const u = { ...coloursOf(FEW[0]), colA: words.vec3(0, 0, 1), colB: words.vec3(0, 0, 1) };
  for (const lit of [1, 2, 3]) {
    const px = drawn(FEW[0], (c) => read(journeyCover({ S, u, sheet }, words.vec3(...c), {
      strength: words.float(1), colour: words.vec3(0, 0, 0), lit: words.float(lit), q: at, time: words.float(2), tones: [words.vec3(1, 0, 0), words.vec3(1, 0, 0)],
    })));
    assert.ok(mean(px.map((c) => c[0])) > 2 * mean(px.map((c) => c[2])), `cover ${lit}`);
  }
});

await ok('the_way_into_the_tunnel_is_lit_and_never_black_for_over_half_a_second', async () => {
  const middle = { x: 0.5, y: 0.5 };
  const reach = reachOf(middle, 16 / 9);
  for (const [bpm, wait] of [[90, 0], [124, 0], [170, 0], [124, 2]]) { // (`wait`: seconds the tunnel is still compiled for at the change)
    for (const scene of FEW.slice(0, 8)) {
      const u = coloursOf(scene);
      const dur = lengthOf(bpm, 1, OUT.least);
      const J = {
        kind: 'approach', reverse: false, clear: true, open: false, k: 0, out: -1,
      };
      const now = {};
      const under = (t) => {
        const cover = {
          strength: words.float(now.strength), colour: words.vec3(now.r, now.g, now.b), lit: words.float(now.lit), q: at, time: words.float(t),
        };
        return drawn(scene, (c) => (now.strength > 0 ? read(journeyCover({ S, u, sheet }, words.vec3(...c), cover)) : c));
      };
      let waited = 0;
      let held = null;
      let [run, most] = [0, 0];
      const own0 = mean(own(scene).map((c) => +(luma(c) < 8 / 255)));
      for (let t = 0; t < dur + wait; t += STEP) {
        if (J.k >= 0.5 && J.out < 0) startOut(J);
        if (J.out >= 0 && waited < wait) waited += STEP;
        else {
          J.k = Math.min(1, J.k + STEP / dur);
          if (J.out >= 0) { J.open = true; stepOut(J, STEP, { bpm }); }
        }
        coverOf(J, now, 'post');
        // from the change on what was seen last is held round the opening
        if (!J.open) held = under(t);
        const r = J.open ? radiusOf(J.out, 0.14, reach) : 0;
        const black = mean(scene.px.map(({ x, y }, i) => +(Math.hypot(((x - 0.5) * (16 / 9)) / (34 / 22), y - 0.5) > r && luma(held[i]) < 8 / 255)));
        run = black > Math.max(0.6, own0 + 0.2) ? run + STEP : 0;
        most = Math.max(most, run);
      }
      if (scene === FEW[0]) say(`${bpm} bpm, the tunnel ${wait} s late:`, `black for ${most.toFixed(2)} s`);
      assert.ok(most <= 0.5, `${scene.name} at ${bpm}, the tunnel ${wait} s late: black for ${most.toFixed(2)} s`);
    }
  }
});

console.log(`voidgarden-glare: ${n} cases ok`);
