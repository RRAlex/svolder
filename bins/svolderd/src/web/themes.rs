// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The themes the page can wear: each one's name and blurb, the module that draws it, its styles,
//! the scripts and meta tags it needs in the page's head and the files it brings. A theme is one folder under
//! `bins/svolderd/web/themes/` and one entry in [`THEMES`]; the frame, the core and the picker
//! know a theme by this list only.

use hyper::HeaderMap;
use hyper::header;

use super::api::embed;
use super::assets::{Entry, web_bytes};

/// One theme.
pub(crate) struct Theme {
    /// Its id: the folder's name, and what `data-theme` and the choice's cookie say.
    pub(crate) id: &'static str,
    /// Its name for a person.
    pub(crate) label: &'static str,
    /// A few words on what it is like.
    pub(crate) blurb: &'static str,
    /// The module that registers it, as a request names it under `assets/`.
    pub(crate) module: &'static str,
    /// Its style sheets, as requests name them under `assets/`.
    pub(crate) styles: &'static [&'static str],
    /// The scripts it needs in the page's head before its module runs, as requests name them
    /// under `assets/`, in order (plain scripts of the page's own origin, never inline).
    pub(crate) scripts: &'static [&'static str],
    /// The meta tags it reads before its module runs: `(name, content)`, put in the head before
    /// its scripts.
    pub(crate) metas: &'static [(&'static str, &'static str)],
    /// The `color-scheme` of its page: `dark`, `light` or `light dark`.
    pub(crate) color_scheme: &'static str,
    /// The `theme-color` of the page: the browser's own chrome.
    pub(crate) theme_color: &'static str,
    /// The `theme-color` for its dark scheme, when that differs from `theme_color`.
    pub(crate) theme_color_dark: Option<&'static str>,
    /// The schemes it has: `dark`, `light`, or both.
    pub(crate) schemes: &'static [&'static str],
    /// Its files, by the name a request asks for.
    pub(crate) files: &'static [Entry],
}

impl Theme {
    /// The browser colour for a painted scheme: the dark one for `dark` when the theme has one,
    /// else its `theme_color`.
    pub(crate) fn colour_for(&self, scheme: Option<&str>) -> &'static str {
        match (scheme, self.theme_color_dark) {
            (Some("dark"), Some(dark)) => dark,
            _ => self.theme_color,
        }
    }
}

/// The files of a theme, in the folder `$id`: `js "a.js"` and `css "a.css"` name one each.
macro_rules! theme_files {
    ($id:literal: $($kind:ident $name:literal),* $(,)?) => {
        &[$((
            concat!("themes/", $id, "/", $name),
            theme_files!(@mime $kind),
            web_bytes!(concat!("themes/", $id, "/", $name)),
        )),*]
    };
    (@mime js) => { "text/javascript; charset=utf-8" };
    (@mime css) => { "text/css; charset=utf-8" };
}

/// A theme of the folder `$id`: its module is `<id>.js`.
macro_rules! theme {
    (
        id: $id:literal, label: $label:literal, blurb: $blurb:literal,
        styles: [$($style:literal),*], color_scheme: $color_scheme:literal,
        theme_color: $theme_color:literal, theme_color_dark: $theme_color_dark:expr,
        schemes: [$($scheme:literal),*],
        scripts: [$($script:literal),*], metas: [$(($meta:literal, $content:literal)),*],
        files: [$($kind:ident $name:literal),* $(,)?]
    ) => {
        Theme {
            id: $id,
            label: $label,
            blurb: $blurb,
            module: concat!("themes/", $id, "/", $id, ".js"),
            styles: &[$(concat!("themes/", $id, "/", $style)),*],
            scripts: &[$(concat!("themes/", $id, "/", $script)),*],
            metas: &[$(($meta, $content)),*],
            color_scheme: $color_scheme,
            theme_color: $theme_color,
            theme_color_dark: $theme_color_dark,
            schemes: &[$($scheme),*],
            files: theme_files!($id: $($kind $name),*),
        }
    };
}

