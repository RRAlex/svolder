/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Lint: every web check compiles through the app's queue (`gpu.compile`, themes/voidgarden/gpu.js), never through the
// renderer's own compile, which keeps its state in one slot and races the app's compiles. Reads every .py, .mjs, .js
// and .sh file under scripts/web-checks and fails on a direct call of the renderer's compile. Allowed: a fake that
// defines it (a method, a property or an assignment), and a line marked `raw compile on purpose: <why>` (or the line
// above it). The theme's own gpu.js and tsl/post.js are outside this folder and are not scanned.
// Run: node voidgarden-compile-queue.mjs [folder to scan]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'compile' + 'Async';
const call = new RegExp(`(^|[^\\w$])${NAME}\\s*\\(`);
const defines = new RegExp(`^\\s*(async\\s+)?(function\\s+)?${NAME}\\s*\\([^)]*\\)\\s*\\{|${NAME}\\s*[:=]\\s*[^=]|\\.${NAME}\\s*=[^=]`);
const MARK = 'raw compile on purpose';
const self = fileURLToPath(import.meta.url);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(py|mjs|js|sh)$/.test(name)) yield path;
  }
}

const hits = [];
for (const path of files(root)) {
  if (path === self) continue;
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!call.test(line) || defines.test(line)) return;
    if (line.includes(MARK) || (i > 0 && lines[i - 1].includes(MARK))) return;
    hits.push(`${relative(root, path)}:${i + 1}: ${line.trim()}`);
  });
}
if (hits.length > 0) {
  console.error(`direct ${NAME} calls (write \`await gpu.compile(scene, camera)\`, or mark the line \`${MARK}: <why>\`):`);
  for (const h of hits) console.error('  ' + h);
  process.exit(1);
}
console.log('voidgarden-compile-queue: no direct compile call in the checks');
