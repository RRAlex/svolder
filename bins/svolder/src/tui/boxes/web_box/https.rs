// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Web UI box's https: the words of its rows, the steps of the HTTPS row, and the state of the
//! certificate's own box.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use svolder_ipc::config::{WebConfig, is_pem_body};
use svolder_ipc::{CertificateInfo, CertificateSource, HTTPS_OPENING, HttpsStatus, WebStatus};

use super::{Reach, reach};

/// The most characters a file's path takes.
pub const PATH_MAX: usize = 1024;

/// What the HTTPS row shows: off, or how far https reaches, as the file has it; said as written
/// and waiting while the web UI itself is off.
pub fn https_word(web: &WebConfig) -> String {
    if !web.https {
        return "off".to_string();
    }
    let word = reach(web.https_listen).word();
    match web.enabled {
        true => word,
        false => format!("{word} · opens with the web UI"),
    }
}

/// Where ← (`right` false) or → moves the HTTPS row to from what the file has: `None` where there
/// is no further step, `Some(None)` for off and `Some(Some(address))` for on at that address. The
/// steps are off, this computer, your network; the port is kept, and an address of the file's own
/// goes to this computer or off.
pub fn stepped_https(web: &WebConfig, right: bool) -> Option<Option<SocketAddr>> {
    let port = web.https_listen.port();
    let here = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    let network = SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), port);
    if !web.https {
        return right.then_some(Some(here));
    }
    match (reach(web.https_listen), right) {
        (Reach::ThisComputer, true) => Some(Some(network)),
        (Reach::ThisComputer, false) => Some(None),
        (Reach::Network, true) => None,
        (Reach::Network, false) => Some(Some(here)),
        (Reach::Custom(_), true) => Some(Some(here)),
        (Reach::Custom(_), false) => Some(None),
    }
}

/// Where https stands, when the daemon says it is on.
pub fn status(web: Option<&WebStatus>) -> Option<&HttpsStatus> {
    match web {
        Some(WebStatus::Listening { https, .. }) => https.as_ref(),
        _ => None,
    }
}

/// The line under State that says https's address, or why it serves none.
pub fn state_line(web: Option<&WebStatus>) -> Option<String> {
    Some(match status(web)? {
        HttpsStatus::Listening { listen, .. } => format!("https on {listen}"),
        HttpsStatus::Failed { error, .. } => not_serving(error),
        HttpsStatus::Unknown => "https: unknown to this svolder".to_string(),
    })
}

/// Why https serves nothing, as the box says it: still opening is not a failure.
pub fn not_serving(error: &str) -> String {
    match error == HTTPS_OPENING {
        true => "https is still opening".to_string(),
        false => format!("https failed: {error}"),
    }
}

/// The certificate https shows now.
pub fn certificate(web: Option<&WebStatus>) -> Option<&CertificateInfo> {
    match status(web)? {
        HttpsStatus::Listening { certificate, .. } => Some(certificate),
        _ => None,
    }
}

/// Why there is no certificate to show: what the Certificate row and its box say instead.
pub fn no_certificate(web: &WebConfig, served: Option<&WebStatus>, up: Option<bool>) -> String {
    // With the person's own two files named nothing is made: they are read once https serves.
    let own = web.https_certificate.is_some() && web.https_key.is_some();
    if up != Some(true) {
        return match own {
            true => "your files".to_string(),
            false => "the daemon makes it".to_string(),
        };
    }
    match status(served) {
        Some(HttpsStatus::Failed { error, .. }) if error == HTTPS_OPENING => not_serving(error),
        Some(HttpsStatus::Failed { .. }) => "none: https failed".to_string(),
        _ if !web.https => "https is off".to_string(),
        // The file has it on: an edit by hand the daemon has not read, or a file it does not read.
        _ if matches!(served, Some(WebStatus::Listening { https: None, .. })) => {
            "none: the daemon has https off".to_string()
        }
        _ if matches!(served, Some(WebStatus::Failed { .. })) => {
            "none: the web UI failed".to_string()
        }
        _ if !web.enabled && own => "your files".to_string(),
        _ if !web.enabled => "made once the web UI is on".to_string(),
        _ => "not said yet".to_string(),
    }
}

/// The Certificate row's words, and whether the daemon has something to say of it.
pub fn row_words(web: &WebConfig, served: Option<&WebStatus>, up: Option<bool>) -> (String, bool) {
    let Some(shown) = certificate(served) else {
        return (no_certificate(web, served, up), false);
    };
    let whose = match shown.source {
        CertificateSource::Files => "yours, ",
        _ => "",
    };
    let warns = !shown.notes.is_empty();
    let more = match warns {
        true => " · Enter: warning",
        false => "",
    };
    (format!("{whose}until {}{more}", shown.last_day), warns)
}

