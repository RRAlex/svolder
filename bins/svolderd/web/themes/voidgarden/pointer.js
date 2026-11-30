/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The pointer on the scene: the mouse's follow (the pointer's place on the canvas, -1 to 1 from its
// centre), the drag that swings the camera round the sphere and springs back on release, and the
// click that floods the scene with light. Live input: it reaches the rig as `mouse`, `swing` and
// `flood` of a step, never the frame of a seed (`frame(seed, t)` and the stills pass none), so a
// seed's frame stays the same. The controller is pure (events with `pointerId`, `pointerType`,
// `button`, `clientX`, `clientY`; the clock and the Motion level handed in); `listen` binds it to
// the scene canvas, whose events are the scene's own: the dash, the HUD and the panel are other
// elements, and a press on them never arrives here.
//
//   SWING, CLICK, FLOOD          the numbers below
//   swingScale(motion)           the share of the swing's range a Motion level keeps (Still 0)
//   createSwing()                `press()`, `drag(x, y)`, `release()`, `step(dt)`, `x`, `y`, `held`
//   createFlood()                `fire(amount)`, `step(dt)` -> level, `level`
//   createPointer(options)       `down`, `move`, `up`, `cancel`, `leave`, `step(dt)` -> the step's
//                                `{ mouse, swing, flood }`, `state()` for the checks
//   listen(canvas, pointer, signal)   the canvas's pointer events into the controller

/** The swing: the range round the sphere in degrees, and the spring back's length in seconds. A
 * drag of half the canvas reaches the range; the offset follows the pointer at `ease` a second. */
export const SWING = Object.freeze({ yaw: 40, pitch: 15, back: 1.2, ease: 9 });

/** A click is a press released within `ms` and `px` of movement. */
export const CLICK = Object.freeze({ ms: 250, px: 6 });

/** The flood: its length (seconds), its rise, and the strength of Calm's soft glow. */
export const FLOOD = Object.freeze({ s: 1.5, rise: 0.12, softRise: 0.35, soft: 0.3 });

const SCALE = { full: 1, calm: 0.5, still: 0 };

/** The share of the swing's range at `motion`: Full all, Calm half, Still none. */
export const swingScale = (motion) => SCALE[motion] ?? 0;

const clamp = (v, a = -1, b = 1) => (v < a ? a : v > b ? b : v);
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const smooth = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The swing's offset, each axis -1 to 1 of the range (x: the drag to the right, y: the drag
 * down). Held, it eases toward the drag; released, it is a pure function of the time since the
 * release: the offset it had, times one minus a smoothstep over `SWING.back` seconds.
 */
export function createSwing() {
  const s = { x: 0, y: 0, tx: 0, ty: 0, held: false, from: null, age: 0 };
  const out = { x: 0, y: 0 };
  return {
    get x() { return s.x; },
    get y() { return s.y; },
    get held() { return s.held; },
    /** Take hold (from where the offset is). */
    press() {
      s.held = true;
      s.from = null;
      s.tx = s.x;
      s.ty = s.y;
    },
    /** The drag's offset, each -1 to 1 (more is cut). */
    drag(x, y) {
      if (!s.held) return;
      s.tx = clamp(x);
      s.ty = clamp(y);
    },
    /** Let go: the spring back begins from the offset it has. */
    release() {
      if (!s.held) return;
      s.held = false;
      s.from = { x: s.x, y: s.y };
      s.age = 0;
    },
    step(dt) {
      if (s.held) {
        const k = ease(dt, SWING.ease);
        s.x += (s.tx - s.x) * k;
        s.y += (s.ty - s.y) * k;
      } else if (s.from) {
        s.age += dt;
        const left = 1 - smooth(s.age / SWING.back);
        s.x = s.from.x * left;
        s.y = s.from.y * left;
        if (s.age >= SWING.back) s.from = null;
      }
      out.x = s.x;
      out.y = s.y;
      return out;
    },
  };
}

/**
 * The flood's level (0 to 1 of the amount fired): a short rise, then eased out to nothing over
 * `FLOOD.s` seconds; a pure function of the time since the fire. A second fire starts again from
 * the level the first has.
 */
export function createFlood() {
  const s = { amount: 0, rise: FLOOD.rise, age: Infinity, base: 0, level: 0 };
  return {
    get level() { return s.level; },
    /** Light the scene: `amount` 1 for the full flood, less for the soft glow. */
    fire(amount, rise = FLOOD.rise) {
      s.base = s.level;
      s.amount = clamp(amount, 0, 1);
      s.rise = rise;
      s.age = 0;
    },
    step(dt) {
      if (s.age >= FLOOD.s) {
        s.level = 0;
        return 0;
      }
      s.age += dt;
      const up = smooth(s.age / s.rise);
      const out = 1 - smooth(s.age / FLOOD.s);
      s.level = Math.max(s.base * out, s.amount * up * out);
      return s.level;
    },
  };
}

/**
 * The scene's pointer. `now()` is the clock in ms, `motion()` the Motion level, `size()` the canvas's
 * `{ left, top, width, height }` in the page's pixels.
 */
