// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

import {equal, fixture, ok, patched, run, test} from './harness.js';
import {
    ageText, B17_LEGEND, barView, COLORS, dbFromFraction, dbText, ECHO_MS, holdSeen, lineCandidates, nobreak, offMarkup, parseLine,
    popupView, sliderFraction, sliderHold, sliderWrite, stripLine, tintFor,
} from '../svolder-indicator@rralex.github.io/model.js';

const [untouched] = fixture('untouched');
const [dacChanged] = fixture('dac_changed');
const [away, awayBack] = fixture('away');
const [oldSignal] = fixture('old_signal');
// Three minutes after the old reading was heard.
const NOW = oldSignal.device.signal.heard_at_ms + 180000;

// The invisible mark of the dB unit's size that ends every strip line, so all lines share a height.
const MARK = '<span size="70%" rise="-2028" alpha="90%">\u200b</span>';
// A strip line without that mark, for the tests about its words.
const plainLine = (path, hovered = null) => {
    const line = stripLine(path, hovered);
    equal(line.markup.startsWith(MARK), true, 'every line starts with the height mark');
    return {...line, markup: line.markup.slice(MARK.length)};
};

const UNIT_12 = '<span size="72%" rise="-2028" alpha="90%">dB</span>';
const gapped = (digits, last) => `${digits}<span letter_spacing="768">${last}</span>`;

test('untouched end to end: green LED, 44.1 tint, three bars, 0 dB', () => {
    const bar = barView(untouched);
    equal(bar.away, false);
    equal(bar.box, {outline: '#cfcfcf', led: 'dot', ledColor: '#8ff0a4'});
    equal(bar.signal, {filled: 3, color: '#ffffff', filledOpacity: 1, emptyOpacity: 0.3});
    equal(bar.figure, {kind: 'text', markup: `${gapped('', '0')}${UNIT_12}`});
});

test('a changed path (dac_changed): yellow LED, minus sign figure with the lowered unit', () => {
    const bar = barView(dacChanged);
    equal(bar.box, {outline: '#cfcfcf', led: 'dot', ledColor: '#f8e45c'});
    equal(bar.figure.markup, `${gapped('\u22122', '4')}${UNIT_12}`);
    ok(bar.accessibleName.includes('Bifrost 3'), 'the name carries the device');
});

test('resampled: 48 kHz is white, the computer segment is yellow', () => {
    const [resampled] = fixture('resampled');
    equal(barView(resampled).box, {outline: '#ffffff', led: 'dot', ledColor: '#f8e45c'});
    const path = popupView(resampled, NOW).path;
    equal(path.segments.map(s => s.color), ['#8ff0a4', '#f8e45c', '#8ff0a4']);
    equal(path.off, 'Computer: resampled');
});

test('the B17 table, rate by rate, and plain for any other rate', () => {
    const want = ['#cfcfcf', '#ffffff', '#b8d8ff', '#86b4ff', '#a58aff', '#d476f0', '#f27aa8', '#ff8c72'];
    equal([44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000].map(tintFor), want);
    equal(tintFor(32000), null);
    equal(tintFor(22050), null);
    equal(tintFor(null), null);
    equal(B17_LEGEND.map(l => l.rate_text), ['44.1', '48', '88.2', '96', '176.4', '192', '352.8', '384']);
    const other = patched(untouched, {device: {rate_hz: 32000}});
    equal(barView(other).box.outline, null);
});

test('muted: the muted glyph replaces the figure; the Path says what is off', () => {
    const [muted] = fixture('muted');
    equal(barView(muted).figure, {kind: 'muted', markup: ''});
    equal(popupView(muted, NOW).volume.muted, true);
    equal(popupView(muted, NOW).path.off, 'DAC: muted');
});

