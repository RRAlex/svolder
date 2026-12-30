/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Draws the drawn kinds (`world:`) or lands (`land:`) to PNGs in plain node (a looking tool: it asserts nothing). One job per argument, drawn one after
// another, each in a process of its own (what is drawn is chosen when the page's modules load):
//   node draw.mjs 'world:<word> <out.png> seed=3 t=8 w=640 sky=dusk shot=race pal=<hex,hex,..> section=build' 'land:<word> <out.png> shot=low program=<name>' ...
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { savePng } from './soft-gl.mjs';

const jobs = process.argv.slice(2);
if (process.env.DRAW_JOB === undefined) {
  for (const job of jobs) {
    const run = spawnSync(process.execPath, ['--max-optimized-bytecode-size=4000000', fileURLToPath(import.meta.url), job], { env: { ...process.env, DRAW_JOB: '1' }, encoding: 'utf8', timeout: 400000 });
    if (run.status !== 0) process.exitCode = 1;
    console.log(`${job.split(' ')[0]} ${run.status === 0 ? run.stdout.trim() : (run.stderr + run.stdout).split('\n').filter((l) => /Error|at .*(proto|fixtures)|glsl/.test(l)).slice(0, 9).join('\n').slice(0, 1800)}`);
  }
} else {
  const [what, out, ...rest] = jobs[0].split(' ');
  const land = what.startsWith('land:');
  const { sceneOf } = await import(land ? './land-scene.mjs' : './kind-scene.mjs');
  const o = { seed: 3, t: 6, w: 640, sky: null, shot: null, pal: null, program: null, section: 'build', ...Object.fromEntries(rest.map((r) => r.split('='))) };
  const w = Number(o.w);
  const h = Math.round((w * 9) / 16);
  const scene = await sceneOf(what.slice(what.indexOf(':') + 1), Number(o.seed), { sky: o.sky, program: o.program, palette: o.pal ? o.pal.split(',').map((c) => `#${c}`) : null });
  if (o.shot) { scene.force = { shot: o.shot }; scene.build(Number(o.seed)); }
  scene.fly(Number(o.t), { section: o.section });
  const { rgb8, stats, bad, ms } = scene.draw(w, h);
  savePng(out, w, h, rgb8);
  const { cam } = scene.frame;
  const s = land ? null : scene.worlds.module.probe().s;
  const at = land ? { cam: [cam.x, cam.y, cam.z], line: [scene.ctx.terrain.ground.flightX(cam.z)] } : { room: [s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z] };
  const short = Object.fromEntries(Object.entries(at).map(([k, v]) => [k, v.map((x) => +x.toFixed(1))]));
  console.log(JSON.stringify({ ...short, stats, bad: Object.fromEntries(Object.entries(bad).filter(([, v]) => v)), ms: Math.round(ms) }));
}
