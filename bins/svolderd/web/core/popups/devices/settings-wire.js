/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The wire of the settings on a device's page of the Devices popup (settings.js draws them): the
// name, the profile, the passphrase, *Make default* and *Remove…*, each in a place of its own that
// is put alone when its state changes. Each is sent by its own control through `core.actions`
// (`renameDevice`, `setProfile`, `setPassphrase`, `makeDefault`, `removeDevice`, the last after a
// question), naming the page's device; the answer carries the devices and the profiles after the
// write, which the popup takes in place of a second read.

import { NOT_CHANGED } from '../../device-config-actions.js';
import { askQuestion, closeAsk } from '../../inline-ask.js';
import { closeList, closeOf, openList } from '../../list.js';
import {
  ASK_ID, PASSPHRASE_CHOICE_NAME, REMOVE_ASK_ID, SETTING_WORDS, SETTINGS, profileOptions,
  refusalWords, settingHtml, settingId,
} from './settings.js';

/** What a device's settings are kept by: its unit, which a rename does not change. */
export const keyOf = (device) => device.unit ?? device.url;

/**
 * The settings' part of the popup `frame` over `core`. The popup gives its devices (`devices()`), the
 * page's one (`pageDevice()`, and `mine()`, the same only while the popup stands and its viewer may
 * write), the profiles of the last answer (`profiles()`), `keepTyped(change)`, which keeps what is
 * typed through a put, and `signal()`, which ends what is open as the popup closes. `sitting()`
 * gives a call that says whether the popup still stands since. It takes an answer's devices with
 * `take(answer)` (whether the page moved to another address) and hears that the shown device at
 * `url` was renamed (`renamed(url, name)`) and that a device was removed (`removed(device, gone,
 * answer)`, `gone` its address now).
 */