test('away: no figure, no filled bar, grey, hollow ring, plain outline; then back', () => {
    const bar = barView(away);
    equal(bar.away, true);
    equal(bar.box, {outline: null, led: 'ring', ledColor: '#8a8a8a'});
    equal(bar.signal.filled, 0);
    equal(bar.signal.color, '#8a8a8a');
    equal(bar.figure.kind, 'none');
    equal(barView(awayBack).away, false);
    equal(barView(awayBack).figure.kind, 'text');
});

test('no view at all (failure) draws the away state', () => {
    const bar = barView(null);
    equal(bar.away, true);
    equal(bar.figure.kind, 'none');
    equal(barView({...untouched, device: null}).away, true);
});

test('weak signal: one bar in yellow', () => {
    const [weak] = fixture('weak_signal');
    equal(barView(weak).signal, {filled: 1, color: '#f8e45c', filledOpacity: 1, emptyOpacity: 0.3});
    equal(popupView(weak, NOW).header.signal.glyph.color, '#f8e45c');
});

test('old signal: the bars are dim and the popup says how long ago', () => {
    equal(barView(oldSignal).signal, {filled: 3, color: '#ffffff', filledOpacity: 0.5, emptyOpacity: 0.15});
    ok(popupView(oldSignal, NOW).header.signal.markup.endsWith(' \u00b7 3 min ago'), 'the age follows');
});

test('config_fail: the Path row is warn, so the LED is yellow though the sound is untouched', () => {
    const [bad] = fixture('config_fail');
    equal(barView(bad).box.ledColor, '#f8e45c');
    equal(popupView(bad, NOW).path.off, 'config 1');
});

test('config_io: the DAC segment words end with what the card is open at, the rest line is unchanged', () => {
    const [open] = fixture('config_io');
    const path = popupView(open, NOW).path;
    equal(path.segments.map(s => s.words), [
        'Player: untouched', 'Computer: untouched', 'DAC: untouched \u00b7 44.1 kHz \u00b7 32-bit \u00b7 stereo']);
    equal(plainLine(path, 2).markup.includes('44.1 kHz \u00b7 32-bit \u00b7 stereo'), true, 'hovering the DAC shows it');
    equal(plainLine(path).markup.includes('32-bit'), false, 'the line at rest does not');
});

test('the line candidates are the rest line and every segments words, the visible ones', () => {
    const [open] = fixture('config_io');
    const path = popupView(open, NOW).path;
    const all = lineCandidates(path);
    equal(all.length, 4, 'the rest line and three segments');
    equal(all.some(m => m.includes('44.1 kHz \u00b7 32-bit \u00b7 stereo')), true, 'the DAC segment is one');
    const [changed] = fixture('dac_io_changed');
    const wide = lineCandidates(popupView(changed, NOW).path);
    equal(wide.some(m => m.includes('tone control') && m.includes('32-bit')), true);
    const [unknown] = fixture('player_unknown');
    equal(lineCandidates(popupView(unknown, NOW).path).length, 3, 'no rest line to say: its segments only');
    equal(lineCandidates(null), []);
    // The words the line is already sized for stay a candidate (once), so an open menu never shrinks.
    const old = 'DAC: volume \u22129.1 dB \u00b7 old words';
    equal(lineCandidates(path, old), [...all, old]);
    equal(lineCandidates(path, all[1]), all, 'a candidate that is already there is not added twice');
    equal(lineCandidates(path, null), all);
    equal(lineCandidates({segments: [], rest: {text: '', tone: 'plain'}}), []);
});

test('nobreak: a part never splits, a line breaks only after a dot, tags stay as they are', () => {
    equal(nobreak('DAC: volume 3 dB \u00b7 tone control'), 'DAC:\u00a0volume\u00a03\u00a0dB\u00a0\u00b7 tone\u00a0control');
    equal(nobreak('<span size="70%">a b</span> \u00b7 c d'), '<span size="70%">a\u00a0b</span>\u00a0\u00b7 c\u00a0d');
    equal(nobreak('untouched end to end'), 'untouched\u00a0end\u00a0to\u00a0end');
    equal(nobreak('44.1 kHz \u00b7 32-bit'), '44.1\u00a0kHz\u00a0\u00b7 32-\u2060bit');
    equal(nobreak(''), '');
});