/// Every theme the page ships, the first the one the page falls back to.
pub(crate) static THEMES: &[Theme] = &[
    theme! {
        id: "ember",
        label: "Ember",
        blurb: "warm, smoke and glow",
        styles: ["style.css"],
        color_scheme: "dark",
        theme_color: "#0f0d0b",
        theme_color_dark: None,
        schemes: ["dark"],
        scripts: ["htmx.min.js", "viz-pref.js"],
        metas: [(
            "htmx-config",
            r#"{"includeIndicatorStyles":false,"allowEval":false,"allowScriptTags":false,"selfRequestsOnly":true,"historyEnabled":false}"#
        )],
        files: [
            css "style.css",
            js "ember.js", js "preview.js", js "live.js", js "press.js", js "bind.js", js "order.js",
            js "sections.js", js "arrange.js", js "driver.js",
            js "htmx.min.js", js "viz-pref.js",
            js "knob.js", js "slider.js", js "level-write.js", js "meters.js", js "keep.js",
            js "keys.js", js "key-table.js", js "facts.js",
            js "playing.js", js "strip.js", js "tone-editor.js", js "tone-graph.js",
            js "tone-motion.js", js "visualizer.js", js "viz-colour.js",
            js "effects.js", js "smoke.js", js "smoke-model.js", js "smoke-director.js",
            js "smoke-engine.js", js "smoke-notes.js",
            js "draw/parts.js", js "draw/meter-arch.js", js "draw/dial.js",
            js "draw/curve.js", js "draw/screen.js", js "draw/shell.js",
            js "computer.js", js "computer-page.js", js "computer-steps.js", js "draw/computer.js"
        ]
    },
    theme! {
        id: "paper",
        label: "Paper",
        blurb: "light, ink and notes",
        styles: ["style.css"],
        color_scheme: "light dark",
        theme_color: "#f3efe6",
        theme_color_dark: Some("#1e1f22"),
        schemes: ["light", "dark"],
        scripts: [],
        metas: [],
        files: [
            css "style.css",
            js "paper.js", js "key-table.js", js "preview.js", js "words.js", js "live.js",
            js "place.js",
            js "ruler.js", js "volume-wire.js", js "draw/sheet.js",
            js "draw/volume.js", js "draw/word.js", js "draw/tone.js",
            js "graph.js", js "lists.js", js "tone-wire.js", js "draw/controls.js",
            js "draw/presets.js", js "ask.js", js "controls-wire.js", js "presets-wire.js",
            js "draw/playing.js", js "draw/amp.js", js "draw/device.js", js "device-wire.js",
            js "changes.js", js "notes.js", js "draw/notes.js", js "marks.js",
            js "draw/side.js", js "draw/computer.js", js "computer-wire.js",
            js "driver.js"
        ]
    },
    theme! {
        id: "signal",
        label: "Signal",
        blurb: "the line the sound takes",
        styles: ["style.css"],
        color_scheme: "dark",
        theme_color: "#08121f",
        theme_color_dark: None,
        schemes: ["dark"],
        scripts: [],
        metas: [],
        files: [
            css "style.css",
            js "signal.js", js "key-table.js", js "preview.js", js "words.js", js "live.js",
            js "line.js",
            js "draw/line.js", js "place.js",
            js "lists.js", js "volume-wire.js", js "tone-wire.js", js "playing-wire.js",
            js "draw/word.js", js "draw/volume.js", js "draw/tone.js", js "draw/choices.js",
            js "draw/playing.js", js "draw/shelf.js", js "draw/facts.js", js "controls-wire.js",
            js "presets-wire.js", js "facts-wire.js", js "ask.js", js "slim.js", js "strip-wire.js",
            js "draw/amp.js", js "amp-wire.js", js "device-list.js", js "draw/hop.js",
            js "hops-wire.js", js "draw/player.js", js "draw/computer.js", js "draw/card.js",
            js "driver.js", js "morph.js", js "computer-wire.js",
            js "draw/vu.js", js "draw/spectrum.js", js "vu-wire.js", js "palette.js"
        ]
    },
    theme! {
        id: "nightdrive",
        label: "Night drive",
        blurb: "an outrun road that moves with the music",
        styles: ["style.css"],
        color_scheme: "dark",
        theme_color: "#0a0018",
        theme_color_dark: None,
        schemes: ["dark"],
        scripts: [],
        metas: [],
        files: [
            css "style.css",
            js "nightdrive.js", js "key-table.js", js "preview.js", js "words.js", js "camera.js",
            js "axis.js",
            js "music.js", js "floor.js", js "live.js", js "scene-wire.js", js "driver.js",
            js "sky.js", js "motion.js", js "draw/palette.js", js "draw/sky.js", js "draw/events.js",
            js "draw/road.js", js "ridge.js", js "budget.js", js "hud.js", js "hud-wire.js", js "draw/hud.js",
            js "draw/volume.js", js "draw/dash.js", js "dash-wire.js", js "dash-fade.js", js "volume-keys.js", js "lists.js",
            js "tune.js", js "tune-wire.js", js "draw/tune.js", js "eq-key.js",
            js "draw/sheet.js", js "draw/modes.js", js "draw/bands.js", js "draw/presets.js", js "ask.js",
            js "sheet-wire.js", js "bands-wire.js", js "presets-wire.js", js "stats.js", js "debug.js", js "debug-wire.js", js "rest.js",
            js "mood.js", js "look.js", js "embers.js", js "draw/heat.js", js "draw/mood.js",
            js "draw/slots.js", js "draw/controls.js", js "draw/facts.js", js "draw/gauges.js", js "controls-wire.js",
            js "facts-wire.js", js "place.js", js "draw/meters.js",
            js "states.js", js "card-wire.js",
            js "points-wire.js"
        ]
    },
    theme! {
        id: "voidgarden",
        label: "Void Garden",
        blurb: "a night garden that grows with the music",
        styles: ["style.css"],
        color_scheme: "dark",
        theme_color: "#030406",
        theme_color_dark: None,
        schemes: ["dark"],
        scripts: [],
        metas: [],
        files: [
            css "style.css",
            js "voidgarden.js", js "key-table.js", js "preview.js", js "driver.js", js "gpu.js",
            js "scene-wire.js", js "layers.js", js "budget.js", js "motion.js", js "hud.js",
            js "hud-wire.js", js "hud-canvas.js", js "panel-wire.js", js "dash-wire.js", js "states.js", js "seen.js", js "words.js",
            js "debug.js", js "debug-wire.js", js "tier-probe.js",
            js "by-ear.js", js "flight-drive.js",
            js "flight-gait.js",
            js "flight-acro.js",
            js "flight-roll.js",
            js "features.js", js "director.js", js "scene-pick.js", js "cues.js", js "history.js",
            js "scope.js", js "scope-fixture.js", js "palette.js", js "wave.js", js "rng.js", js "num.js", js "shapes.js", js "backdrop.js", js "address.js", js "pointer.js",
            js "colour-sets.js", js "tones.js",
            js "layers/sky.js", js "layers/sky-kinds.js", js "layers/land.js", js "layers/land-cache.js", js "layers/river.js", js "layers/riders.js",
            js "layers/land-morph.js",
            js "layers/unseen.js",
            js "layers/ground-mix.js",
            js "layers/melt-plan.js",
            js "layers/melt.js",
            js "vj/zoom.js", js "layers/zoom.js", js "tsl/zoom.js",
            js "layers/cover-land-plan.js", js "layers/cover-land-flight.js", js "layers/cover-land.js",
            js "tsl/cover-land.js", js "tsl/cover-land-life.js",
            js "tsl/melt.js",
            js "layers/cover-lights-plan.js", js "layers/cover-lights.js", js "layers/stand-lights.js", js "layers/arc.js", js "tsl/cover-lights.js",
            js "layers/cover-glass-plan.js", js "tsl/cover-glass.js", js "tsl/cover-glow.js",
            js "layers/land-types.js",
            js "layers/flora.js", js "layers/flora-kinds.js", js "layers/water-kinds.js",
            js "layers/beacons.js", js "layers/beacon-kinds.js", js "layers/hero.js", js "layers/particles.js",
            js "layers/hero-life.js",
            js "layers/centre.js", js "layers/centre-host.js",
            js "layers/centre/landbars.js", // the centre kinds are landbars, ribbon, monolith
            js "layers/centre/flight-spot.js", js "layers/centre/ribbon.js", js "layers/centre/monolith.js", js "layers/centre/slab-plan.js",
            js "layers/centre/slab-shape.js", js "layers/centre/slab-dance.js",
            js "layers/centre/music.js", js "layers/centre/voices.js", js "layers/centre/ribbon-shape.js", js "layers/centre/ribbon-dance.js",
            js "layers/centre/shell.js", js "layers/centre/shell-dance.js",
            js "layers/marks.js", js "layers/marks-plan.js",
            js "layers/river-pulse.js",
            js "layers/light-rig.js",
            js "layers/objects.js", js "layers/objects-plan.js",
            js "layers/objects/space.js", js "layers/objects/fire.js", js "layers/objects/flyers.js",
            js "layers/objects/art.js", js "layers/objects/film.js", js "layers/objects/lightshow.js", js "layers/objects/pump.js",
            js "layers/light-cue.js",
            js "layers/objects/space-physics.js", js "layers/objects/space-draw.js", js "tsl/blackhole.js",
            js "layers/post.js", js "tsl/contrast.js",
            js "layers/lens.js", js "tsl/lens.js", js "tsl/lens-plans.js",
            js "layers/lens-forms.js", js "tsl/lens-forms.js",
            js "layers/lens-looks.js", js "tsl/lens-looks.js",
            js "layers/lens-print.js", js "tsl/lens-print.js",
            js "layers/lens-mosaic.js", js "tsl/lens-mosaic.js",
            js "layers/lens-panes.js", js "tsl/lens-panes.js",
            js "tsl/lib.js", js "tsl/quads.js", js "tsl/held.js", js "tsl/sprite.js", js "tsl/post.js",
            js "tsl/drift.js", js "tsl/hits.js", js "tsl/moments.js",
            js "vj/state.js", js "vj/categories.js", js "vj/grammar.js", js "vj/surprise.js", js "vj/memory.js", js "vj/songs.js",
            js "vj/conductor.js", js "vj/one-colour.js", js "vj/timewarp.js", js "vj/journey.js",
            js "vj/cadence.js",
            js "vj/drop-room.js",
            js "vj/way-out.js", js "tsl/way-out.js", js "tsl/cloud-sheet.js",
            js "layers/outside.js", js "tsl/outside.js", js "layers/atmo/ahead.js",
            js "vj/rhythm.js", js "vj/downbeat.js", js "layers/lens-rhythm.js", js "layers/objects-rhythm.js",
            js "vj/slowstart.js",
            js "layers/fogwar.js", js "tsl/fogwar.js",
            js "layers/bands.js", js "tsl/bands.js",
            js "vj/scenes.js",
            js "vj/patch.js", js "vj/patch-view.js", js "vj/harmony.js", js "vj/song.js",
            js "vj/pattern.js", js "vj/pattern-when.js", js "vj/ball-or-wheel.js", js "tsl/pattern.js", js "tsl/pattern-things.js", // (one short loop of the song that everything in the picture plays)
            js "layers/drops.js", js "layers/drops-plan.js", js "layers/drops-colours.js", js "tsl/drops.js", // (its wheel of drops round the centre piece)
            js "tsl/tunnel.js",
            js "worlds/index.js", js "worlds/field.js", js "worlds/sky.js", js "worlds/space.js", js "worlds/underwater.js", js "worlds/tunnel.js", js "worlds/tunnel-sponge.js", js "tsl/sponge.js",
            js "worlds/grid.js", js "worlds/mirror.js", js "worlds/data.js",
            js "tsl/underwater.js", js "tsl/mirror.js",
            js "worlds/looks.js", js "worlds/stance.js", js "tsl/code-text.js", js "tsl/horizon.js", js "tsl/cover.js", js "tsl/windows.js",
            js "tsl/crystal.js",
            js "layers/journey-cover.js",
            js "layers/ink.js", js "layers/ink-plan.js", js "tsl/ink.js",
            js "layers/cover-lens.js", js "layers/cover-effects.js", js "tsl/cover-lens.js", js "tsl/cover-blend.js",
            js "layers/atmosphere.js", js "layers/atmosphere-kinds.js", js "tsl/atmosphere.js",
            js "layers/veil.js", js "layers/veil-kinds.js", js "tsl/veil.js",
            js "layers/city.js", js "layers/city-plan.js", js "tsl/city.js",
            js "layers/fold.js", js "layers/fold-plan.js", js "tsl/fold.js",
            js "layers/flash.js", js "tsl/flash.js",
            js "tsl/seam.js",
            js "layers/ahead.js",
            js "layers/shafts.js", js "tsl/shafts.js",
            js "tsl/upright.js",
            js "layers/liquid.js", js "layers/liquid-kinds.js", js "tsl/liquid.js",
            js "layers/whipblur.js", js "tsl/whipblur.js",
            js "layers/glyph-lens.js", js "tsl/lens-type.js", js "tsl/lens-ascii.js",
            js "layers/atmo/storm.js", js "layers/atmo/noir.js",
            js "layers/atmo/neonrain.js", js "layers/atmo/blacklight.js", js "tsl/atmo/neonrain.js", js "tsl/atmo/blacklight.js",
            js "layers/atmo/snow.js", js "layers/atmo/ash.js", js "layers/atmo/sandstorm.js", js "layers/atmo/lanterns.js", js "layers/atmo/birds.js",
            js "layers/atmo/drift.js", js "tsl/atmo/fall.js", js "tsl/atmo/edge.js",
            js "worlds/fill.js", js "worlds/fill-kit.js", js "worlds/fill/tunnel.js", js "worlds/fill/tunnel-books.js", js "worlds/fill/tunnel-bodies.js", js "worlds/fill/tunnel-end.js", js "worlds/fill/tunnel-music.js", js "tsl/tunnel-bodies.js", js "tsl/tunnel-ends.js",
            js "worlds/tunnel-shape.js", js "worlds/tunnel-row.js", js "tsl/tunnel-row.js", js "tsl/tunnel-walls.js", js "tsl/tunnel-jets.js",
            js "worlds/cave-mouth.js",
            js "crystals.js",
            js "worlds/fill/sky.js", js "tsl/sky.js",
            js "worlds/fill/underwater.js", js "tsl/underwater-fill.js",
            js "worlds/fill/grid.js", js "tsl/grid.js",
            js "worlds/fill/space.js", js "tsl/space.js",
            js "worlds/fill/data.js", js "tsl/data.js",
            js "worlds/fill/mirror.js",
            js "proto/places.js", js "vj/turns.js", // the drawn places of a set, the turns of the big shows
            js "proto/index.js", js "proto/kit.js", js "proto/noise.js", js "proto/world.js", js "proto/score.js", js "proto/act-row.js", js "proto/figures.js", // (the drawn lands)
            js "proto/forms.js", js "proto/mood.js", js "proto/guests.js",
            js "proto/mix.js", js "proto/meets.js", js "proto/mix-stand.js", js "proto/grooves-fire.js", js "proto/mix-noir.js", js "tsl/mix-noir.js", // (what of the rest of the show meets a drawn place)
            js "proto/waves.js", js "proto/pipes.js", js "proto/grooves.js", js "proto/garden.js",
            js "proto/pipes-forms.js", js "proto/pipes-play.js", js "proto/grooves-forms.js", js "proto/grooves-play.js", js "proto/grooves-bodies.js", js "proto/finish.js",
            js "proto/garden-plan.js", js "proto/garden-grass.js", js "proto/garden-caps.js", js "proto/garden-pond.js", js "proto/garden-winter.js", js "proto/garden-play.js", js "proto/garden-seeds.js", js "proto/swarm.js", // the builds of the garden and what it plays
            js "proto/clouds.js", js "proto/whirl.js", js "proto/stairs.js", js "proto/arches.js",
            js "proto/whirl-forms.js", js "proto/whirl-bodies.js", js "proto/waves-forms.js", js "proto/waves-bodies.js", // the builds of the whirlpool and the waves
            js "proto/arches-plan.js", js "proto/arches-play.js", js "proto/clouds-plan.js", js "proto/clouds-play.js", js "proto/clouds-heaps.js", js "proto/shades.js", // the builds of two lands
            js "proto/arc-parts.js", js "proto/arc-known.js", js "proto/arc-plan.js", js "proto/arc-tune.js", js "proto/arc-ground.js", js "proto/arc-build.js", js "proto/arc-pieces.js", js "proto/arc-ball.js", js "proto/arc-ball-draw.js", js "proto/arc-threads.js", // what a song puts on top of the scene
            js "proto/lights.js", js "proto/lights-forms.js", js "proto/lights-pick.js", js "proto/lights-live.js", js "proto/lights-places.js", js "proto/lights-host.js", js "proto/lights-beat.js", js "proto/lights-open.js", js "proto/lights-answer.js", // the light that stands in the drawn places
            js "proto/kinds.js", js "proto/kind-world.js", js "proto/kind-kit.js", js "proto/kind-sea2.js", js "proto/kind-instrument.js",
            js "proto/sea-forms.js", js "proto/sea-kelp.js", js "proto/sea-canyon.js", js "proto/sea-deep.js", js "proto/sea-play.js", // the forms of the sea and what it plays
            js "proto/kind-cave.js", js "proto/kind-library.js", js "proto/library-pages.js", js "proto/loose-plan.js", js "proto/loose.js", js "proto/library-forms.js", js "proto/cave-forms.js", js "proto/acts.js", js "proto/lute-play.js", js "proto/meeting.js", js "proto/roles.js", js "proto/lute-forms.js", js "proto/lute-viol.js", js "proto/lute-wires.js", js "proto/cave-play.js", js "proto/stairs-play.js", js "proto/stairs-forms.js", js "proto/stairs-bodies.js", js "proto/kind-machine.js", js "proto/tower-forms.js", js "proto/tower-acts.js", js "proto/tower-hall.js", js "proto/tower-orrery.js", js "proto/tower-bells.js", js "proto/tower-apart.js",
            js "draw/hud.js", js "draw/panel.js", js "draw/dash.js",
            js "vendor/three.core.js", js "vendor/three.tsl.js", js "vendor/three.webgpu.js",
            js "vendor/SMAANode.js",
        ]
    },
];

