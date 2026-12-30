/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The panes of glass the cover is cut into (cover-lights-plan.js finds the shapes, tsl/cover-glass.js shades the panes).
// The shapes come as a grid of numbers; their borders are followed, smoothed and drawn straight where the picture has no
// edge of its own, once for both sides, so that the panes fit each other exactly. Each pane is a slab with a front, a back,
// bevelled edges and walls. Pure: no GPU, no DOM.
//
//   GLASS                         the numbers
//   joinShapes(label, cols, rows, least)   every connected area of `label` gets a number of its own, areas under `least`
//                                 cells go to the neighbour they share most border with: the new labels and their count
//   depthOf(label, cols, rows, reach)      how far each cell lies inside its shape, 0 at the cut to 1 at `reach` cells
//   cutShapes(label, count, cols, rows, tone)  -> `[loops]` per shape: its outline first (counter-clockwise), then its holes,
//                                 points `[x, y]` in the picture's half heights (y up). `tone` the colours a border's own
//                                 contrast is read from
//   GLASS_STRIDE, GLASS_ATTRIBUTES         floats a vertex, and the attributes' sizes in order
//   glassMesh(T, panes, room)     the vertices and indices of `panes` (`{ loops, move }`, far ones first) written into `room`
//                                 (`{ data, index }`, kept): `{ vertices, indices }`, or null when they do not fit

export const GLASS = Object.freeze({
  least: 46, // cells: a smaller shape joins its neighbour
  most: 52, // shapes: a busy cover's join until so many are left
  smooth: 4, // rounds a border is smoothed over
  own: 0.34, // cells a cut may leave the picture's own edge by
  free: 1.5, // and a border with no edge under it
  contrast: 0.16, // the step in colour that counts as the picture's own edge
  corner: 0.86, // the cosine under which two pieces of an edge keep a corner between them
  miter: 2.2, // how far a sharp corner reaches at most, in edge widths
  vertices: 30000,
  indices: 84000,
});

const OUT = -1;

export function joinShapes(label, cols, rows, least = GLASS.least) {
  const n = cols * rows;
  const part = new Int32Array(n).fill(-1);
  const parts = [];
  const stack = [];
  for (let s = 0; s < n; s++) {
    if (part[s] >= 0) continue;
    const id = parts.length;
    const cells = [];
    part[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      cells.push(i);
      const x = i % cols;
      if (x > 0 && part[i - 1] < 0 && label[i - 1] === label[s]) { part[i - 1] = id; stack.push(i - 1); }
      if (x < cols - 1 && part[i + 1] < 0 && label[i + 1] === label[s]) { part[i + 1] = id; stack.push(i + 1); }
      if (i >= cols && part[i - cols] < 0 && label[i - cols] === label[s]) { part[i - cols] = id; stack.push(i - cols); }
      if (i < n - cols && part[i + cols] < 0 && label[i + cols] === label[s]) { part[i + cols] = id; stack.push(i + cols); }
    }
    parts.push(cells);
  }
  // the smallest first, each into the neighbour it touches most
  const order = parts.map((_, k) => k).sort((a, b) => parts[a].length - parts[b].length);
  for (const k of order) {
    if (parts[k].length >= least) continue;
    const shared = new Map();
    for (const i of parts[k]) {
      const x = i % cols;
      const near = [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, i - cols, i < n - cols ? i + cols : -1];
      for (const j of near) if (j >= 0 && part[j] !== k) shared.set(part[j], (shared.get(part[j]) ?? 0) + 1);
    }
    let into = -1;
    let most = 0;
    for (const [j, c] of shared) if (c > most) { most = c; into = j; }
    if (into < 0) continue;
    for (const i of parts[k]) part[i] = into;
    parts[into] = parts[into].concat(parts[k]);
    parts[k] = [];
  }
  const name = new Int32Array(parts.length);
  let count = 0;
  for (let k = 0; k < parts.length; k++) if (parts[k].length) name[k] = count++;
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = name[part[i]];
  return { label: out, count };
}

