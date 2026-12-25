/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the sheet's table of the computer's points: `+ Add point`, the `×` that removes a row and
// the type chosen in a row (a value typed into a field or stepped is bands-wire.js's, which holds the sheet
// while it is typed). Every write goes through `core.actions.computer`; a viewer who may not write taps the same keys
// and the core says why nothing happens.

/** Wire the table of points in the sheet (`sheet.wrap`) to `core` until `signal` aborts. */
export function wirePoints({
  core, act, sheet, signal,
}) {
  const { wrap } = sheet;
  const { computer } = core;

  wrap.addEventListener('click', (event) => {
    const el = event.target.closest?.('[data-act="point-add"], [data-act="point-remove"]');
    if (!el || computer.side() !== 'computer') return;
    if (el.dataset.act === 'point-remove') {
      const n = Number(el.dataset.point);
      const ref = el.dataset.pointRef;
      act.act('point', n, (a) => a.computer.removePoint(n, { ref })).catch(() => {});
      return;
    }
    act.act('point', 'add', (a) => a.computer.addNext()).catch(() => {});
  }, { signal });

  wrap.addEventListener('change', (event) => {
    const select = event.target.closest?.('select[data-act="point-type"]');
    if (!select || computer.side() !== 'computer') return;
    const n = Number(select.dataset.point);
    const type = select.value;
    select.blur();
    const ref = select.dataset.pointRef;
    act.act('point', n, (a) => a.computer.setPoint(n, { type }, { done: true, ref })).catch(() => {});
  }, { signal });
}
