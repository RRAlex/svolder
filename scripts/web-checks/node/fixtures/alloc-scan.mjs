// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// A source scan for per-step allocation in an object group module (layers/objects/*.js): "nothing per step
// allocates" means no object or array literal, `new`, closure, spread, destructuring, array-making call, `Array.x(` or
// `Object.x(` (but the tests isArray, hasOwn, is) or number-to-string call in a step body or in a helper a step calls every frame. The harness gives the helper names; a name that is not found fails.
// A sum the module takes from the theme's num.js is read there.
// `scanModule(src, helpers)` returns [] when clean, else one line per finding.

import { readFileSync } from 'node:fs';

const NUM = readFileSync(new URL('../../../../bins/svolderd/web/themes/voidgarden/num.js', import.meta.url), 'utf8');

/** The source with comments dropped and string literals emptied (so words inside them never match). */
function blank(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '')
    .replace(/'[^'\n]*'/g, "''")
    .replace(/"[^"\n]*"/g, '""');
}

/**
 * The bodies of the step functions: each two-space `function name(` inside the module's factory (`top: true`: each
 * `function name(` at the top level, for a module of top-level kinds) and the factory's `update(`. `skip` names the
 * functions that run once (a mount, a build), not per step.
 */
export function stepBodies(src, { top = false, skip = [] } = {}) {
  const bodies = [];
  const head = top ? /^(?:export )?function (\w+)\(/ : /^ {2}function (\w+)\(/;
  const close = top ? /^}$/ : /^ {2}}$/;
  let cur = null;
  let end = null;
  let skipped = false;
  for (const line of blank(src).split('\n')) {
    if (cur === null) {
      const m = head.exec(line);
      if (m) {
        end = close;
        skipped = skip.includes(m[1]);
      } else if (/^ {4}update\(/.test(line)) {
        end = /^ {4}},?$/;
        skipped = false;
      } else continue;
      cur = [];
      continue; // the signature line is not part of the body
    }
    if (end.test(line)) {
      if (!skipped) bodies.push(cur.join('\n'));
      cur = null;
    } else cur.push(line);
  }
  return bodies;
}

/** The body of the helper `name` (`function name(`, `export function name(` or `const name = (..) =>`, at the top
 * level or one factory deep), or null when the source has none. A block ends at its close at the head's indent; an
 * expression arrow at the line that ends in `;`. */
export function helperBody(src, name) {
  const lines = blank(src).split('\n');
  const head = new RegExp(`^( {0,2})(?:export )?(?:function ${name}\\(|const ${name} = (?:\\([^)]*\\)|\\w+) =>)`);
  const i = lines.findIndex((l) => head.test(l));
  if (i < 0) return null;
  const indent = head.exec(lines[i])[1];
  if (!/^ *(?:export )?function /.test(lines[i])) {
    const after = lines[i].slice(lines[i].indexOf('=>') + 2);
    if (!/\{\s*$/.test(after)) {
      const expr = [after];
      for (let j = i; j < lines.length && !/;\s*$/.test(lines[j]); j++) expr.push(lines[j + 1]);
      return `(${expr.join('\n')}`;
    }
  }
  const out = [];
  for (let j = i + 1; j < lines.length && lines[j] !== `${indent}}` && lines[j] !== `${indent}};`; j++) out.push(lines[j]);
  return out.join('\n');
}

/** The body of what `src` calls `name`: its own helper, or the sum it takes from num.js under that name; null for neither. */
function bodyOf(src, name) {
  const taken = /import \{([^}]*)\} from '[^']*\/num\.js'/.exec(src)?.[1].split(',').map((s) => s.trim().split(' as ')) ?? [];
  const sum = taken.find((t) => t.at(-1) === name);
  return helperBody(src, name) ?? (sum ? helperBody(NUM, sum[0]) : null);
}

const LEAD = String.raw`(?:[=(,:?&|+]|\breturn)\s*`;
const BAD = [
  [/\bnew\b/, 'new'], [/=>/, 'an arrow function'], [/\bfunction\b/, 'a closure'], [/`/, 'a template string'],
  [/\.\.\./, 'a spread'], [new RegExp(`${LEAD}\\[`), 'an array literal'], [new RegExp(`${LEAD}\\{`), 'an object literal'],
  [/\b(?:const|let|var)\s*[[{]/, 'destructuring'],
  [/\.(?:map|filter|slice|concat|flat|flatMap|from|assign|keys|values|entries|sort|reduce|split|subarray|join|forEach)\(/, 'a call that makes one'],
  [/\b(?:Array|Object)\.(?!isArray\(|hasOwn\(|is\()\w+\(/, 'an Array or Object call'], [/\.(?:toFixed|toString)\(/, 'a string'],
];

/** What in a body makes a value per frame; empty when it is clean. */
export function allocations(body) {
  // a `case x: {` or `default: {` block is not an object literal
  const text = body.replace(/\b(?:case\s[^:\n]+|default):\s*\{/g, '{');
  return BAD.filter(([re]) => re.test(text)).map(([, what]) => what);
}

/**
 * Every finding in the step bodies of `src` and in its `helpers` (names of functions a step calls per frame).
 * `opts`: `top` (the kinds are top-level functions), `skip` (functions that run once), `min` (the least step
 * functions the source must show, default 5).
 */
export function scanModule(src, helpers = [], opts = {}) {
  const found = [];
  const bodies = stepBodies(src, opts);
  if (bodies.length < (opts.min ?? 5)) found.push(`only ${bodies.length} step functions found`);
  for (const b of bodies) for (const w of allocations(b)) found.push(`${w} in a step: ${b.trim().split('\n')[0]}`);
  for (const h of helpers) {
    const b = bodyOf(src, h);
    if (b === null) found.push(`helper ${h} not found`);
    else for (const w of allocations(b)) found.push(`${w} in helper ${h}`);
  }
  return found;
}

/** What the functions `names` of the source `src` make a frame: a line for each finding, and for a name that is not there. */
export const madeIn = (src, names) => names.flatMap((name) => {
  const body = bodyOf(src, name);
  return body === null ? [`${name} not found`] : allocations(body).map((what) => `${what} in ${name}`);
});

/** The block after `head` in `text`, from its brace to the one that closes it, without its line comments; the search begins at `from`. */
export function blockOf(text, head, from = 0) {
  const at = text.indexOf(head, from);
  const open = text.indexOf('{', at);
  if (at < 0) throw new Error(`not found: ${head}`);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1).replace(/\/\/.*$/gm, '');
  }
  throw new Error(`not closed: ${head}`);
}