export function depthOf(label, cols, rows, reach = 6) {
  const n = cols * rows;
  const d = new Float32Array(n);
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? OUT : label[y * cols + x]);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = label[y * cols + x];
      const open = at(x - 1, y) !== k || at(x + 1, y) !== k || at(x, y - 1) !== k || at(x, y + 1) !== k;
      d[y * cols + x] = open ? 0.5 : 1e3;
    }
  }
  const pull = (i, j, w) => { if (d[j] + w < d[i]) d[i] = d[j] + w; };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (x > 0) pull(i, i - 1, 1);
      if (y > 0) pull(i, i - cols, 1);
      if (x > 0 && y > 0) pull(i, i - cols - 1, 1.414);
      if (x < cols - 1 && y > 0) pull(i, i - cols + 1, 1.414);
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x;
      if (x < cols - 1) pull(i, i + 1, 1);
      if (y < rows - 1) pull(i, i + cols, 1);
      if (x < cols - 1 && y < rows - 1) pull(i, i + cols + 1, 1.414);
      if (x > 0 && y < rows - 1) pull(i, i + cols - 1, 1.414);
    }
  }
  for (let i = 0; i < n; i++) d[i] = Math.min(1, d[i] / reach);
  return d;
}

/** The points of `line` that keep it within `slack` of itself. */
function thin(line, slack) {
  if (line.length < 3) return line.slice();
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const todo = [[0, line.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const [ax, ay] = line[a];
    const dx = line[b][0] - ax;
    const dy = line[b][1] - ay;
    const len = Math.hypot(dx, dy);
    let far = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = line[i][0] - ax;
      const py = line[i][1] - ay;
      const d = len > 1e-6 ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > far) { far = d; at = i; }
    }
    if (far > slack) {
      keep[at] = 1;
      todo.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

function smoothed(line, closed, rounds) {
  let p = line;
  const n = p.length;
  if (n < 4) return p;
  for (let r = 0; r < rounds; r++) {
    const q = p.map((v) => v.slice());
    for (let i = closed ? 0 : 1; i < (closed ? n - 1 : n - 1); i++) {
      const a = p[i === 0 ? n - 2 : i - 1];
      const b = p[i + 1];
      q[i][0] = 0.5 * p[i][0] + 0.25 * (a[0] + b[0]);
      q[i][1] = 0.5 * p[i][1] + 0.25 * (a[1] + b[1]);
    }
    if (closed) q[n - 1] = q[0].slice();
    p = q;
  }
  return p;
}

const areaOf = (p) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
};

/** Whether the closed line `p` crosses itself. */
function crosses(p) {
  const n = p.length;
  const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = p[j];
      const d = p[(j + 1) % n];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

export function cutShapes(label, count, cols, rows, tone) {
  const wide = cols + 1;
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? OUT : label[y * cols + x]);
  // the border steps: number 2 * corner for the one to the right of a corner, + 1 for the one under it
  const steps = 2 * wide * (rows + 1);
  const isBorder = (s) => {
    const c = s >> 1;
    const x = c % wide;
    const y = (c - x) / wide;
    return s & 1 ? y < rows && at(x - 1, y) !== at(x, y) : x < cols && at(x, y - 1) !== at(x, y);
  };
  const borders = (c) => {
    const x = c % wide;
    const y = (c - x) / wide;
    const out = [];
    if (isBorder(2 * c)) out.push(2 * c);
    if (isBorder(2 * c + 1)) out.push(2 * c + 1);
    if (x > 0 && isBorder(2 * (c - 1))) out.push(2 * (c - 1));
    if (y > 0 && isBorder(2 * (c - wide) + 1)) out.push(2 * (c - wide) + 1);
    return out;
  };
  const other = (s, c) => {
    const a = s >> 1;
    const b = s & 1 ? a + wide : a + 1;
    return a === c ? b : a;
  };
  const frame = new Set([0, cols, rows * wide, rows * wide + cols]);
  const isNode = (c) => frame.has(c) || borders(c).length !== 2;
  const lineOf = new Int32Array(steps).fill(-1);
  const lines = [];
  const follow = (from, first) => {
    const id = lines.length;
    const corners = [from];
    let s = first;
    let c = from;
    for (;;) {
      lineOf[s] = id;
      c = other(s, c);
      corners.push(c);
      if (c === from || isNode(c)) break;
      const next = borders(c).find((k) => lineOf[k] < 0);
      if (next === undefined) break;
      s = next;
    }
    lines.push({ corners, closed: c === from && !isNode(from) });
  };
  const all = wide * (rows + 1);
  for (let c = 0; c < all; c++) if (isNode(c)) for (const s of borders(c)) if (lineOf[s] < 0) follow(c, s);
  for (let c = 0; c < all; c++) for (const s of borders(c)) if (lineOf[s] < 0) follow(c, s);

  /** How much the colours differ across a line. */
  const contrastOf = (line) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i + 1 < line.corners.length; i++) {
      const a = Math.min(line.corners[i], line.corners[i + 1]);
      const x = a % wide;
      const y = (a - x) / wide;
      const down = Math.abs(line.corners[i] - line.corners[i + 1]) === wide;
      const [x0, y0, x1, y1] = down ? [x - 1, y, x, y] : [x, y - 1, x, y];
      if (at(x0, y0) === OUT || at(x1, y1) === OUT) return Infinity;
      const p = (y0 * cols + x0) * 3;
      const q = (y1 * cols + x1) * 3;
      sum += Math.hypot(tone[p] - tone[q], tone[p + 1] - tone[q + 1], tone[p + 2] - tone[q + 2]);
      n++;
    }
    return sum / Math.max(1, n);
  };
  for (const line of lines) {
    const points = line.corners.map((c) => [c % wide, Math.floor(c / wide)]);
    line.contrast = contrastOf(line);
    // the frame stays as it is; inside, the stairs of the grid are smoothed away
    line.soft = line.contrast === Infinity ? points : smoothed(points, line.closed, GLASS.smooth);
  }
  const cut = (line, k) => {
    const slack = (line.contrast > GLASS.contrast ? GLASS.own : GLASS.free) * k;
    if (!line.closed) return thin(line.soft, slack);
    // a ring is cut at two far points, so that it keeps its body
    const half = Math.floor(line.soft.length / 2);
    return [...thin(line.soft.slice(0, half + 1), Math.min(slack, GLASS.own)).slice(0, -1), ...thin(line.soft.slice(half), Math.min(slack, GLASS.own))];
  };
  for (const line of lines) line.points = cut(line, 1);

  // the loops round each shape, as runs of whole lines
  const edges = Array.from({ length: count }, () => new Map());
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = label[y * cols + x];
      const cell = y * cols + x;
      const c = y * wide + x;
      const add = (from, to, s) => {
        const list = edges[k].get(from) ?? [];
        list.push({ to, s, cell, used: false });
        edges[k].set(from, list);
      };
      // counter-clockwise with y up: down the left side, along the bottom, up the right side, back along the top
      if (at(x - 1, y) !== k) add(c, c + wide, 2 * c + 1);
      if (at(x, y + 1) !== k) add(c + wide, c + wide + 1, 2 * (c + wide));
      if (at(x + 1, y) !== k) add(c + wide + 1, c + 1, 2 * (c + 1) + 1);
      if (at(x, y - 1) !== k) add(c + 1, c, 2 * c);
    }
  }
  const runs = edges.map((from) => {
    const loops = [];
    for (const [start, list] of from) {
      for (const first of list) {
        if (first.used) continue;
        const run = [];
        let e = first;
        let c = start;
        while (e && !e.used) {
          e.used = true;
          run.push([lineOf[e.s], c, e.to]);
          c = e.to;
          const next = (from.get(c) ?? []).filter((q) => !q.used);
          const { cell } = e;
          e = next.find((q) => q.cell === cell) ?? next[0];
        }
        loops.push(run);
      }
    }
    return loops;
  });
  const build = (k) => {
    const loops = [];
    for (const run of runs[k]) {
      const n = run.length;
      let from = 0;
      while (from < n && run[from][0] === run[(from + n - 1) % n][0]) from++;
      const points = [];
      for (let i = 0; i < n;) {
        const [id, a, b] = run[(from + i) % n];
        const line = lines[id];
        const j = line.corners.indexOf(a);
        const forward = line.corners[j + 1] === b;
        const part = forward ? line.points : line.points.slice().reverse();
        for (let p = 0; p + 1 < part.length; p++) points.push(part[p]);
        i++;
        while (i < n && run[(from + i) % n][0] === id) i++;
      }
      if (points.length >= 3) loops.push(points);
    }
    return loops;
  };
  const half = rows / 2;
  const out = [];
  for (let k = 0; k < count; k++) {
    let loops = build(k);
    // a cut that would cross itself is drawn closer to the grid (its neighbours' too: a line is shared)
    for (const tight of [0.45, 0.15]) {
      if (loops.length && !loops.some((p) => crosses(p))) break;
      for (const run of runs[k]) for (const [id] of run) lines[id].points = cut(lines[id], tight);
      loops = build(k);
    }
    out.push(loops);
  }
  // the lines a tighter cut has changed since
  return out.map((_, k) => {
    const loops = build(k).map((p) => p.map(([x, y]) => [(x - cols / 2) / half, (half - y) / half]));
    loops.sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a)));
    return loops.filter((p, i) => p.length >= 3 && (i === 0 ? areaOf(p) > 1e-5 : areaOf(p) < -1e-5));
  });
}

