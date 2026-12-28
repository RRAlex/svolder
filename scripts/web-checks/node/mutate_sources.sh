#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
# Mutates smoke-model.js; sources.mjs must fail each time. Run by hand, slow:
# bash scripts/web-checks/node/mutate_sources.sh
# A line is `from|to` (mutate_run.py says the rules).
exec python3 "$(dirname "$(readlink -f "$0")")/mutate_run.py" --label source --dir themes/ember --file smoke-model.js \
    --form pairs --run sources <<'LIST'
Math.min((dist / dt / shortSide) * TUNING.pointerPush, TUNING.maxPush)|\
(dist / dt / shortSide) * TUNING.pointerPush
(dist / dt / shortSide) * TUNING.pointerPush|(dist / shortSide) * TUNING.pointerPush
dx / dist) * push, fy: (dy / dist) * push, dye }|dy / dist) * push, fy: (dy / dist) * push, dye }
(dy / dist) * push, dye }|(-dy / dist) * push, dye }
const dye = pressed ?|const dye = true ?
(dist / shortSide) * TUNING.pointerDyePerSide|(dist / dt / shortSide) * TUNING.pointerDyePerSide
TUNING.pointerDyeMax) : 0|1e9) : 0
if (!(dt > 0 && shortSide > 0 && Number.isFinite(dist))) return { fx|if (!(shortSide > 0 && Number.isFinite(dist))) return { fx
-135 + 270 * unit(at)|-135 + 270 * at
x + radius * Math.sin(a), y: y - radius * Math.cos(a)|\
x + radius * Math.cos(a), y: y - radius * Math.sin(a)
tx: Math.cos(a), ty: Math.sin(a)|tx: -Math.cos(a), ty: Math.sin(a)
tx: Math.cos(a), ty: Math.sin(a)|tx: Math.sin(a), ty: Math.cos(a)
unit(size / TUNING.puffFullSize)|(size / TUNING.puffFullSize)
TUNING.puffFloor + (1 - TUNING.puffFloor) * unit(level)|1
(direction > 0 ? 1 : direction < 0 ? -1 : 0)|1
dye = TUNING.puffDye * share|dye = TUNING.puffDye
TUNING.meterDrift * f + (f > 0 && f >= red|TUNING.meterDrift * f + (f > 0 && f > red
f >= red ? TUNING.meterRedKick : 0|f >= red ? 0 : 0
dye: TUNING.meterDye * f,|dye: TUNING.meterDye,
if (!previous \|\| !next) return null;|if (!next) return null;
raw === before) return null|raw === before + 1000) return null
raw > before ? 1 : -1|raw > before ? -1 : 1
Math.abs(raw - before) / (hi - lo)|Math.abs(raw - before)
Number.isFinite(before) && Number.isFinite(raw) && hi > lo|Number.isFinite(raw) && hi > lo
y: 1 - point.y / size[1]|y: point.y / size[1]
LIST
