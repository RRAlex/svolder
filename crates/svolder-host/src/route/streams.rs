// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The output streams of the graph as programs with titles: who plays each one, and what the
//! stream itself says it plays (its `media.name`), which is how the title of a program that is
//! no MPRIS player is known. A browser is known by its name alone, and svolder's own sound is no
//! program's.
//!
//! A `media.name` is text any program, and any web page behind it, can write. [`title_of`] is
//! the one way it becomes a title: cleaned, cut to [`TITLE_MAX`], and `None` for the names that
//! are no title.

use serde_json::Value;

use super::{Graph, RouteFacts, Stream, names_match, prop, prop_u64};

/// The longest title a stream gives, in characters, the `…` that marks a cut one included.
pub const TITLE_MAX: usize = 200;

/// The application name svolder plays its own sound under.
pub const APPLICATION: &str = "svolder";

/// The names audio libraries give a stream that says nothing of what it plays, in lower case.
const NO_TITLES: [&str; 16] = [
    "alsa playback",
    "audio",
    "audio src",
    "audio stream",
    "audio-src",
    "audiostream",
    "output",
    "pipe",
    "playback",
    "playback stream",
    "playstream",
    "sdl application",
    "simple directmedia layer",
    "sound",
    "stream",
    "unknown",
];

/// The words that make a program's name a browser's, in lower case, beside any word that ends in
/// `browser`. The mail programs built from Firefox name their streams as it does, and a browser
/// built on WebKit or Qt plays from a helper process.
const BROWSERS: [&str; 24] = [
    "betterbird",
    "brave",
    "chrome",
    "chromium",
    "edge",
    "epiphany",
    "falkon",
    "firefox",
    "floorp",
    "icecat",
    "iceweasel",
    "konqueror",
    "librewolf",
    "midori",
    "msedge",
    "opera",
    "palemoon",
    "qtwebengineprocess",
    "seamonkey",
    "thunderbird",
    "vivaldi",
    "waterfox",
    "webkitwebprocess",
    "zen",
];

/// Whether a stream can be listened to for sound.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Sound {
    /// Plain samples.
    Pcm,
    /// An encoded or a one-bit format, whose bytes are no level.
    Encoded,
    /// No format was negotiated yet.
    #[default]
    Unknown,
}

/// One output stream of the graph.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StreamSeen {
    /// The stream's `object.serial`, which no other object of this PipeWire ever has again.
    pub serial: u64,
    /// The process id of the program behind it, when the graph says.
    pub pid: Option<u32>,
    /// The program's name for people: its application name, else its binary, else the node's
    /// name.
    pub program: String,
    /// The title the stream gives; `None` when its name is no title.
    pub title: Option<String>,
    /// Whether it runs and plays into the default sink, through the computer EQ or not.
    pub running: bool,
    /// Whether it can be listened to.
    pub sound: Sound,
    /// Every name the stream and its client go by.
    names: Vec<String>,
}

impl StreamSeen {
    /// The stream `serial` of the program `program` with the process id `pid`, running, in plain
    /// samples, named `media_name`: for fakes and tests.
    pub fn playing(serial: u64, pid: Option<u32>, program: &str, media_name: &str) -> Self {
        let names = vec![program.to_string()];
        StreamSeen {
            serial,
            pid,
            program: program.to_string(),
            title: title_of(media_name, &names),
            running: true,
            sound: Sound::Pcm,
            names,
        }
    }
}

/// A read of the graph: the route, and every output stream in it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Look {
    /// The route to the default sink.
    pub facts: RouteFacts,
    /// Every output stream but svolder's own: the computer EQ's, and the sound of the intro.
    pub streams: Vec<StreamSeen>,
}

/// Which of `streams` are the player's own, as the route finds them: those with its process id,
/// or, when none has it, those that go by its `identity`.
pub fn of_player(streams: &[StreamSeen], pid: Option<u32>, identity: &str) -> Vec<bool> {
    let by_pid: Vec<bool> = streams
        .iter()
        .map(|stream| pid.is_some() && stream.pid == pid)
        .collect();
    if by_pid.contains(&true) {
        return by_pid;
    }
    streams
        .iter()
        .map(|stream| goes_by(&stream.names, identity))
        .collect()
}

/// Whether one of `names` names the program `identity` names.
pub(super) fn goes_by(names: &[String], identity: &str) -> bool {
    let identity = identity.trim();
    !identity.is_empty() && names.iter().any(|name| names_match(identity, name))
}

