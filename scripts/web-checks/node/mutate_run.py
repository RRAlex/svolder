#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The frame of the node fault runners (mutate_*.sh): each hands it its table on stdin. Not run by
itself. It copies the web dir and the node harnesses to a scratch tree in target/web-checks (the
harnesses import the web dir by a relative path, so they reach the copy), wants the unmutated copy
to pass, then makes one mutation at a time, runs the harnesses until one fails and puts the files
back. A mutation is caught when a harness fails, unless the failure is a syntax error: that one is
BROKEN and counts as not caught. Every `from` text occurs exactly once in its file, or the run stops
(snippets.py finds that without running anything). MUTANT_ONLY=<regex> runs only the mutations whose
name matches. Exit 0 when every mutation is caught, 1 when one is not, 2 when nothing can be said.

  --label TEXT     the words of the last line: `N of M TEXT mutations killed`
  --run GLOB...    the harnesses, names in node/ without .mjs
  --dir DIR        the folder under the web dir that the table's files are named from
  --file NAME      the one file of the `pairs` and `at` forms
  --also PATH...   files of the repo the harnesses read, copied into the scratch tree
  --form FORM      what a line of the table is:
      named   name|file|from|to, as written; lines of one name are one mutation (all its edits)
      filed   file|from|to, read as `read` reads: a backslash takes the next character as it is,
              and one at a line's end joins the next line to it
      pairs   from|to, read the same way
      at      from @@ to; `\\n` in either is a newline"""
import argparse
import glob
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
WEB = os.path.join('bins', 'svolderd', 'web')


def options(args):
    p = argparse.ArgumentParser(prog='mutate_run.py')
    p.add_argument('--label', required=True)
    p.add_argument('--run', nargs='+', required=True)
    p.add_argument('--dir', default='')
    p.add_argument('--file')
    p.add_argument('--also', nargs='+', default=[])
    p.add_argument('--form', choices=('named', 'filed', 'pairs', 'at'), default='named')
    return p.parse_args(args)


def fields(text, count):
    """The lines of `text` split as `IFS='|' read` splits them into `count` names."""
    out, parts, part, chars = [], [], '', iter(text)
    for c in chars:
        if c == '\\':
            follower = next(chars, '')
            part += '' if follower == '\n' else follower
        elif c == '|' and len(parts) < count - 1:
            parts.append(part)
            part = ''
        elif c == '\n':
            out.append(parts + [part])
            parts, part = [], ''
        else:
            part += c
    return out


def mutations(table, opts):
    """`[(name, [(file, from, to), ...]), ...]` of a table, the files named from the web dir."""
    def path(file):
        return os.path.join(opts.dir, file)

    if opts.form == 'named':
        named = {}
        for line in table.splitlines():
            name, file, old, new = line.split('|', 3)
            named.setdefault(name, []).append((path(file), old, new))
        return list(named.items())
    if opts.form == 'filed':
        return [(f'{file}: {old} -> {new}', [(path(file), old, new)])
                for file, old, new in fields(table, 3)]
    if opts.form == 'pairs':
        return [(f'{old} -> {new}', [(path(opts.file), old, new)])
                for old, new in fields(table, 2)]
    out = []
    for line in table.splitlines():
        old, new = (x.replace('\\n', '\n') for x in line.split(' @@ ', 1))
        out.append((' -> '.join(line.split(' @@ ', 1)), [(path(opts.file), old, new)]))
    return out


def runner(script):
    """The mutations of the runner `script` (a mutate_*.sh), read and not run."""
    text = open(script).read()
    command, table = text.split("<<'LIST'\n", 1)
    command = command[command.index('\nexec '):].replace('\\\n', ' ')
    words = shlex.split(command)
    at = next(i for i, word in enumerate(words) if word.endswith('mutate_run.py'))
    return mutations(table.split('\nLIST\n', 1)[0] + '\n', options(words[at + 1:]))


def failure(tree, names):
    """The output of the first harness of `names` that fails on the scratch tree, or None."""
    for name in names:
        r = subprocess.run(['node', os.path.join(tree, 'scripts', 'web-checks', 'node', name)],
                           capture_output=True, text=True, errors='replace')
        if r.returncode:
            return r.stdout + r.stderr
    return None


def scratch(tree, opts):
    node = os.path.join(tree, 'scripts', 'web-checks', 'node')
    os.makedirs(node)
    for harness in glob.glob(os.path.join(HERE, '*.mjs')):
        shutil.copy(harness, node)
    os.symlink(os.path.join(HERE, 'fixtures'), os.path.join(node, 'fixtures'))
    shutil.copytree(os.path.join(ROOT, WEB), os.path.join(tree, WEB))
    for path in opts.also:
        os.makedirs(os.path.join(tree, os.path.dirname(path)), exist_ok=True)
        shutil.copy(os.path.join(ROOT, path), os.path.join(tree, path))
    names = []
    for run in opts.run:
        found = sorted(glob.glob(os.path.join(node, run + '.mjs')))
        if not found:
            print('no harness', run)
            sys.exit(2)
        names += map(os.path.basename, found)
    return names


def main():
    opts = options(sys.argv[1:])
    table = mutations(sys.stdin.read(), opts)
    only = os.environ.get('MUTANT_ONLY')
    if only:
        table = [(name, edits) for name, edits in table if re.search(only, name)]
    base = os.path.join(ROOT, 'target', 'web-checks')
    os.makedirs(base, exist_ok=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    with tempfile.TemporaryDirectory(prefix='mut-node-', dir=base) as tree:
        harnesses = scratch(tree, opts)
        out = failure(tree, harnesses)
        if out is not None:
            print('the unmutated copy fails', *opts.run)
            print(out[-2000:])
            return 2
        killed = 0
        for name, edits in table:
            before = {}
            for file, old, new in edits:
                target = os.path.join(tree, WEB, file)
                text = open(target).read()
                before.setdefault(target, text)
                if text.count(old) != 1:
                    print(f'ANCHOR: {name}: {file}: {text.count(old)} matches of {old!r}')
                    return 2
                open(target, 'w').write(text.replace(old, new))
            out = failure(tree, harnesses)
            for target, text in before.items():
                open(target, 'w').write(text)
            if out is None:
                print(f'SURVIVED: {name}', flush=True)
            elif 'SyntaxError' in out:
                print(f'BROKEN (a syntax error is no kill): {name}', flush=True)
            else:
                killed += 1
                where = re.search(r'[\w-]+\.mjs:\d+|^FAIL.{0,75}', out, re.M)
                print(f'killed:   {name} ({where.group() if where else "?"})', flush=True)
    print(f'{killed} of {len(table)} {opts.label} mutations killed')
    return 0 if killed == len(table) else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
