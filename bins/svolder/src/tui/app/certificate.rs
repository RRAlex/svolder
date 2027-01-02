// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The keys of the certificate's box in the Web UI box: the two file rows, the line a path is
//! typed into, and the question before a new certificate.
//!
//! The configuration names a certificate and its key together or not at all, so a name typed for
//! one row is held in the box until the other is named, and both are written in one change; an
//! emptied row clears both.
//!
//! A terminal hands a paste over as key presses, so a key or certificate pasted here is known by
//! its opening line, or a full line of its body, and every key up to its closing line or `Esc` is
//! let by: none of it is held, shown or taken as a command.

use crossterm::event::KeyCode;
use svolder_ipc::{CertificateSource, HttpsStatus};

use super::{App, ConnChange, Intent};
use crate::tui::boxes::connections::Modal;
use crate::tui::boxes::typing;
use crate::tui::boxes::web_box::https::{self, CertificateBox, FileRow, PATH_MAX, Paste};

/// The `-` in a row that open a key or certificate.
const PASTE_DASHES: usize = 5;

impl App {
    /// The certificate's box, while it is up.
    fn certificate_box(&mut self) -> Option<&mut CertificateBox> {
        match self.overlays.conn.modal.as_mut() {
            Some(Modal::Web(web)) => web.certificate.as_deref_mut(),
            _ => None,
        }
    }

    /// A key in the certificate's box: ↑↓ move between the two file rows, Enter types one, `n`
    /// asks before a new certificate, Esc or `q` goes back to the Web UI box.
    pub(super) fn certificate_key(&mut self, code: KeyCode) -> Vec<Intent> {
        let Some(shown) = self.certificate_box().map(|shown| shown.clone()) else {
            return Vec::new();
        };
        if shown.editing.is_some() {
            return self.certificate_typing(code);
        }
        // A paste with no line up: its opening dashes are no command, and what follows would be.
        let dashes = match code {
            KeyCode::Char('-') => shown.dashes + 1,
            _ => 0,
        };
        if let Some(shown) = self.certificate_box() {
            shown.dashes = dashes;
        }
        if usize::from(dashes) == PASTE_DASHES {
            self.let_a_paste_by();
            return Vec::new();
        }
        if shown.renewing {
            return self.certificate_answer(code);
        }
        match code {
            KeyCode::Esc | KeyCode::Char('q') => {
                if shown.held.is_some() {
                    self.warn("not saved: the certificate needs its key file, and the key its certificate");
                }
                if let Some(Modal::Web(web)) = self.overlays.conn.modal.as_mut() {
                    web.certificate = None;
                }
            }
            KeyCode::Up | KeyCode::Down => {
                if let Some(shown) = self.certificate_box() {
                    shown.row = match code {
                        KeyCode::Up => FileRow::Certificate,
                        _ => FileRow::Key,
                    };
                }
            }
            KeyCode::Enter => {
                if let Some(words) = self.overlays.conn.read_only() {
                    self.warn(words);
                    return Vec::new();
                }
                let text = shown
                    .shown(shown.row, &self.overlays.conn.web)
                    .unwrap_or_default()
                    .to_string();
                if let Some(shown) = self.certificate_box() {
                    let caret = text.chars().count();
                    shown.editing = Some((text, caret));
                }
            }
            KeyCode::Char('n') => self.ask_for_a_new_certificate(),
            _ => {}
        }
        Vec::new()
    }

    /// Empty the line and let every key by up to the paste's closing line.
    fn let_a_paste_by(&mut self) {
        if let Some(shown) = self.certificate_box() {
            shown.editing = Some((String::new(), 0));
            shown.paste = Some(Paste::default());
            shown.refused = true;
            shown.renewing = false;
            shown.dashes = 0;
        }
        self.warn("pasted text is not taken: name the file, never the key or certificate itself");
    }

    /// Whether `pasted` is a key or a certificate itself, pasted into the line a path is typed
    /// into: none of it is taken, and the box says to name the file.
    pub(super) fn certificate_paste(&mut self, pasted: &str) -> bool {
        let typed = self
            .certificate_box()
            .is_some_and(|shown| shown.editing.is_some() && shown.paste.is_none());
        if !typed || !https::holds_a_key(pasted) {
            return false;
        }
        self.let_a_paste_by();
        // The paste has arrived whole: there is nothing left to let by.
        if let Some(shown) = self.certificate_box() {
            shown.paste = None;
        }
        true
    }

