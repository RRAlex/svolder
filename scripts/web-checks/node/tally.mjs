/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The case counter of the node harnesses; not a harness itself. `cases(only)` gives a harness its
// ways to run a case, every case or those whose name holds `only` (or one of them, where it is a list): `ok` runs `fn` at once, `okLater`
// awaits it, and `tried` goes on past a case that throws, saying why and counting it in `failed`.
// Each passed case prints `ok NAME` and counts in `n`; the harness says its own last line.
export let n = 0;
export let failed = 0;

export function cases(only) {
  const words = [only || []].flat();
  const skipped = (name) => words.length > 0 && !words.some((word) => name.includes(word));
  const passed = (name) => {
    n++;
    console.log('ok', name);
  };
  return {
    ok(name, fn) {
      if (skipped(name)) return;
      fn();
      passed(name);
    },
    async okLater(name, fn) {
      if (skipped(name)) return;
      await fn();
      passed(name);
    },
    tried(name, fn) {
      try {
        fn();
        passed(name);
      } catch (e) {
        failed++;
        console.log('FAIL', name, '-', String(e.message).split('\n')[0]);
      }
    },
  };
}