test('no verdict (not_this_dac, other_input, player_unknown): a ring, the tint stays, the words show', () => {
    const words = {not_this_dac: '\u2192 Monitor HDMI', other_input: 'the DAC listens to Optical', player_unknown: ''};
    for (const [name, off] of Object.entries(words)) {
        const [view] = fixture(name);
        equal(barView(view).box, {outline: '#cfcfcf', led: 'ring', ledColor: '#8a8a8a'}, name);
        const path = popupView(view, NOW).path;
        equal(path.off, off, name);
        equal(path.offMarkup, off, name);
    }
    const [unknown] = fixture('player_unknown');
    equal(popupView(unknown, NOW).path.segments.map(s => s.color), ['#666666', '#8ff0a4', '#8ff0a4']);
});

test('no verdict: a ring in grey, the tint stays', () => {
    const none = patched(untouched, {path: {tone: 'plain'}});
    equal(barView(none).box, {outline: '#cfcfcf', led: 'ring', ledColor: '#8a8a8a'});
    equal(barView({...untouched, path: null}).box.led, 'ring');
});

test('another rate that has no tint is drawn plain', () => {
    equal(barView(patched(untouched, {device: {rate_hz: 32000}})).box.outline, null);
});

test('the popup header: name, rate, grey signal bars and dBm', () => {
    const header = popupView(untouched, NOW).header;
    equal(header.name, 'Bifrost 3');
    equal(header.rate.markup, `${gapped('44.', '1')}<span size="70%" rise="-2196" alpha="90%">kHz</span>`);
    equal(header.signal.markup, `${gapped('\u22125', '8')}<span size="70%" rise="-2196" alpha="90%">dBm</span>`);
    equal(header.signal.glyph.color, '#9a9a9a');
});

test('the popup volume row: slider position and the figure with its unit', () => {
    const vol = popupView(dacChanged, NOW).volume;
    equal(vol.muted, false);
    equal(vol.textMarkup, `${gapped('\u221224.', '1')}<span size="70%" rise="-2365" alpha="90%">dB</span>`);
    ok(Math.abs(vol.fraction - (96.33 - 24.082) / 96.33) < 1e-9, 'the fraction');
    equal(dbText(-24.1), vol.textMarkup);
});

test('slider mapping: fraction to dB at one decimal, clamped, never -0', () => {
    const v = {db: -50, min_db: -99, max_db: 0};
    equal(sliderFraction(v), 49 / 99);
    equal(dbFromFraction(0, v), -99);
    equal(dbFromFraction(1, v), 0);
    equal(dbFromFraction(2, v), 0);
    equal(dbFromFraction(0.5, v), -49.5);
    equal(Object.is(dbFromFraction(0.9999999, v), -0), false);
    equal(sliderFraction({db: null, min_db: -99, max_db: 0}), null);
    equal(sliderFraction({db: -1, min_db: null, max_db: 0}), null);
});

const level = (db, device = {}) => patched(untouched, {device: {...device, volume: {db}}});

test('letting go of the slider: a lowering is written always, a raise only while the device is not quieter', () => {
    const hold = sliderHold(level(-40), null, 0);
    equal(sliderWrite(hold, level(-40), -30), -30, 'the device stayed');
    equal(sliderWrite(hold, level(-35), -30), -30, 'turned up meanwhile');
    equal(sliderWrite(hold, level(-50), -30), null, 'turned down meanwhile');
    equal(sliderWrite(hold, level(-50), -50), -50, 'at the present level');
    equal(sliderWrite(hold, level(-50), -70), -70, 'below it');
    equal(sliderWrite(hold, level(-40, {present: false}), -30), null, 'the link is lost');
    equal(sliderWrite(hold, level(-50, {present: false}), -70), -70);
    equal(sliderWrite(null, level(-40), -30), null, 'no level when the hand took it');
    equal(sliderWrite(null, level(-40), -50), -50);
});