    /// Put the question up, or say why no new certificate can be asked for.
    fn ask_for_a_new_certificate(&mut self) {
        if let Some(words) = self.overlays.conn.read_only() {
            self.warn(words);
            return;
        }
        let conn = &self.overlays.conn;
        let why = match https::status(conn.web_status.as_ref()) {
            _ if conn.daemon_up != Some(true) => {
                Some("the daemon makes certificates: start it first".to_string())
            }
            Some(HttpsStatus::Failed { error, .. }) => Some(https::not_serving(error)),
            Some(HttpsStatus::Listening { certificate, .. })
                if certificate.source == CertificateSource::Files =>
            {
                Some("your own certificate: svolder does not make one in its place".to_string())
            }
            Some(_) => None,
            None => Some("https is not serving: there is no certificate to renew".to_string()),
        };
        match why {
            Some(why) => self.warn(why),
            None => {
                if let Some(shown) = self.certificate_box() {
                    shown.renewing = true;
                }
            }
        }
    }

    /// The answer to the question: only `y` makes a new certificate.
    fn certificate_answer(&mut self, code: KeyCode) -> Vec<Intent> {
        let answer = match code {
            KeyCode::Char('q') => Some(false),
            code => typing::answer(code),
        };
        let Some(answer) = answer else {
            return Vec::new();
        };
        if let Some(shown) = self.certificate_box() {
            shown.renewing = false;
        }
        match answer {
            true => vec![Intent::Connection(ConnChange::WebRenew)],
            false => Vec::new(),
        }
    }

    /// The keys of the line a path is typed into.
    fn certificate_typing(&mut self, code: KeyCode) -> Vec<Intent> {
        if let Some(shown) = self.certificate_box()
            && let Some(paste) = shown.paste.as_mut()
        {
            match code {
                KeyCode::Char(letter) => paste.hear(letter),
                // The line stays up after the closing line: a chain has more blocks to come.
                KeyCode::Enter => {
                    if paste.line_ends() {
                        shown.paste = None;
                    }
                }
                KeyCode::Esc => {
                    shown.paste = None;
                    shown.editing = None;
                    shown.refused = false;
                }
                _ => {}
            }
            return Vec::new();
        }
        if code == KeyCode::Enter {
            return self.certificate_named();
        }
        let Some(shown) = self.certificate_box() else {
            return Vec::new();
        };
        match code {
            KeyCode::Esc => {
                shown.editing = None;
                shown.refused = false;
            }
            KeyCode::Char(letter) if letter.is_control() => {}
            code => {
                if let Some((text, caret)) = shown.editing.as_mut() {
                    typing::key(text, caret, code, PATH_MAX);
                }
            }
        }
        Vec::new()
    }

    /// Take the typed path in: written with the other file's when that one is named, held when it
    /// is not, and both cleared by an empty one. A line that is no path stays up, emptied, so
    /// nothing pasted stays on the screen.
    fn certificate_named(&mut self) -> Vec<Intent> {
        let saved = |row: FileRow| row.saved(&self.overlays.conn.web).map(str::to_string);
        let (certificate, key) = (saved(FileRow::Certificate), saved(FileRow::Key));
        let Some(shown) = self.certificate_box() else {
            return Vec::new();
        };
        let Some((text, _)) = shown.editing.clone() else {
            return Vec::new();
        };
        let typed = text.trim().to_string();
        if https::starts_a_paste(&typed) {
            self.let_a_paste_by();
            return Vec::new();
        }
        if typed.is_empty() && shown.refused {
            return Vec::new();
        }
        if !typed.is_empty() && (typed.contains("-----BEGIN") || !typed.starts_with('/')) {
            shown.editing = Some((String::new(), 0));
            shown.refused = true;
            self.warn(
                "name the file by its whole path, from /: never the key or certificate itself",
            );
            return Vec::new();
        }
        shown.editing = None;
        shown.refused = false;
        let row = shown.row;
        let pair_saved = certificate.is_some() && key.is_some();
        if typed.is_empty() {
            // The other row's held name stays: this row was empty and is left so.
            if !pair_saved && matches!(&shown.held, Some((held, _)) if *held != row) {
                return Vec::new();
            }
            shown.held = None;
            return match pair_saved {
                true => {
                    self.notify("both files are cleared: svolder makes the certificate");
                    vec![Intent::Connection(ConnChange::WebCertificate(None))]
                }
                false => Vec::new(),
            };
        }
        let other = match &shown.held {
            Some((held, path)) if *held == row.other() => Some(path.clone()),
            _ => match row.other() {
                FileRow::Certificate => certificate.clone(),
                FileRow::Key => key.clone(),
            },
        };
        let Some(other) = other else {
            shown.held = Some((row, typed));
            shown.row = row.other();
            self.notify("held: both files are saved once the other one is named");
            return Vec::new();
        };
        shown.held = None;
        let files = match row {
            FileRow::Certificate => (typed, other),
            FileRow::Key => (other, typed),
        };
        if pair_saved && Some(&files.0) == certificate.as_ref() && Some(&files.1) == key.as_ref() {
            return Vec::new();
        }
        vec![Intent::Connection(ConnChange::WebCertificate(Some(files)))]
    }
}
