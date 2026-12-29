// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's files: embedded in the binary with their type and an ETag of their bytes, or,
//! with `SVOLDER_WEB_ASSETS=<dir>` (a developer's switch), read from that directory on every
//! request. Only the names listed here are ever served, whatever the request asks for.
//!
//! An embedded file is kept the way `build.rs` stored it: a tag byte, then the file itself (`0`)
//! or its gzip (`1`). The router sends the gzip as it is to a client that accepts it and
//! [`Asset::into_plain`] unpacks it for one that does not.

use std::borrow::Cow;
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex, PoisonError};

use super::themes::THEMES;

/// One file as it is served.
#[derive(Debug, Clone)]
pub(crate) struct Asset {
    /// Its bytes: the file itself, or its gzip when `gzipped`.
    pub(crate) bytes: Cow<'static, [u8]>,
    /// Whether `bytes` is a gzip stream of the file.
    pub(crate) gzipped: bool,
    /// Its `Content-Type`.
    pub(crate) mime: &'static str,
    /// Its `ETag`, quoted: the first 8 bytes of the SHA-256 of the bytes as stored (the gzip
    /// when there is one). It names the file as sent unpacked; see [`Asset::etag_sent`].
    pub(crate) etag: String,
}

impl Asset {
    /// The `ETag` of the variant sent: `etag` for the file itself, the same with `-gz` for its
    /// gzip, so two byte representations never share a strong tag.
    pub(crate) fn etag_sent(&self, packed: bool) -> String {
        match packed {
            true => format!("{}-gz\"", self.etag.trim_end_matches('"')),
            false => self.etag.clone(),
        }
    }

    /// The file itself, unpacked when it is stored as gzip. An embedded file is unpacked once and
    /// kept, so a request costs nothing more however often it is asked.
    pub(crate) fn into_plain(self) -> Cow<'static, [u8]> {
        if !self.gzipped {
            return self.bytes;
        }
        match self.bytes {
            Cow::Borrowed(packed) => Cow::Borrowed(unpacked_once(packed)),
            Cow::Owned(packed) => Cow::Owned(unpacked(&packed)),
        }
    }
}

/// The file in the gzip stream `packed`.
fn unpacked(packed: &[u8]) -> Vec<u8> {
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(packed)
        .read_to_end(&mut plain)
        .expect("a stored gzip is whole");
    plain
}