test('letting go of the slider: nothing louder once the device was lost meanwhile', () => {
    const hold = sliderHold(level(-40), null, 0);
    for (const gone of [level(-40, {present: false}), null]) {
        const back = holdSeen(holdSeen(hold, gone), level(-40));
        equal(sliderWrite(back, level(-40), -30), null);
        equal(sliderWrite(back, level(-40), -50), -50);
    }
    equal(holdSeen(null, level(-40, {present: false})), null, 'nothing is held');
});

test('letting go of the slider: nothing for another device or without a level', () => {
    const hold = sliderHold(level(-40), null, 0);
    equal(sliderWrite(hold, level(-40, {name: 'Another DAC'}), -30), null);
    equal(sliderWrite(hold, level(-40, {name: 'Another DAC'}), -70), null);
    equal(sliderWrite(hold, level(null), -30), null);
    equal(sliderWrite(hold, null, -30), null);
    equal(sliderHold(level(-40, {present: false}), null, 0), null);
    equal(sliderHold(null, null, 0), null);
});

test('a line that shows the indicator\'s own write is not a change from elsewhere', () => {
    const name = untouched.device.name;
    const own = {name, db: -40, at: 1000};
    const hold = sliderHold(level(-20), own, 1200);
    // The second of two drags, upwards, before the first one shows.
    const after = holdSeen(hold, level(-40.1));
    equal(sliderWrite(after, level(-40.1), -30), -30);
    equal(sliderWrite(after, level(-50), -30), null, 'turned down after that');
    equal(sliderWrite(holdSeen(hold, level(-46)), level(-46), -30), null, 'another level is not the echo');
    equal(sliderWrite(holdSeen(hold, level(-40, {name: 'Another DAC'})), level(-40), -30), null);
    // A write that raises: from its echo on, the device stands there.
    const raised = holdSeen(sliderHold(level(-40), {name, db: -30, at: 0}, 0), level(-30));
    equal(sliderWrite(raised, level(-35), -20), null);
    // A write no line showed in time, or one to another device, changes nothing.
    equal(sliderHold(level(-20), own, 1000 + ECHO_MS).own, null);
    equal(sliderHold(level(-20), {...own, name: 'Another DAC'}, 1200).own, null);
});

test('rows: input, computer EQ and scenes as the fixtures give them', () => {
    const pop = popupView(untouched, NOW);
    equal(pop.input.value, untouched.device.input.on);
    equal(pop.input.choices.map(c => c.run), untouched.device.input.choices.map(c => c.run));
    equal(pop.input.choices.filter(c => c.on).length, 1);
    equal(pop.computerEq.on, false);
    equal(pop.computerEq.choices.map(c => c.run), untouched.computer_eq.choices.map(c => c.run));
    const [several] = fixture('several_scenes');
    const scenes = popupView(several, NOW).scenes;
    equal(scenes.on, 'Night');
    equal(scenes.choices.length, 3);
    equal(scenes.choices.filter(c => c.on).map(c => c.name), ['Night']);
});

test('the computer row: the switch and the level come from the line, an older line keeps the EQ', () => {
    const [playing] = fixture('computer_playing');
    const row = popupView(playing, NOW).computerEq;
    equal(row.on, true);
    equal(row.switchName, 'The computer changes the sound, on or off');
    equal(row.value, 'Late night \u00b7 plays \u22127.8 dB in all');
    const [bypass] = fixture('computer_bypass');
    const held = popupView(bypass, NOW).computerEq;
    // The bypass holds a set: the switch is off whatever the EQ says, and the total is the words.
    equal(held.on, false);
    equal(held.value, 'pass-through \u22127.6 dB until the music pauses');
    // An untouched pass-through says so in the daemon's words and the switch is off.
    const [clean] = fixture('passthrough_untouched');
    const quiet = popupView(clean, NOW).computerEq;
    equal(quiet.on, false);
    equal(quiet.value, 'pass-through, untouched');
    // An older svolder's line has neither: the switch is the EQ's own and the value the preset.
    const [old] = fixture('computer_old_daemon');
    const older = popupView(old, NOW).computerEq;
    equal(older.on, old.computer_eq.on);
    equal(older.switchName, 'Computer EQ on or off');
    equal(older.value, old.computer_eq.preset);
});

