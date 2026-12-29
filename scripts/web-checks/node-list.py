#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The web gate's node list against the node harnesses on disk: every `node/*.mjs` harness is named
in run-all.sh's `for name in ...` list, and every name of that list is a file. A harness that is
renamed or added without the list fails the gate on a missing file, or never runs, and nothing
says so until the gate is run (over half an hour); this finds it in a second.

`HELPERS` are the `node/*.mjs` files that are no harness: other harnesses import them and they
run no test of their own, so the gate does not list them. Each carries its reason.

It also reads the two `browser_checks=(...)` lists (quick and full): a word after a list's closing
`)` is a command that bash runs with the array as its environment, which leaves the list empty, so it
fails; so does a listed name with no `NAME.py`, and a Void Garden check script (`voidgarden_*.py`, bar `VG_HELPERS`) missing from a list.
`--browser-list quick|full` prints how many names that list holds (exit 1 on any problem); run-all.sh
compares it with the length bash built.

Prints `node-list: N harnesses listed, M problems`, then one line per problem; exits 1 when M is
not 0.
Usage: python3 scripts/web-checks/node-list.py [--self-test]"""
import glob
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HELPERS = {
    'controls-rig': "the stand-in page and the shared cases of the themes' controls harnesses",
    'dom': 'the jsdom page the harnesses that need a DOM share',
    'html-same': 'the HTML comparison ember-parts.mjs holds the drawing to',
    'look-values': "the approved look's numbers, read by the smoke's harnesses",
    'nightdrive-rig': "the core's pieces over a fixture page, for Night drive's harnesses",
    'paper-rig': "the fixture page and the core's computer, for Paper's harnesses",
    'popup-rig': "the core over a fixture page and the daemon's fetch, for the Sound popup's harnesses",
    'tally': 'the case counter of the harnesses',
    'volume-rig': "the core's real store, hand and actions over one volume, for the wires' harness",
    'voidgarden-rig': "the recorded and hand-made frames, for Void Garden's feed harnesses",
}
# voidgarden_*.py files that are no check: the shared helpers and the stills/shots tools.
VG_HELPERS = {'voidgarden_base', 'voidgarden_measure', 'voidgarden_shots', 'voidgarden_readme'}
# The words of a `browser_checks=( ... )` list, and what follows its closing `)` on that line.
BROWSER = re.compile(r'^\s*browser_checks=\((.*?)\)([^\n]*)', re.S | re.M)
# The list is the words between `for name in` and `; do` of the loop that fills `node_entries`.
LIST = re.compile(r'^node_entries=\(\)\nfor name in (.*?); do\n\s*node_entries\+=', re.S | re.M)


def listed(text):
    """The names of run-all.sh's node list, in order, or None when the loop is not found."""
    found = LIST.search(text)
    if not found:
        return None
    return found.group(1).replace('\\\n', ' ').split()


def problems(names, on_disk):
    """One line per harness on disk that is not listed, listed name with no file, name listed
    twice and helper that is listed or gone."""
    out = []
    if names is None:
        return ["run-all.sh: the `for name in ...; do` loop that fills node_entries was not found"]
    for name in sorted(set(names)):
        if names.count(name) > 1:
            out.append(f'{name}: listed {names.count(name)} times in run-all.sh')
        if name in HELPERS:
            out.append(f'{name}: listed in run-all.sh, but it is a helper ({HELPERS[name]})')
        elif name not in on_disk:
            out.append(f'{name}: listed in run-all.sh, but node/{name}.mjs does not exist')
    for name in sorted(on_disk):
        if name not in names and name not in HELPERS:
            out.append(f'{name}: node/{name}.mjs is not in run-all.sh, so the gate never runs it '
                       '(a helper is named in HELPERS of node-list.py, with its reason)')
    for name in sorted(HELPERS):
        if name not in on_disk:
            out.append(f'{name}: named a helper in node-list.py, but node/{name}.mjs does not exist')
    return out