export function createPointer({
  now, motion = () => 'full',
  size = () => ({ left: 0, top: 0, width: 1, height: 1 }),
}) {
  const swing = createSwing();
  const flood = createFlood();
  const hover = { x: 0, y: 0 };
  let press = null;
  // what the checks read: the clicks counted, the most the drag asked of the swing and the flood reached
  const seen = { clicks: 0, x: 0, y: 0, flood: 0 };

  const unit = (e) => {
    const r = size();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    return {
      x: clamp((e.clientX - r.left - w / 2) / (w / 2)),
      y: clamp((r.top + h / 2 - e.clientY) / (h / 2)),
    };
  };

  // the event's own time (a long frame between the input and its handling does not count); the
  // clock when an event carries none
  const stamp = (e) => (Number.isFinite(e.timeStamp) ? e.timeStamp : now());

  function click() {
    seen.clicks++;
    const level = motion();
    // Full always floods (the page keeps no flash limit); Calm is the soft glow, Still nothing
    if (level === 'full') flood.fire(1, FLOOD.rise);
    else if (level === 'calm') flood.fire(FLOOD.soft, FLOOD.softRise);
  }

  // what step() hands back, rewritten each call (nothing per frame allocates)
  const live = { mouse: { x: 0, y: 0 }, swing: null, flood: 0 };

  return {
    down(e) {
      if (press) {
        // a second finger: no swing from two
        press.multi = true;
        swing.release();
        return;
      }
      const mouse = e.pointerType === 'mouse';
      if (mouse && e.button !== 0) return;
      if (mouse) Object.assign(hover, unit(e));
      press = {
        id: e.pointerId, mouse, x: e.clientX, y: e.clientY, t: stamp(e), far: false, multi: false,
        still: motion() === 'still',
      };
      if (!press.still) swing.press();
    },
    move(e) {
      if (!press) {
        if (e.pointerType === 'mouse') Object.assign(hover, unit(e));
        return;
      }
      if (e.pointerId !== press.id || press.multi) return;
      if (press.mouse) Object.assign(hover, unit(e));
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (Math.hypot(dx, dy) >= CLICK.px) press.far = true;
      if (press.far && !press.still) {
        const r = size();
        const ux = dx / Math.max(1, r.width / 2);
        const uy = dy / Math.max(1, r.height / 2);
        swing.drag(ux, uy);
        seen.x = Math.max(seen.x, Math.min(1, Math.abs(ux)));
        seen.y = Math.max(seen.y, Math.min(1, Math.abs(uy)));
      }
    },
    up(e) {
      if (!press || e.pointerId !== press.id) return;
      const was = press;
      press = null;
      swing.release();
      const quick = stamp(e) - was.t <= CLICK.ms;
      if (was.mouse && !was.far && !was.multi && !was.still && quick) click();
    },
    cancel(e) {
      if (!press || (e && e.pointerId !== press.id)) return;
      press = null;
      swing.release();
    },
    /** The pointer left the canvas (or the page): no follow. */
    leave(e) {
      if (e && e.pointerType && e.pointerType !== 'mouse') return;
      hover.x = 0;
      hover.y = 0;
    },
    /** Move the swing and the flood `dt` seconds; what the rig's step takes of the pointer. While
     * a drag is on the follow is off, so the swing is the only thing that moves the camera. */
    step(dt) {
      const sw = swing.step(dt);
      const level = flood.step(dt);
      seen.x = Math.max(seen.x, Math.abs(sw.x));
      seen.y = Math.max(seen.y, Math.abs(sw.y));
      seen.flood = Math.max(seen.flood, level);
      const dragging = Boolean(press?.far);
      live.mouse.x = dragging ? 0 : hover.x;
      live.mouse.y = dragging ? 0 : hover.y;
      live.swing = sw;
      live.flood = level;
      return live;
    },
    /** For the checks. */
    state: () => ({
      x: swing.x, y: swing.y, held: swing.held, flood: flood.level, hover: { ...hover },
      pressed: press !== null, clicks: seen.clicks, reached: { x: seen.x, y: seen.y }, floodPeak: seen.flood,
    }),
  };
}

/** Bind `pointer` to the scene `canvas` until `signal` aborts. A mouse's pointer is captured by the
 * canvas while pressed, so a drag goes on outside it. The canvas is `touch-action: none` (the
 * style sheet) so a finger's drag is ours, not the browser's. Nothing here stops an event: the
 * dash's own wake of a faded chrome sees every press. */
export function listen(canvas, pointer, signal) {
  const on = (type, fn) => canvas.addEventListener(type, fn, { signal });
  on('pointerdown', (e) => {
    pointer.down(e);
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // a pointer that is gone already
    }
  });
  on('pointermove', (e) => pointer.move(e));
  on('pointerup', (e) => pointer.up(e));
  on('pointercancel', (e) => pointer.cancel(e));
  on('lostpointercapture', (e) => pointer.cancel(e));
  on('pointerleave', (e) => pointer.leave(e));
}
