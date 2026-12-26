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
            js "draw/html.js", js "draw/parts.js", js "draw/meter-arch.js", js "draw/dial.js",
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
            js "draw/esc.js", js "draw/volume.js", js "draw/word.js", js "draw/tone.js",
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
            js "draw/line.js", js "draw/esc.js", js "place.js", js "presets.js",
            js "lists.js", js "volume-wire.js", js "tone-wire.js", js "playing-wire.js",
            js "draw/word.js", js "draw/volume.js", js "draw/tone.js", js "draw/choices.js",
            js "draw/playing.js", js "draw/shelf.js", js "draw/facts.js", js "controls-wire.js",
            js "presets-wire.js", js "facts-wire.js", js "ask.js", js "slim.js", js "strip-wire.js",
            js "draw/amp.js", js "amp-wire.js", js "device-list.js", js "draw/hop.js",
            js "hops-wire.js", js "draw/player.js", js "draw/computer.js", js "draw/card.js",
            js "card-wire.js", js "driver.js", js "morph.js", js "computer-wire.js", js "shelf-asks.js",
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
            js "draw/road.js", js "ridge.js", js "budget.js", js "draw/esc.js", js "hud.js", js "hud-wire.js", js "draw/hud.js",
            js "draw/volume.js", js "draw/dash.js", js "dash-wire.js", js "dash-fade.js", js "volume-keys.js", js "lists.js",
            js "tune.js", js "tune-wire.js", js "draw/tune.js", js "inert.js", js "eq-key.js",
            js "draw/sheet.js", js "draw/modes.js", js "draw/bands.js", js "draw/presets.js", js "ask.js",
            js "sheet-wire.js", js "bands-wire.js", js "presets-wire.js", js "stats.js", js "debug.js", js "debug-wire.js", js "rest.js",
            js "mood.js", js "look.js", js "embers.js", js "draw/heat.js", js "draw/mood.js",
            js "draw/slots.js", js "draw/controls.js", js "draw/facts.js", js "draw/gauges.js", js "controls-wire.js",
            js "facts-wire.js", js "place.js", js "draw/meters.js",
            js "states.js", js "card-wire.js", js "draw/card.js",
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
            js "hud-wire.js", js "panel-wire.js", js "dash-wire.js", js "states.js", js "words.js",
            js "debug.js", js "debug-wire.js", js "tier-probe.js",
            js "features.js", js "director.js", js "cues.js", js "history.js",
            js "scope.js", js "scope-fixture.js", js "palette.js", js "rng.js", js "pointer.js",
            js "layers/sky.js", js "layers/sky-kinds.js", js "layers/land.js", js "layers/land-cache.js", js "layers/river.js",
            js "layers/land-morph.js", // 0.41.0 3.1 hook
            js "layers/ground-mix.js", // 0.46.0 3.3 hook
            js "layers/land-types.js", // 0.43.0 2.2b hook
            js "layers/flora.js", js "layers/flora-kinds.js", js "layers/water-kinds.js", // 0.43.0 2.1 hook
            js "layers/beacons.js", js "layers/beacon-kinds.js", js "layers/hero.js", js "layers/particles.js",
            js "layers/hero-life.js", // 0.41.0 2.2 hook
            js "layers/centre.js", js "layers/centre-host.js", // 0.44.0 3.1 hook
            js "layers/centre/landbars.js", // 0.44.0 3.2 hook; 0.46.0 1.2 hook (the centre kinds are landbars, ribbon, monolith)
            js "layers/centre/flight-spot.js", js "layers/centre/ribbon.js", js "layers/centre/monolith.js", js "layers/centre/slab-plan.js", // 0.44.0 3.3 hook; 0.46.0 3.6 hook
            js "layers/marks.js", js "layers/marks-plan.js",
            js "layers/river-pulse.js",
            js "layers/light-rig.js", // 0.41.0 4.2 hook
            js "layers/objects.js", js "layers/objects-plan.js",
            js "layers/objects/space.js", js "layers/objects/fire.js", js "layers/objects/flyers.js", // 0.43.0 3.1 hook
            js "layers/objects/art.js", js "layers/objects/film.js", js "layers/objects/lightshow.js",
            js "layers/light-cue.js",
            js "layers/objects/space-physics.js", js "layers/objects/space-draw.js", js "tsl/blackhole.js", // 0.43.0 3.6 hook
            js "layers/post.js",
            js "layers/lens.js", js "tsl/lens.js", js "tsl/lens-plans.js", // 0.41.0 2.4 hook; 0.44.0 1.2 hook
            js "layers/lens-forms.js", js "tsl/lens-forms.js", // 0.46.0 3.1
            js "layers/lens-looks.js", js "tsl/lens-looks.js", // 0.44.0 5.3 hook
            js "tsl/lib.js", js "tsl/sprite.js", js "tsl/post.js",
            js "tsl/drift.js", js "tsl/hits.js", js "tsl/moments.js", // 0.43.0 1.1 hook
            js "vj/state.js", js "vj/categories.js", js "vj/grammar.js", js "vj/surprise.js", js "vj/memory.js",
            js "vj/conductor.js", js "vj/timewarp.js", js "vj/journey.js", // 0.43.0 2.1 hook
            js "vj/cadence.js", // 0.46.0 1.1 hook
            js "vj/slowstart.js", // 0.46.0 5.2 hook
            js "layers/fogwar.js", js "tsl/fogwar.js", // 0.46.0 3.5 hook
            js "layers/bands.js", js "tsl/bands.js", // 0.46.0 3.4 hook
            js "vj/scenes.js", // 0.46.0 2.6 hook
            js "tsl/tunnel.js", // 0.43.0 2.7 hook
            js "worlds/index.js", js "worlds/field.js", js "worlds/sky.js", js "worlds/space.js", js "worlds/underwater.js", js "worlds/tunnel.js", js "worlds/tunnel-sponge.js", js "tsl/sponge.js", // 0.46.0 4.1 hook
            js "worlds/grid.js", js "worlds/mirror.js", js "worlds/data.js", // 0.43.0 2.1 hook
            js "tsl/underwater.js", js "tsl/mirror.js", // 0.43.0 2.6 hook
            js "worlds/looks.js", js "tsl/code-text.js", js "tsl/horizon.js", js "tsl/cover.js", // 0.43.0 L2.3 hook
            js "tsl/crystal.js", // 0.46.0 4.3 hook
            js "layers/journey-cover.js", // 0.43.0 L2.3 hook
            js "layers/cover-lens.js", js "layers/cover-effects.js", js "tsl/cover-lens.js", js "tsl/cover-blend.js", // 0.44.0 1.5 hook, 0.46.0 5.1 hook
            js "layers/atmosphere.js", js "layers/atmosphere-kinds.js", js "tsl/atmosphere.js", // 0.44.0 2.1 hook
            js "layers/veil.js", js "layers/veil-kinds.js", js "tsl/veil.js", // 0.44.0 5.1 hook
            js "layers/flash.js", js "tsl/flash.js", // 0.44.0 5.1 hook
            js "layers/ahead.js",
            js "layers/shafts.js", js "tsl/shafts.js", // 0.46.0 2.5 hook
            js "layers/whipblur.js", js "tsl/whipblur.js", // 0.44.0 5.6 hook
            js "layers/glyph-lens.js", js "tsl/lens-type.js", js "tsl/lens-ascii.js", // 0.44.0 5.2 hook
            js "layers/atmo/storm.js", js "layers/atmo/noir.js", // 0.44.0 2.1 hook
            js "layers/atmo/neonrain.js", js "layers/atmo/blacklight.js", js "tsl/atmo/neonrain.js", js "tsl/atmo/blacklight.js", // 0.44.0 2.3 hook
            js "layers/atmo/snow.js", js "layers/atmo/ash.js", js "layers/atmo/sandstorm.js", // 0.44.0 2.2 hook
            js "layers/atmo/drift.js", js "tsl/atmo/fall.js", js "tsl/atmo/edge.js", // 0.44.0 2.2 hook; 0.46.0 2.4 hook
            js "worlds/fill.js", js "worlds/fill-kit.js", js "worlds/fill/tunnel.js", // 0.44.0 4.1 hook
            js "worlds/tunnel-shape.js", // 0.46.0 4.2 hook
            js "worlds/cave-mouth.js", // 0.44.0 4.3 hook
            js "worlds/fill/sky.js", js "tsl/sky.js", // 0.44.0 4.6 hook
            js "worlds/fill/underwater.js", js "tsl/underwater-fill.js", // 0.44.0 4.8 hook
            js "worlds/fill/grid.js", js "tsl/grid.js", // 0.44.0 4.4 hook
            js "worlds/fill/space.js", js "tsl/space.js", // 0.44.0 4.7 hook
            js "worlds/fill/data.js", js "tsl/data.js", // 0.44.0 4.5 hook
            js "worlds/fill/mirror.js", // 0.44.0 4.9 hook
            js "draw/hud.js", js "draw/panel.js", js "draw/dash.js", js "draw/card.js",
            js "vendor/three.core.js", js "vendor/three.tsl.js", js "vendor/three.webgpu.js",
            js "vendor/SMAANode.js", // 0.46.0 2.3 hook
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