def browser_problems(text, scripts):
    """(lists, problems): the names of the quick and the full browser list, and one line per fault.
    `scripts` is the set of check script names on disk (no .py)."""
    found = BROWSER.findall(text)
    if len(found) != 2:
        return [], [f'run-all.sh: expected 2 browser_checks=(...) lists, found {len(found)}']
    lists, out = [], []
    for which, (body, tail) in zip(('quick', 'full'), found):
        names = body.replace('\\\n', ' ').split()
        lists.append(names)
        tail = tail.split('#')[0].strip()
        if tail:
            out.append(f'{which} list: `{tail}` follows the closing `)`: bash runs it as a command '
                       'with the array as its environment, and the list comes out empty')
        for name in sorted(set(names)):
            if names.count(name) > 1:
                out.append(f'{which} list: {name} listed {names.count(name)} times')
            if name not in scripts:
                out.append(f'{which} list: {name}.py does not exist')
        for name in sorted(scripts):
            if name.startswith('voidgarden_') and name not in VG_HELPERS and name not in names:
                out.append(f'{which} list: {name}.py is not listed, so the gate never runs it '
                           '(a helper is named in VG_HELPERS of node-list.py)')
    return lists, out


def self_test():
    loop = 'node_entries=()\nfor name in a b \\\n    c; do\n    node_entries+=("x")\ndone\n'
    disk = {'a', 'b', 'c'} | set(HELPERS)
    cases = [
        ('the list is read across a continued line', listed(loop) == ['a', 'b', 'c']),
        ('a list that matches the files passes', problems(['a', 'b', 'c'], disk) == []),
        ('a listed name with no file fails', len(problems(['a', 'b', 'c', 'gone'], disk)) == 1),
        ('a harness that is not listed fails', len(problems(['a', 'b'], disk)) == 1),
        ('a name listed twice fails', len(problems(['a', 'b', 'b', 'c'], disk)) == 1),
        ('a listed helper fails', len(problems(['a', 'b', 'c', 'dom'], disk)) == 1),
        ('a helper that is gone fails', len(problems(['a', 'b', 'c'], disk - {'dom'})) == 1),
        ('a run-all.sh without the loop fails', len(problems(listed('nothing'), disk)) == 1),
    ]
    good = 'x\nif q; then\n    browser_checks=(a \\\n    voidgarden_b)\nelse\n    browser_checks=(a voidgarden_b)  # c\nfi\n'
    disk = {'a', 'voidgarden_b', 'voidgarden_base'}
    misplaced = good.replace('voidgarden_b)\nelse', 'voidgarden_b) voidgarden_b\nelse')
    cases += [
        ('two browser lists that match pass', browser_problems(good, disk)[1] == []),
        ('a word after the closing paren fails', len(browser_problems(misplaced, disk)[1]) == 1),
        ('a listed name with no script fails', len(browser_problems(good + good, disk)[1]) == 1),
        ('a voidgarden script left out fails',
         len(browser_problems(good, disk | {'voidgarden_c'})[1]) == 2),
        ('a missing list fails', len(browser_problems('nothing', disk)[1]) == 1),
        ('the counts are the names', [len(x) for x in browser_problems(good, disk)[0]] == [2, 2]),
    ]
    bad = [name for name, ok in cases if not ok]
    for name in bad:
        print(f'node-list self-test FAILED: {name}')
    print(f'node-list self-test: {len(cases)} cases, {len(bad)} failed')
    return 1 if bad else 0


def main():
    if '--self-test' in sys.argv[1:]:
        return self_test()
    text = open(os.path.join(HERE, 'run-all.sh')).read()
    scripts = {os.path.basename(p)[:-3] for p in glob.glob(os.path.join(HERE, '*.py'))}
    lists, bfound = browser_problems(text, scripts)
    if '--browser-list' in sys.argv[1:]:
        which = sys.argv[sys.argv.index('--browser-list') + 1]
        for line in bfound:
            print(line)
        if bfound or len(lists) != 2:
            return 1
        print(len(lists[0 if which == 'quick' else 1]))
        return 0
    names = listed(text)
    on_disk = {os.path.basename(p)[:-4] for p in glob.glob(os.path.join(HERE, 'node', '*.mjs'))}
    found = problems(names, on_disk) + bfound
    print(f'node-list: {len(names or [])} harnesses and {len(lists[1]) if lists else 0} browser '
          f'checks listed, {len(found)} problems')
    for line in found:
        print(f'  {line}')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