/// A theme that exists only in the tests: it lets a test see the choice go to a theme the page does
/// not ship.
#[cfg(test)]
static TEST_THEMES: &[Theme] = &[Theme {
    id: "probe",
    label: "Probe",
    blurb: "a theme the tests have",
    module: "themes/probe/probe.js",
    styles: &[],
    scripts: &[],
    metas: &[],
    color_scheme: "light dark",
    theme_color: "#ffffff",
    theme_color_dark: Some("#000000"),
    schemes: &["light", "dark"],
    files: &[],
}];

/// The themes `chosen` may name: the ones the page ships (and, in the tests, the test theme).
fn named() -> impl Iterator<Item = &'static Theme> {
    #[cfg(test)]
    let more = TEST_THEMES.iter();
    #[cfg(not(test))]
    let more = [].iter();
    THEMES.iter().chain(more)
}

/// The theme `id`, if the page ships it.
pub(crate) fn theme(id: &str) -> Option<&'static Theme> {
    named().find(|theme| theme.id == id)
}

/// The cookie the page keeps the browser's choice in: `<id>`, or `<id>.light` / `<id>.dark`.
const CHOICE_COOKIE: &str = "svolder_theme";

/// The theme and scheme named by a choice's text, `<id>` or `<id>.<scheme>`: the theme only if the
/// page ships it, the scheme only if that theme has it and has more than one.
fn parse_choice(text: &str) -> Option<(&'static Theme, Option<&'static str>)> {
    let (id, scheme) = text
        .split_once('.')
        .map_or((text, None), |(id, scheme)| (id, Some(scheme)));
    let theme = theme(id)?;
    let scheme = scheme
        .filter(|_| theme.schemes.len() > 1)
        .and_then(|scheme| theme.schemes.iter().find(|have| **have == scheme).copied());
    Some((theme, scheme))
}