/// The unpacked form of the embedded file stored as `packed`, made on the first call and kept
/// for the life of the process: at most one for each embedded file.
fn unpacked_once(packed: &'static [u8]) -> &'static [u8] {
    static KEPT: LazyLock<Mutex<HashMap<usize, &'static [u8]>>> = LazyLock::new(Mutex::default);
    let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    kept.entry(packed.as_ptr().addr())
        .or_insert_with(|| unpacked(packed).leak())
}

/// Where the files come from.
#[derive(Debug, Clone)]
pub(crate) enum Assets {
    /// The binary's own copies.
    Embedded,
    /// A directory laid out as `bins/svolderd/web/`, read on every request.
    Dir(PathBuf),
}

/// The name a request asks for, which is the file's path under `bins/svolderd/web/`, its type,
/// and its bytes as `build.rs` stored them (a tag byte, then the file or its gzip).
pub(crate) type Entry = (&'static str, &'static str, Stored);

/// A file's bytes as `build.rs` stored them. Only [`web_bytes!`] builds one, so a table row
/// cannot hold a raw `include_bytes!` whose tag byte would be served as content.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stored(&'static [u8]);

impl Stored {
    /// For [`web_bytes!`] only.
    pub(crate) const fn of_build_output(bytes: &'static [u8]) -> Stored {
        Stored(bytes)
    }
}

/// The bytes `build.rs` stored for the file `$name` under `bins/svolderd/web/`.
macro_rules! web_bytes {
    ($name:expr) => {
        $crate::web::assets::Stored::of_build_output(include_bytes!(concat!(
            env!("OUT_DIR"),
            "/web/",
            $name
        )))
    };
}
pub(crate) use web_bytes;

/// A font's entry: `name` is under `fonts/`; a TrueType file is named with `ttf`.
macro_rules! font {
    ($name:literal) => {
        font!($name, "font/woff2")
    };
    (ttf $name:literal) => {
        font!($name, "font/ttf")
    };
    ($name:literal, $mime:literal) => {
        (
            concat!("fonts/", $name),
            $mime,
            web_bytes!(concat!("fonts/", $name)),
        )
    };
}

/// The check-only sample popup: served from a `SVOLDER_WEB_ASSETS` directory for the browser
/// checks that load it, never embedded, so a release binary does not carry it.
const DIR_ONLY: &[&str] = &["core/popups/sample/draw.js", "core/popups/sample/wire.js"];

/// The files every theme shares: the core's, the icons and the fonts.
const FILES: &[Entry] = &[
    (
        "core/frame.css",
        "text/css; charset=utf-8",
        web_bytes!("core/frame.css"),
    ),
    (
        "core/login.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/login.js"),
    ),
    (
        "core/core.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/core.js"),
    ),
    (
        "core/boot.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/boot.js"),
    ),
    (
        "core/api.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/api.js"),
    ),
    (
        "core/toast.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/toast.js"),
    ),
    (
        "core/store.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/store.js"),
    ),
    (
        "core/stream.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/stream.js"),
    ),
    (
        "core/actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/actions.js"),
    ),
    (
        "core/write.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/write.js"),
    ),
    (
        "core/computer-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/computer-actions.js"),
    ),
    (
        "core/computer-lanes.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/computer-lanes.js"),
    ),
    (
        "core/computer-points.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/computer-points.js"),
    ),
    (
        "core/computer-tube.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/computer-tube.js"),
    ),
    (
        "core/scenes.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/scenes.js"),
    ),
    (
        "core/scenes-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/scenes-actions.js"),
    ),
    (
        "core/device-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/device-actions.js"),
    ),
    (
        "core/device-config-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/device-config-actions.js"),
    ),
    (
        "core/autoeq-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/autoeq-actions.js"),
    ),
    (
        "core/speakers-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/speakers-actions.js"),
    ),
    (
        "core/volume-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/volume-actions.js"),
    ),
    (
        "core/volume-hand.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/volume-hand.js"),
    ),
    (
        "core/volume-gestures.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/volume-gestures.js"),
    ),
    (
        "core/walk-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/walk-actions.js"),
    ),
    (
        "core/host-actions.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/host-actions.js"),
    ),
    (
        "core/navigation.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/navigation.js"),
    ),
    (
        "core/prefs.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/prefs.js"),
    ),
    (
        "core/scheme.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/scheme.js"),
    ),
    (
        "core/lifecycle.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/lifecycle.js"),
    ),
    (
        "core/analysis.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/analysis.js"),
    ),
    (
        "core/repeat.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/repeat.js"),
    ),
    (
        "core/viz-model.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/viz-model.js"),
    ),
    (
        "core/vu-model.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/vu-model.js"),
    ),
    (
        "core/title.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/title.js"),
    ),
    (
        "core/old-readings.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/old-readings.js"),
    ),
    (
        "core/registry.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/registry.js"),
    ),
    (
        "core/climb.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/climb.js"),
    ),
    (
        "core/tone-note.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/tone-note.js"),
    ),
    (
        "core/words.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/words.js"),
    ),
    (
        "core/clock.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/clock.js"),
    ),
    (
        "core/volume-ask.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/volume-ask.js"),
    ),
    (
        "core/band-curve.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/band-curve.js"),
    ),
    (
        "core/band-hand.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/band-hand.js"),
    ),
    (
        "core/control-hands.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/control-hands.js"),
    ),
    (
        "core/holds.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/holds.js"),
    ),
    (
        "core/track.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/track.js"),
    ),
    (
        "core/preset-asks.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/preset-asks.js"),
    ),
    (
        "core/idle-fade.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/idle-fade.js"),
    ),
    (
        "core/page-mood.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/page-mood.js"),
    ),
    (
        "core/driver-hands.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/driver-hands.js"),
    ),
    (
        "core/gestures.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/gestures.js"),
    ),
    (
        "core/place.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/place.js"),
    ),
    (
        "core/tone-curve.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/tone-curve.js"),
    ),
    (
        "core/path-words.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/path-words.js"),
    ),
    (
        "core/plot.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/plot.js"),
    ),
    (
        "core/tone-drag.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/tone-drag.js"),
    ),
    (
        "core/point-drag.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/point-drag.js"),
    ),
    (
        "core/table.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/table.js"),
    ),
    (
        "core/frame.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/frame.js"),
    ),
    (
        "core/menu.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/menu.js"),
    ),
    (
        "core/popups/frame.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/frame.js"),
    ),
    (
        "core/popups/listed.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/listed.js"),
    ),
    (
        "core/popups/popups.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/popups.js"),
    ),
    (
        "core/popups/loudness/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/loudness/draw.js"),
    ),
    (
        "core/popups/loudness/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/loudness/wire.js"),
    ),
    (
        "core/popups/crossfeed/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/crossfeed/draw.js"),
    ),
    (
        "core/popups/crossfeed/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/crossfeed/wire.js"),
    ),
    (
        "core/popups/tube/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/tube/draw.js"),
    ),
    (
        "core/popups/tube/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/tube/wire.js"),
    ),
    (
        "core/popups/speakers/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/speakers/draw.js"),
    ),
    (
        "core/popups/speakers/pictures.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/speakers/pictures.js"),
    ),
    (
        "core/popups/speakers/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/speakers/wire.js"),
    ),
    (
        "core/popups/scenes/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/scenes/draw.js"),
    ),
    (
        "core/popups/scenes/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/scenes/wire.js"),
    ),
    (
        "core/popups/devices/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/draw.js"),
    ),
    (
        "core/popups/devices/facts.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/facts.js"),
    ),
    (
        "core/popups/devices/readings.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/readings.js"),
    ),
    (
        "core/popups/devices/settings.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/settings.js"),
    ),
    (
        "core/popups/devices/settings-wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/settings-wire.js"),
    ),
    (
        "core/popups/devices/walk.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/walk.js"),
    ),
    (
        "core/popups/devices/walk-wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/walk-wire.js"),
    ),
    (
        "core/popups/devices/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/devices/wire.js"),
    ),
    (
        "core/popups/eq-library/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/eq-library/draw.js"),
    ),
    (
        "core/popups/eq-library/saved-wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/eq-library/saved-wire.js"),
    ),
    (
        "core/popups/eq-library/upload-wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/eq-library/upload-wire.js"),
    ),
    (
        "core/popups/eq-library/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/eq-library/wire.js"),
    ),
    (
        "core/popups/help/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/help/draw.js"),
    ),
    (
        "core/popups/help/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/help/wire.js"),
    ),
    (
        "core/popups/controls/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/controls/draw.js"),
    ),
    (
        "core/popups/controls/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/controls/wire.js"),
    ),
    (
        "core/popups/setup/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/setup/draw.js"),
    ),
    (
        "core/popups/setup/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/setup/wire.js"),
    ),
    (
        "core/popups/sound/draw.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/sound/draw.js"),
    ),
    (
        "core/popups/sound/parts.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/sound/parts.js"),
    ),
    (
        "core/popups/sound/tab.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/sound/tab.js"),
    ),
    (
        "core/popups/sound/wire.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/popups/sound/wire.js"),
    ),
    (
        "core/menu-rows.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/menu-rows.js"),
    ),
    (
        "core/picker.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/picker.js"),
    ),
    (
        "core/modal.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/modal.js"),
    ),
    (
        "core/router.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/router.js"),
    ),
    (
        "core/phone.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/phone.js"),
    ),
    (
        "core/switch.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/switch.js"),
    ),
    (
        "core/contract.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/contract.js"),
    ),
    (
        "core/driver.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/driver.js"),
    ),
    (
        "core/freeze.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/freeze.js"),
    ),
    (
        "core/computer.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/computer.js"),
    ),
    (
        "core/ask.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/ask.js"),
    ),
    (
        "core/html.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/html.js"),
    ),
    (
        "core/inline-ask.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/inline-ask.js"),
    ),
    (
        "core/list.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/list.js"),
    ),
    (
        "core/keys.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/keys.js"),
    ),
    (
        "core/act.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/act.js"),
    ),
    (
        "core/visible.js",
        "text/javascript; charset=utf-8",
        web_bytes!("core/visible.js"),
    ),
    ("icon.svg", "image/svg+xml", web_bytes!("icon.svg")),
    ("icon-192.png", "image/png", web_bytes!("icon-192.png")),
    ("icon-512.png", "image/png", web_bytes!("icon-512.png")),
    font!("IBMPlexSans-Light-Latin1.woff2"),
    font!("IBMPlexSans-Light-Latin2.woff2"),
    font!("IBMPlexSans-Light-Pi.woff2"),
    font!("IBMPlexSans-Regular-Latin1.woff2"),
    font!("IBMPlexSans-Regular-Latin2.woff2"),
    font!("IBMPlexSans-Regular-Pi.woff2"),
    font!("IBMPlexSans-Medium-Latin1.woff2"),
    font!("IBMPlexSans-Medium-Latin2.woff2"),
    font!("IBMPlexSans-Medium-Pi.woff2"),
    font!("IBMPlexSans-SemiBold-Latin1.woff2"),
    font!("IBMPlexSans-SemiBold-Latin2.woff2"),
    font!("IBMPlexSans-SemiBold-Pi.woff2"),
    font!("IBMPlexMono-Regular-Latin1.woff2"),
    font!("IBMPlexMono-Regular-Latin2.woff2"),
    font!("IBMPlexMono-Regular-Pi.woff2"),
    font!("IBMPlexMono-Medium-Latin1.woff2"),
    font!("IBMPlexMono-Medium-Latin2.woff2"),
    font!("IBMPlexMono-Medium-Pi.woff2"),
    font!("Geist-Medium-Latin1.woff2"),
    font!("Geist-Medium-Latin2.woff2"),
    font!("CrimsonPro-Regular-Latin1.woff2"),
    font!("CrimsonPro-Regular-Latin2.woff2"),
    font!("CrimsonPro-Italic-Latin1.woff2"),
    font!("CrimsonPro-Italic-Latin2.woff2"),
    font!("Caveat-Medium-Latin1.woff2"),
    font!("Caveat-Medium-Latin2.woff2"),
    font!(ttf "RussoOne-Regular.ttf"),
    font!(ttf "MrDafoe-Regular.ttf"),
];