test('no computer EQ and no device', () => {
    const [noEq] = fixture('no_computer_eq');
    equal(popupView(noEq, NOW).computerEq, null);
    equal(popupView(noEq, NOW).path, null);
    const [none] = fixture('no_device');
    equal(barView(none).away, true);
    const pop = popupView(none, NOW);
    equal(pop.header.name, 'svolder');
    equal(pop.note, 'no device yet: svolder setup');
    equal(pop.scenes.choices, []);
});

test('the Path strip: tones to colours, the off-only words in markup, nothing when untouched', () => {
    const path = popupView(dacChanged, NOW).path;
    equal(path.segments.map(s => s.color), ['#8ff0a4', '#8ff0a4', '#f8e45c']);
    equal(path.offMarkup, 'DAC: volume \u221224.1<span size="70%" rise="-2028" alpha="90%">dB</span> \u00b7 tone control');
    const clean = popupView(untouched, NOW).path;
    equal(clean.off, '');
    equal(clean.offMarkup, '');
    equal(clean.segments.map(s => s.color), ['#8ff0a4', '#8ff0a4', '#8ff0a4']);
    const unknown = patched(untouched, {path: {segments: [
        {hop: 'player', tone: 'unknown'}, {hop: 'computer', tone: 'good'}, {hop: 'dac', tone: 'good'}]}});
    equal(popupView(unknown, NOW).path.segments[0].color, '#666666');
    equal(popupView({...untouched, path: null}, NOW).path, null);
});

test('the rest line beside the strip: untouched in green, what is off in yellow, nothing to say hides', () => {
    const clean = popupView(untouched, NOW).path;
    equal(plainLine(clean), {visible: true, tone: 'good', color: COLORS.green, markup: 'untouched end to end'});
    const changed = popupView(dacChanged, NOW).path;
    const line = plainLine(changed);
    equal([line.visible, line.tone], [true, 'warn']);
    equal(line.markup, changed.offMarkup);
    const [failing] = fixture('config_fail');
    equal(plainLine(popupView(failing, NOW).path), {visible: true, tone: 'warn', color: COLORS.yellow, markup: 'config 1'});
    const [unknown] = fixture('player_unknown');
    equal(plainLine(popupView(unknown, NOW).path).visible, false);
    equal(plainLine(null).visible, false);
});

test('hovering a segment shows its words, escaped, and leaving returns to the rest line', () => {
    const path = popupView(dacChanged, NOW).path;
    equal(path.segments.map(s => s.words), [
        'Player: untouched', 'Computer: untouched', 'DAC: volume \u221224.1 dB \u00b7 tone control']);
    equal(plainLine(path, 0), {visible: true, tone: 'good', color: COLORS.green, markup: 'Player: untouched'});
    equal(plainLine(path, 2), {visible: true, tone: 'warn', color: COLORS.yellow, markup: 'DAC: volume \u221224.1 dB \u00b7 tone control'});
    equal(plainLine(path, null), plainLine(path));
    const [unknown] = fixture('player_unknown');
    const grey = popupView(unknown, NOW).path;
    equal(plainLine(grey, 0), {visible: true, tone: 'plain', color: COLORS.dim, markup: 'Player: not read'});
    const evil = popupView(patched(dacChanged, {path: {segments: [
        {hop: 'player', tone: 'good', words: 'Player: <b>&'}, {hop: 'computer', tone: 'good', words: ''},
        {hop: 'dac', tone: 'warn', words: 'x'}]}}), NOW).path;
    equal(plainLine(evil, 0).markup, 'Player: &lt;b&gt;&amp;');
    equal(plainLine(evil, 1), plainLine(evil));
    const [other] = fixture('not_this_dac');
    const elsewhere = popupView(other, NOW).path;
    equal(plainLine(elsewhere, 1).markup, elsewhere.off);
});