/// The theme and scheme a request chooses: `?theme=` when it names a shipped theme, else the
/// cookie's choice, else the first theme (a name nobody ships is passed over); a scheme only for a
/// theme that has more than one, and the scheme the cookie holds for the same theme when the
/// address names none.
pub(crate) fn chosen(
    headers: &HeaderMap,
    query: Option<&str>,
) -> (&'static Theme, Option<&'static str>) {
    let cookie = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|cookies| cookies.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(name, _)| *name == CHOICE_COOKIE)
        .and_then(|(_, value)| parse_choice(value));
    let Some((theme, scheme)) = query.and_then(parse_choice) else {
        return cookie.unwrap_or((&THEMES[0], None));
    };
    let kept = cookie.filter(|(held, _)| std::ptr::eq(*held, theme));
    (
        theme,
        scheme.or_else(|| kept.and_then(|(_, scheme)| scheme)),
    )
}

/// The themes as the page's data block lists them: `[{"id","label","blurb","module","styles",
/// "scripts","metas":[{"name","content"}],"color_scheme","theme_color","theme_color_dark",
/// "schemes"}]`, in a form that cannot close the `<script>` it sits in.
pub(crate) fn list_json() -> String {
    let list: Vec<_> = THEMES
        .iter()
        .map(|theme| {
            serde_json::json!({
                "id": theme.id,
                "label": theme.label,
                "blurb": theme.blurb,
                "module": theme.module,
                "styles": theme.styles,
                "scripts": theme.scripts,
                "metas": theme.metas.iter()
                    .map(|(name, content)| serde_json::json!({"name": name, "content": content}))
                    .collect::<Vec<_>>(),
                "color_scheme": theme.color_scheme,
                "theme_color": theme.theme_color,
                "theme_color_dark": theme.theme_color_dark,
                "schemes": theme.schemes,
            })
        })
        .collect();
    embed(&list)
}

#[cfg(test)]
mod tests;