impl Assets {
    /// The binary's own copies, or the directory `SVOLDER_WEB_ASSETS` names.
    pub(crate) fn from_env() -> Assets {
        match std::env::var_os("SVOLDER_WEB_ASSETS").filter(|dir| !dir.is_empty()) {
            Some(dir) => Assets::Dir(PathBuf::from(dir)),
            None => Assets::Embedded,
        }
    }

    /// The file a request names, as it is stored: the gzip of an embedded file that has one.
    /// `None` for any other name, and for a listed file a development directory does not hold.
    /// The check-only sample popup ([`DIR_ONLY`]) is found only in a development directory,
    /// which always gives the files as they are on disk.
    pub(crate) fn get_stored(&self, name: &str) -> Option<Asset> {
        let listed = FILES
            .iter()
            .chain(THEMES.iter().flat_map(|theme| theme.files))
            .find(|(listed, ..)| *listed == name);
        let (mime, bytes, gzipped): (&'static str, Cow<'static, [u8]>, bool) = match (self, listed)
        {
            (Assets::Embedded, Some(&(_, mime, Stored([tag, rest @ ..])))) => {
                (mime, Cow::Borrowed(rest), *tag == 1)
            }
            (Assets::Dir(dir), Some(&(_, mime, _))) => {
                (mime, Cow::Owned(std::fs::read(dir.join(name)).ok()?), false)
            }
            (Assets::Dir(dir), None) if DIR_ONLY.contains(&name) => (
                "text/javascript; charset=utf-8",
                Cow::Owned(std::fs::read(dir.join(name)).ok()?),
                false,
            ),
            _ => return None,
        };
        let etag = etag_of(&bytes);
        Some(Asset {
            bytes,
            gzipped,
            mime,
            etag,
        })
    }

    /// The file a request names, itself and not its gzip; otherwise as [`Assets::get_stored`].
    #[cfg(test)]
    pub(crate) fn get(&self, name: &str) -> Option<Asset> {
        let stored = self.get_stored(name)?;
        let (mime, etag) = (stored.mime, stored.etag.clone());
        Some(Asset {
            bytes: stored.into_plain(),
            gzipped: false,
            mime,
            etag,
        })
    }
}

/// `"<16 hex digits>"`: the first 8 bytes of `bytes`' SHA-256.
fn etag_of(bytes: &[u8]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, bytes);
    let hex: String = digest.as_ref()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("\"{hex}\"")
}

#[cfg(test)]
mod tests;
