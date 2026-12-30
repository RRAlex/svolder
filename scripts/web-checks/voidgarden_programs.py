# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Browser check: the browser takes every WebGPU program of Void Garden's worlds and drawn places. Nothing is drawn: node writes the
programs' text (node/fixtures/programs.mjs: the real layers, in many seeds, so that a place's forms and pairs of forms all come), and the
browser reads each and says what it refuses. A program that is refused is never drawn, and a picture without it says nothing: the land is
just not there. Firefox and Chromium do not refuse the same text.

  every_program_is_taken    `getCompilationInfo` of every text has no error, and the device reports none

Usage: python3 voidgarden_programs.py chromium|firefox [webgpu] [--seeds=<n>] [--places=<a word of a line of PLACES>]"""
import concurrent.futures
import json
import os
import subprocess
import sys
import tempfile

import common
import voidgarden_base as vb
from voidgarden_base import check, done

SEEDS = next((a.split('=')[1] for a in sys.argv if a.startswith('--seeds=')), '4')
ONLY = next((a.split('=')[1] for a in sys.argv if a.startswith('--places=')), '')
WRITER = f'{common.REPO}/scripts/web-checks/node/fixtures/programs.mjs'
# the places each process writes, the ones with the most to write apart; as the page has them (the song's loop and the visitors can
# come at any time, so every program has them), then built without either
PLACES = [
    '- waves pipes', '- grooves garden', '- clouds whirl', '- stairs arches', '- sea2 instrument cave', '- machine library',
    '- ground sky space underwater', '- tunnel grid mirror data',
    'pattern:off,mix:off waves pipes grooves garden clouds whirl stairs arches', 'pattern:off,mix:off sea2 instrument cave machine library',
    'pattern:off,mix:off ground sky space underwater tunnel grid mirror data',
]
PLACES = [line for line in PLACES if ONLY in line]
READ = """(async () => { const texts = TEXTS; const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice(); const lost = []; device.addEventListener('uncapturederror', (e) => lost.push(String(e.error?.message)));
  const out = []; for (const { what, stage, code } of texts) {
    device.pushErrorScope('validation'); const m = device.createShaderModule({ label: what, code });
    const info = await m.getCompilationInfo(); const e = await device.popErrorScope();
    const bad = info.messages.filter((x) => x.type === 'error').map((x) => x.message);
    if (bad.length || e) out.push({ what, stage, why: (bad[0] ?? String(e.message)).replace(/\\s+/g, ' ').slice(-420) }); }
  device.destroy(); return { n: texts.length, refused: out, lost }; })()"""


def written(folder, at, line):
    """The programs of one line of PLACES."""
    words, *places = line.split()
    out = f'{folder}/{at}.json'
    subprocess.run(['node', WRITER, out, SEEDS, words, *places], check=True, stdout=subprocess.DEVNULL)
    with open(out, encoding='utf-8') as f:
        return json.load(f)


def main():
    with tempfile.TemporaryDirectory(prefix='vg-programs-', dir=os.environ.get('TMPDIR')) as folder:
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            groups = list(pool.map(lambda job: written(folder, *job), enumerate(PLACES)))
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make('webgpu')
    try:
        b.goto(d.url + '?theme=gungnir')
        read = set()
        for line, group in zip(PLACES, groups):
            refused, lost, n = [], [], 0
            written_n = len(group)
            group = [p for p in group if p['key'] not in read]
            read |= {p['key'] for p in group}
            for i in range(0, len(group), 40):
                got = vb.longer(b, READ.replace('TEXTS', json.dumps(group[i:i + 40])))
                n += got['n']
                refused += got['refused']
                lost += got['lost']
            check(f'[webgpu] every_program_is_taken: {line}: {written_n} programs, {n} of them not read before, {len(refused)} refused', written_n > 20 and not refused and not lost,
                  [f"{r['what']} ({r['stage']}): {r['why']}" for r in refused[:6]] + lost[:2])
    finally:
        vb.end_cell(b, d)
    done(f'voidgarden_programs.py {vb.engine}')


if __name__ == '__main__':
    main()