/** `aG0` the point (x, y) and the way out of the shape there (x, y); `aG1` how far in the ring lies (0 the cut, 1 the front's
 * own rim), its side (1 front, -1 back), what it is (0 face, 1 bevel, 2 wall, 3 the soft rim along a cut, 4 down a corner), how far out it is
 * drawn; `aG2` the normal of the glass there (a corner: the angles of the two walls that meet) and 1 on the picture's frame; `aG3` the shard's middle, its speed toward the camera, its turn;
 * `aG4` its speed across and up, when its lights leave, a number of its own. */
export const GLASS_ATTRIBUTES = Object.freeze([4, 4, 4, 4, 4]);
export const GLASS_STRIDE = GLASS_ATTRIBUTES.reduce((a, b) => a + b, 0);

export const glassRoom = () => ({
  data: new Float32Array(GLASS.vertices * GLASS_STRIDE), index: new Uint32Array(GLASS.indices),
});

export function glassMesh(T, panes, room) {
  const { data, index } = room;
  let v = 0;
  let n = 0;
  let full = false;
  const vertex = (p, m, ring, side, kind, reach, nx, ny, nz, edge, move) => {
    if (v >= GLASS.vertices) { full = true; return 0; }
    const o = v * GLASS_STRIDE;
    data[o] = p[0];
    data[o + 1] = p[1];
    data[o + 2] = m[0];
    data[o + 3] = m[1];
    data[o + 4] = ring;
    data[o + 5] = side;
    data[o + 6] = kind;
    data[o + 7] = reach;
    data[o + 8] = nx;
    data[o + 9] = ny;
    data[o + 10] = nz;
    data[o + 11] = edge;
    data[o + 12] = move.cx;
    data[o + 13] = move.cy;
    data[o + 14] = move.vz;
    data[o + 15] = move.spin;
    data[o + 16] = move.vx;
    data[o + 17] = move.vy;
    data[o + 18] = move.leave;
    data[o + 19] = move.own;
    return v++;
  };
  const face = (a, b, c) => {
    if (n + 3 > GLASS.indices) { full = true; return; }
    index[n++] = a;
    index[n++] = b;
    index[n++] = c;
  };
  const quad = (a, b, c, d) => { face(a, b, c); face(a, c, d); };
  // a bevel is polished round: it leans to the face at its inner line and to the wall at the cut
  const LEAN = Object.freeze([[0.92, 0.39], [0.39, 0.92]]);
  for (const { loops, move } of panes) {
    if (!loops.length) continue;
    const rims = loops.map((p) => {
      const len = p.length;
      const flat = p.map((a, i) => {
        const b = p[(i + 1) % len];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // the way out, for a counter-clockwise outline (a hole's runs the other way)
      });
      return p.map((a, i) => {
        const before = flat[(i + len - 1) % len];
        const next = flat[i];
        const dot = before[0] * next[0] + before[1] * next[1];
        const sx = before[0] + next[0];
        const sy = before[1] + next[1];
        const k = Math.min(GLASS.miter / 2, 1 / Math.max(1 + dot, 0.05));
        const soft = dot > GLASS.corner;
        const s = Math.hypot(sx, sy) || 1;
        return { p: a, m: [sx * k, sy * k], before: soft ? [sx / s, sy / s] : before, next: soft ? [sx / s, sy / s] : next };
      });
    });
    const edgeAt = (a, b) => {
      const on = (i, lim) => Math.abs(Math.abs(a.p[i]) - lim) < 1e-4 && Math.abs(a.p[i] - b.p[i]) < 1e-4;
      return on(1, 1) || on(0, move.wide) ? 1 : 0;
    };
    // the walls and the bevels, front and back
    for (const rim of rims) {
      for (let i = 0; i < rim.length; i++) {
        const a = rim[i];
        const b = rim[(i + 1) % rim.length];
        const e = edgeAt(a, b);
        const na = a.next;
        const nb = b.before;
        quad(
          vertex(a.p, a.m, 0, -1, 2, 0, na[0], na[1], 0, e, move), vertex(b.p, b.m, 0, -1, 2, 0, nb[0], nb[1], 0, e, move),
          vertex(b.p, b.m, 0, 1, 2, 0, nb[0], nb[1], 0, e, move), vertex(a.p, a.m, 0, 1, 2, 0, na[0], na[1], 0, e, move),
        );
        for (const side of [-1, 1]) {
          const bevel = (c, w, ring) => vertex(c.p, c.m, ring, side, 1, 0, w[0] * LEAN[ring][0], w[1] * LEAN[ring][0], side * LEAN[ring][1], e, move);
          const o0 = bevel(a, na, 0);
          const o1 = bevel(b, nb, 0);
          const i1 = bevel(b, nb, 1);
          const i0 = bevel(a, na, 1);
          if (side > 0) quad(o0, o1, i1, i0);
          else quad(o1, o0, i0, i1);
        }
      }
    }
    // the two faces
    const flat = loops.map((p) => p.map(([x, y]) => new T.Vector2(x, y)));
    const faces = T.ShapeUtils.triangulateShape(flat[0], flat.slice(1));
    for (const side of [-1, 1]) {
      const first = v;
      for (const rim of rims) for (const c of rim) vertex(c.p, c.m, 1, side, 0, 0, 0, 0, side, 0, move);
      for (const [a, b, c] of faces) {
        if (side > 0) face(first + a, first + b, first + c);
        else face(first + a, first + c, first + b);
      }
    }
    // the soft rim round what is seen: along both cuts and down each corner, a pixel or so wide, from whole to nothing
    for (const rim of rims) {
      for (let i = 0; i < rim.length; i++) {
        const a = rim[i];
        const b = rim[(i + 1) % rim.length];
        const e = edgeAt(a, b);
        const both = (w, x, y, z) => { quad(w, x, y, z); quad(w, z, y, x); };
        for (const side of [-1, 1]) {
          both(
            vertex(a.p, a.m, 0, side, 3, 0, a.next[0], a.next[1], 0, e, move), vertex(b.p, b.m, 0, side, 3, 0, b.before[0], b.before[1], 0, e, move),
            vertex(b.p, b.m, 0, side, 3, 1, b.before[0], b.before[1], 0, e, move), vertex(a.p, a.m, 0, side, 3, 1, a.next[0], a.next[1], 0, e, move),
          );
        }
        const corner = (side, reach) => vertex(a.p, a.m, 0, side, 4, reach, Math.atan2(a.next[1], a.next[0]), Math.atan2(a.before[1], a.before[0]), 0, 0, move);
        both(corner(-1, 0), corner(1, 0), corner(1, 1), corner(-1, 1));
      }
    }
    if (full) return null;
  }
  return { vertices: v, indices: n };
}