/// The address a browser reaches https at that svolder's certificate does not name, as a line.
pub fn not_named(served: Option<&WebStatus>, lan: Option<Ipv4Addr>) -> Option<String> {
    let Some(HttpsStatus::Listening {
        listen,
        certificate,
    }) = status(served)
    else {
        return None;
    };
    crate::commands::web::https::address_not_named(*listen, certificate, lan)
        .map(|ip| format!("{ip} is not in the certificate"))
}

/// A row of the certificate's box that takes a file's name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FileRow {
    /// `[web] https_certificate`.
    #[default]
    Certificate,
    /// `[web] https_key`.
    Key,
}

impl FileRow {
    /// The other of the two.
    pub fn other(self) -> FileRow {
        match self {
            FileRow::Certificate => FileRow::Key,
            FileRow::Key => FileRow::Certificate,
        }
    }

    /// The row's label.
    pub fn label(self) -> &'static str {
        match self {
            FileRow::Certificate => "Your file",
            FileRow::Key => "Its key file",
        }
    }

    /// The file `web` names for this row.
    pub fn saved(self, web: &WebConfig) -> Option<&str> {
        match self {
            FileRow::Certificate => web.https_certificate.as_deref(),
            FileRow::Key => web.https_key.as_deref(),
        }
    }
}

/// The certificate's box, over the Web UI box: its file fields and its question.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct CertificateBox {
    /// The file row the cursor is on.
    pub row: FileRow,
    /// The line being typed on that row: its text and the cursor, in characters.
    pub editing: Option<(String, usize)>,
    /// A file named for one row, waiting for the other before both are written.
    pub held: Option<(FileRow, String)>,
    /// Whether the question before a new certificate is up.
    pub renewing: bool,
    /// Whether the line was emptied for what it held: an empty line then clears nothing, as a
    /// paste's blank lines arrive that way.
    pub refused: bool,
    /// A pasted key or certificate still arriving as key presses, none of which counts.
    pub paste: Option<Paste>,
    /// How many `-` were pressed in a row with no line up: five start a pasted key too.
    pub dashes: u8,
}

/// The dashes and word that open a pasted key or certificate, and that close it.
const PEM_BEGIN: &str = "-----BEGIN";
const PEM_END: &str = "-----END";

/// Whether the line `typed` is of a key or certificate with more lines to come: its opening line,
/// or a full line of its body.
pub fn starts_a_paste(typed: &str) -> bool {
    is_pem_body(typed) || (typed.contains(PEM_BEGIN) && !typed.contains(PEM_END))
}

/// Whether `pasted`, a whole paste at once, is or holds a key or a certificate: any of its lines
/// opens, closes or fills one.
pub fn holds_a_key(pasted: &str) -> bool {
    pasted
        .split(['\r', '\n'])
        .any(|line| starts_a_paste(line.trim()) || line.contains(PEM_END))
}

/// A pasted key or certificate being let by, up to its closing line.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Paste {
    /// The last characters of the line, as many as it takes to know the closing line.
    tail: String,
    /// Whether this line is the closing one.
    closing: bool,
}

impl Paste {
    /// Hear a character of the line.
    pub fn hear(&mut self, letter: char) {
        self.tail.push(letter);
        while self.tail.chars().count() > PEM_END.len() {
            self.tail.remove(0);
        }
        self.closing |= self.tail == PEM_END;
    }

    /// Take the end of a line, and say whether it was the closing one.
    pub fn line_ends(&mut self) -> bool {
        self.tail.clear();
        self.closing
    }
}

impl std::fmt::Debug for CertificateBox {
    /// What was typed reads `***`: a key can be pasted where its file's name goes.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CertificateBox")
            .field("row", &self.row)
            .field("editing", &self.editing.as_ref().map(|_| "***"))
            .field("held", &self.held.as_ref().map(|(row, _)| row))
            .field("renewing", &self.renewing)
            .field("refused", &self.refused)
            .field("paste", &self.paste.as_ref().map(|_| "***"))
            .finish()
    }
}

impl CertificateBox {
    /// What `row` shows: the held name, else the saved one.
    pub fn shown<'a>(&'a self, row: FileRow, web: &'a WebConfig) -> Option<&'a str> {
        match &self.held {
            Some((held, path)) if *held == row => Some(path),
            _ => row.saved(web),
        }
    }
}
