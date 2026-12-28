#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
# Mutates the theme Ember's drawing of the page's parts (draw/parts.js and draw/meter-arch.js);
# ember-parts.mjs (which holds the drawing to the frozen fixtures/ember-parts.json) must fail each
# time. Deterministic, with no browser and no timing. Run by hand:
# bash scripts/web-checks/node/mutate_ember_parts.sh
# A line is `name|file|from|to`, the file named from the web dir (mutate_run.py says the rules).
exec python3 "$(dirname "$(readlink -f "$0")")/mutate_run.py" --label ember-parts --run ember-parts <<'LIST'
a heading is changed|themes/ember/draw/parts.js|<h2>Volume</h2>|<h2>Level</h2>
the space before Power's word is removed|themes/ember/draw/parts.js|> Power</button>|>Power</button>
an arch's centre is moved by 1|themes/ember/draw/meter-arch.js|fixedEven(100 + r * Math.sin(angle), 2)|fixedEven(101 + r * Math.sin(angle), 2)
the space before a preset's button closes is removed|themes/ember/draw/parts.js|<small>${r.built_in ? 'built in' : 'yours'}</small> </button>|<small>${r.built_in ? 'built in' : 'yours'}</small></button>
the strength's span is renamed|themes/ember/draw/parts.js|<span class="lv" id="loud-strength">|<span class="lvl" id="loud-strength">
the guest's round - and + are left enabled|themes/ember/draw/parts.js|aria-describedby="loud-strength"${off}>${word}</button>|aria-describedby="loud-strength">${word}</button>
the mute's empty fallback is dropped|themes/ember/draw/parts.js|${attr('data-mute', v.mute ?? '')}|${attr('data-mute', v.mute)}
the notes' room is always on|themes/ember/draw/parts.js|<div class="notes${v.room ? ' room' : ''}">|<div class="notes room">
LIST