impl Graph<'_> {
    /// `stream` as a program with a title; `None` for svolder's own sound.
    pub(super) fn seen(&self, stream: &Stream<'_>) -> Option<StreamSeen> {
        let names = self.names_of(stream.node);
        let format = &stream.node["info"]["params"]["Format"][0]["mediaSubtype"];
        let program = self.program_of(stream.node, &names);
        if program == APPLICATION {
            return None;
        }
        // Firefox's audio library, under whatever name a browser built from it goes by.
        let by_cubeb = prop(stream.node, "module-stream-restore.id")
            .is_some_and(|id| id.starts_with("cubeb-"));
        let media_name = prop(stream.node, "media.name").filter(|_| !by_cubeb);
        Some(StreamSeen {
            serial: prop_u64(stream.node, "object.serial")?,
            pid: self
                .pid_of(stream.node)
                .and_then(|pid| u32::try_from(pid).ok()),
            title: title_of(media_name.unwrap_or(""), &names),
            program,
            running: stream.running && stream.reaches(),
            sound: match format.as_str() {
                Some("raw") => Sound::Pcm,
                Some(_) => Sound::Encoded,
                None => Sound::Unknown,
            },
            names,
        })
    }

    /// What the program behind `node` is called: its application name, the node's own or its
    /// client's, else the first of `names`; empty when it has none.
    fn program_of(&self, node: &Value, names: &[String]) -> String {
        let client = prop_u64(node, "client.id").and_then(|id| self.clients.get(&id));
        std::iter::once(node)
            .chain(client.copied())
            .filter_map(|holder| prop(holder, "application.name"))
            .chain(names.iter().map(String::as_str))
            .map(cleaned)
            .find(|name| !name.is_empty())
            .map(|name| cut(&name))
            .unwrap_or_default()
    }
}

/// The title in `media_name`, the name of a stream whose program goes by `names`: its control
/// and direction-changing characters dropped, its blanks run together, the program's own name
/// taken off its end (`Fire x High Life - mpv`), a file's path cut to the file's name, and the
/// whole cut to [`TITLE_MAX`]. `None` for a name that is no title: the program's own, the ones
/// audio libraries give every stream, an address or what is left of one, or one with no letter or
/// digit in it; and for every name a browser gives, which is the page's title, a private window's
/// too.
pub fn title_of(media_name: &str, names: &[String]) -> Option<String> {
    if names.iter().any(|name| is_browser(name)) {
        return None;
    }
    // A blank in front, so a name that is a joint and the program's alone (`- mpv`) splits too.
    let text = format!(" {}", cleaned(media_name));
    let own = |text: &str| {
        names
            .iter()
            .any(|name| name.trim().to_lowercase() == text.to_lowercase())
    };
    let title = [" - ", " – ", " — "]
        .iter()
        .find_map(|joint| {
            let (title, program) = text.rsplit_once(joint)?;
            own(program).then_some(title)
        })
        .unwrap_or(&text)
        .trim();
    if is_address(title) {
        return None;
    }
    let title = match title.strip_prefix('/') {
        Some(path) => path.rsplit('/').next().unwrap_or(path),
        None => title,
    }
    .trim();
    let no_title = !title.chars().any(char::is_alphanumeric)
        || own(title)
        || NO_TITLES.contains(&title.to_lowercase().as_str());
    (!no_title).then(|| cut(title))
}

/// Whether `name`, one of the names a program goes by, is a browser's.
fn is_browser(name: &str) -> bool {
    name.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| word.ends_with("browser") || BROWSERS.contains(&word))
}

/// Whether `title` is an address, or what a player leaves of one when it takes the scheme and the
/// folders off: it holds a query (`stream.mp3?token=…`) or starts with a name and a password
/// (`user:secret@host`), either of which can be a key to the stream.
fn is_address(title: &str) -> bool {
    let query = |at: usize| {
        let key = &title[at + 1..];
        let end = key.find(|c: char| !c.is_ascii_alphanumeric() && !"_-.~%[]".contains(c));
        end.is_some_and(|end| end > 0 && key[end..].starts_with('='))
    };
    let login = |(_, rest): (&str, &str)| rest.contains('@') && !title.contains(' ');
    title.contains("://")
        || title.split_once(':').is_some_and(login)
        || title
            .match_indices(['?', '&', '#', ';'])
            .any(|(at, _)| query(at))
}

/// `text` without control characters and the marks that turn the direction of the text round
/// them, its blanks run together and none at its ends.
fn cleaned(text: &str) -> String {
    let shown: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|c| !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .collect();
    shown.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `text` cut to [`TITLE_MAX`] characters, a cut one ending in `…`.
fn cut(text: &str) -> String {
    if text.chars().count() <= TITLE_MAX {
        return text.to_string();
    }
    let kept: String = text.chars().take(TITLE_MAX - 1).collect();
    format!("{}…", kept.trim_end())
}

#[cfg(test)]
mod tests;