export function createSettings({
  core, frame, devices, pageDevice, mine, profiles, keepTyped, signal, sitting, take, renamed,
  removed,
}) {
  const doc = frame.el.ownerDocument;
  /** The state of each device's settings by the device's key (`keyOf`): `{ name, profile,
   * passphrase, default, remove }`, each `{ status, words, ... }` as settings.js says. Nothing
   * typed is in it. */
  const settings = new Map();
  /** The profile list and the question that are open. */
  let pick = null;
  let asking = null;
  /** The id of the control that takes the focus when the next draw or put is done. */
  let wantFocus = null;
  const settingsOf = (device) => settings.get(keyOf(device)) ?? {};
  /** Give `setting` of `device` a new state. */
  function setState(device, setting, state) {
    settings.set(keyOf(device), { ...settingsOf(device), [setting]: state });
  }

  /** Give the focus to the control `id`, if it is there and takes it. */
  function focusOn(id) {
    const el = id ? doc.getElementById(id) : null;
    if (el && frame.el.contains(el) && !el.disabled) el.focus({ preventScroll: true });
  }
  /** The pending focus, once what it names is drawn. */
  function giveFocus() {
    if (wantFocus === null) return;
    focusOn(wantFocus);
    wantFocus = null;
  }

  /** Put the place of `setting` on `device`'s page (the profile's, not while its list is open:
   * it is put when the list closes). */
  function putSetting(device, setting) {
    if (setting === 'profile' && pick) return;
    keepTyped(() => frame.put(settingId(setting), settingHtml(
      setting, device, profiles(), settingsOf(device)[setting] ?? null,
    )));
  }

  /** What a refusal says at its control: the daemon's own words for a name it refused (`invalid`
   * or `taken`) when it gave some, else the draw's. */
  function wordsOf(setting, answer) {
    const own = setting === 'name' && ['invalid', 'taken'].includes(answer.reason)
      && answer.error && answer.error !== NOT_CHANGED;
    return own ? answer.error : refusalWords(setting, answer);
  }

  /** Save `setting` of the page's device `device` by `send()` (one of `core.actions`' writes,
   * which names the device): the place says it is saving, the answer's devices and profiles take
   * the place of a read, and the focus returns to `focus` (an id, or a function of the answer's
   * success) once the place is drawn. Resolves the answer. */
  async function save(device, setting, send, { focus, kept = {}, done = {} }) {
    const here = sitting();
    setState(device, setting, { ...kept, status: 'sending' });
    putSetting(device, setting);
    const answer = await send();
    if (!here()) return answer;
    const key = keyOf(device);
    const now = devices().find((one) => keyOf(one) === key) ?? device;
    wantFocus = focus(answer.ok);
    if (answer.ok) {
      setState(now, setting, { ...done, status: 'idle' });
      if (setting === 'name' && device.shown) {
        const to = answer.devices?.find((row) => row.unit === device.unit)?.name;
        if (to !== undefined) renamed(device.url, to);
      }
      const moved = take(answer);
      if (!moved) giveFocus();
    } else {
      setState(now, setting, { ...kept, status: 'refused', words: wordsOf(setting, answer) });
      putSetting(now, setting);
      giveFocus();
    }
    return answer;
  }

  /** The name: Enter or Save. */
  function saveName(device, form) {
    const field = form.querySelector('input');
    const name = field.value.trim();
    if (name === device.name) {
      field.value = device.name;
      return;
    }
    if (name === '') {
      setState(device, 'name', {
        status: 'refused', words: refusalWords('name', { reason: 'invalid' }),
      });
      putSetting(device, 'name');
      focusOn(settingId('name', 'field'));
      return;
    }
    save(device, 'name', () => core.actions.renameDevice(name, { device: device.url }), {
      focus: () => settingId('name', 'field'),
    });
  }

  /** The profile: the opener lists what the device can be pinned to. */
  function chooseProfile(device, opener) {
    if (closeOf(opener)) return;
    const options = () => profileOptions(pageDevice() ?? device, profiles());
    pick = openList({
      opener, label: SETTING_WORDS.labels.profile, options, signal: signal(),
      choose: (value) => {
        const on = options().find((one) => one.on)?.value;
        if (value === on) return;
        save(device, 'profile', () => core.actions.setProfile(value === '' ? null : value,
          { device: device.url }), { focus: () => settingId('profile', 'open') });
      },
      onClose: () => {
        pick = null;
        const now = pageDevice();
        if (now) putSetting(now, 'profile');
      },
    });
  }

  /** The state of the passphrase's form now: what it keeps from the one before. */
  const formState = (device, more = {}) => {
    const was = settingsOf(device).passphrase ?? {};
    const said = was.status === 'refused' ? { status: 'refused', words: was.words } : {};
    return { open: true, revealed: was.revealed === true, choice: was.choice, ...said, ...more };
  };

  /** Close the passphrase question, if one is open. */
  function dropAsk() {
    closeAsk(frame.el);
    asking = null;
  }

  /** The passphrase's form was sent: the choice, and the code when the code is chosen. */
  function savePassphrase(device, form) {
    const chosen = form.querySelector(`input[name="${PASSPHRASE_CHOICE_NAME}"]:checked`)?.value;
    const typed = form.querySelector('input[name="device-passphrase"]');
    const value = chosen === 'code' ? typed.value : chosen;
    if (!value || (chosen === 'code' && !/^\d{4}$/.test(value))) {
      setState(device, 'passphrase', formState(device, {
        status: 'refused', words: refusalWords('passphrase', { reason: 'invalid' }),
      }));
      putSetting(device, 'passphrase');
      focusOn(chosen === 'code' ? settingId('passphrase', 'field') : null);
      return;
    }
    const kept = formState(device);
    const run = () => save(device, 'passphrase',
      () => core.actions.setPassphrase(value, { device: device.url }), {
        kept,
        done: {},
        focus: (ok) => settingId('passphrase', ok ? 'change'
          : (chosen === 'code' ? 'field' : 'save')),
      });
    dropAsk();
    if (!device.playing) {
      run();
      return;
    }
    // the device is playing: a wrong code stops the sound, so it is asked once
    const opener = chosen === 'code' ? typed
      : form.querySelector(`#${settingId('passphrase', 'save')}`);
    asking = askQuestion({
      within: doc.getElementById(ASK_ID),
      text: SETTING_WORDS.playing(device.name),
      yes: 'change', no: 'keep', words: SETTING_WORDS, signal: signal(), opener,
      go: async () => {
        await run();
        return { ok: true };
      },
      onClose: () => { asking = null; },
    });
  }

  /** The removal: ask once (the safe answer has the focus), then send it. On yes the list loses
   * the device and the pane goes to the Overview, which opens with a line that says what was
   * removed and takes the focus. A refusal is worded at the control, and the question stays. */
  function askRemove(device, opener) {
    dropAsk();
    setState(device, 'remove', { status: 'idle' });
    putSetting(device, 'remove');
    const key = keyOf(device);
    asking = askQuestion({
      within: doc.getElementById(REMOVE_ASK_ID),
      text: SETTING_WORDS.removeAsk(device.name, device.playing),
      yes: 'remove', no: 'keep', words: SETTING_WORDS, signal: signal(), opener,
      go: async () => {
        const here = sitting();
        const named = () => devices().find((one) => keyOf(one) === key) ?? device;
        setState(device, 'remove', { status: 'sending' });
        putSetting(device, 'remove');
        const answer = await core.actions.removeDevice({ device: named().url });
        if (!here()) return answer;
        if (!answer.ok) {
          setState(named(), 'remove', { status: 'refused', words: wordsOf('remove', answer) });
          putSetting(named(), 'remove');
          return answer;
        }
        settings.delete(key);
        removed(device, named().url, answer);
        return answer;
      },
      onClose: () => { asking = null; },
    });
  }

  /** A press on one of the settings' buttons: whether it was one. */
  function pressed(button) {
    const device = mine();
    if (!device) return false;
    const id = button.id;
    if (id === settingId('profile', 'open')) {
      chooseProfile(device, button);
    } else if (id === settingId('remove', 'open')) {
      askRemove(device, button);
    } else if (id === settingId('passphrase', 'change')) {
      setState(device, 'passphrase', { open: true, revealed: false });
      wantFocus = null;
      putSetting(device, 'passphrase');
      focusOn(settingId('passphrase', 'kind-auto'));
    } else if (id === settingId('passphrase', 'cancel')) {
      dropAsk();
      setState(device, 'passphrase', { status: 'idle' });
      putSetting(device, 'passphrase');
      focusOn(settingId('passphrase', 'change'));
    } else if (id === settingId('passphrase', 'reveal')) {
      const was = formState(device);
      setState(device, 'passphrase', { ...was, revealed: !was.revealed });
      putSetting(device, 'passphrase');
    } else if (id === settingId('default', 'make')) {
      save(device, 'default', () => core.actions.makeDefault({ device: device.url }), {
        focus: (ok) => settingId('default', ok ? 'mark' : 'make'),
      });
    } else {
      return false;
    }
    return true;
  }

  frame.el.addEventListener('submit', (event) => {
    const form = event.target.closest?.('form[data-setting]');
    if (!form) return;
    // stopped before anything else can return: a submit the browser took as its own would be a
    // GET of the page with the form's fields, a passphrase among them, in the address
    event.preventDefault();
    const device = mine();
    if (!device) return;
    if (form.dataset.setting === 'name') saveName(device, form);
    else if (form.dataset.setting === 'passphrase') savePassphrase(device, form);
  });
  frame.el.addEventListener('change', (event) => {
    const radio = event.target;
    const device = mine();
    if (!device || radio.name !== PASSPHRASE_CHOICE_NAME) return;
    dropAsk();
    setState(device, 'passphrase', formState(device, { choice: radio.value }));
    putSetting(device, 'passphrase');
  });

  return {
    /** The settings' states as the draw takes them. */
    states: () => Object.fromEntries(settings),
    /** Put every setting's place on `device`'s page. */
    put(device) { for (const setting of SETTINGS) putSetting(device, setting); },
    pressed,
    giveFocus,
    /** The control `id` takes the focus when the next draw or put is done. */
    focusNext(id) { wantFocus = id; },
    /** Close the question and the list that stand in the page, before its markup goes. */
    close() {
      dropAsk();
      closeList(frame.el);
      pick = null;
    },
    /** Hold nothing more of any device: the popup closes, or its viewer changed. */
    forget() {
      pick = null;
      asking = null;
      settings.clear();
      wantFocus = null;
    },
    /** A key for the open question or list: whether it took it. */
    key: (event) => Boolean(asking?.key(event) || pick?.key(event)),
  };
}