test('a line from a 0.39.1 svolder (no rest, no words) draws without throwing', () => {
    const old = JSON.parse(JSON.stringify(dacChanged));
    delete old.path.rest;
    for (const s of old.path.segments)
        delete s.words;
    const path = popupView(old, NOW).path;
    // What the 0.39.1 extension drew: the off words in yellow.
    equal(path.rest, {text: path.off, tone: 'warn'});
    equal(path.segments.map(s => s.words), ['', '', '']);
    equal(plainLine(path).markup, popupView(dacChanged, NOW).path.offMarkup);
    equal(plainLine(path, 2), plainLine(path));
    equal(path.offMarkup, popupView(dacChanged, NOW).path.offMarkup);
    const [fine] = fixture('untouched');
    delete fine.path.rest;
    for (const s of fine.path.segments)
        delete s.words;
    const quiet = popupView(fine, NOW).path;
    equal(quiet.rest, {text: '', tone: 'plain'});
    equal(plainLine(quiet).visible, false);
});

test('the strip line carries its colour from the table', () => {
    const path = popupView(dacChanged, NOW).path;
    equal(plainLine(path).color, COLORS.yellow);
    equal(plainLine(path, 0).color, COLORS.green);
    equal(plainLine(popupView(untouched, NOW).path).color, COLORS.green);
    const [unknown] = fixture('player_unknown');
    equal(plainLine(popupView(unknown, NOW).path, 0).color, COLORS.dim);
});

test('away hides the DAC rows and keeps the computer EQ and the scenes', () => {
    const pop = popupView(away, NOW);
    equal([pop.volume, pop.input, pop.path], [null, null, null]);
    ok(pop.computerEq !== null && pop.scenes !== null, 'host rows stay');
    equal(pop.header.signal.markup, 'away');
});

test('names with markup characters are escaped, never drawn as markup', () => {
    const evil = patched(untouched, {
        device: {name: 'A<b>&"\'>'},
        scenes: {choices: [{name: '<i>x</i>', run: ['scene', 'load', '<i>x</i>']}]},
    });
    const pop = popupView(evil, NOW);
    equal(pop.header.nameMarkup, '<b>A&lt;b&gt;&amp;&quot;&apos;&gt;</b>');
    equal(offMarkup('DAC: <x> & y'), 'DAC: &lt;x&gt; &amp; y');
    equal(pop.scenes.choices[0].name, '<i>x</i>');
});

test('a failure shows only the failure', () => {
    const pop = popupView(null, NOW, {headline: 'the svolder daemon is not running', detail: 'x'});
    equal(pop.failure.headline, 'the svolder daemon is not running');
    equal([pop.header, pop.volume, pop.scenes], [null, null, null]);
});

test('age text: seconds, minutes, hours, days', () => {
    equal(ageText(1000, 1000), 'just now');
    equal(ageText(0, 30000), '30 s ago');
    equal(ageText(0, 180000), '3 min ago');
    equal(ageText(0, 7300000), '2 h ago');
    equal(ageText(0, 200000000), '2 d ago');
    equal(ageText(5000, 1000), 'just now');
});

test('parseLine: a line of the stream, garbage, another version', () => {
    const line = JSON.stringify(untouched);
    equal(parseLine(line).view.device.name, 'Bifrost 3');
    equal(parseLine('not json').view, null);
    equal(parseLine('7').view, null);
    const other = parseLine(JSON.stringify({...untouched, v: 2}));
    equal(other.view, null);
    ok(other.failure.headline.includes('panel version'), 'says why');
});

run('model');
