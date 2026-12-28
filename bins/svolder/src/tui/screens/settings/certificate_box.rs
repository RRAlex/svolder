// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The certificate's box of the Web UI box: what the certificate is, its fingerprints to compare
//! with a browser's warning, and the two files of the person's own.

use super::*;
use svolder_ipc::{CertificateInfo, CertificateSource};
use web_state::https::{self as secure, CertificateBox, FileRow};

/// Columns the box takes, borders and all.
const WIDTH: u16 = 64;
/// Columns its labels take, the space after them included.
const LABEL: usize = 14;
/// Bytes of a fingerprint on one line.
const BYTES_A_LINE: usize = 16;

/// Draw the certificate's box and answer the cells it fills.
pub(super) fn draw_certificate_box(
    frame: &mut Frame,
    area: Rect,
    app: &App,
    shown: &CertificateBox,
    theme: &Theme,
) -> Rect {
    let width = WIDTH.min(area.width);
    let across = usize::from(width.saturating_sub(2));
    let room = usize::from(area.height.saturating_sub(2));
    let lines = box_lines(app, shown, across, room, theme);
    let height = u16::try_from(lines.len() + 2).unwrap_or(u16::MAX);
    let box_area = boxed(area, width, height);
    let block = modal_block(" Certificate ", app, theme);
    surfaces::draw_modal(frame, box_area, block, lines, theme);
    box_area
}

/// The box's lines at `across` columns and at most `room` rows: the names and the daemon's notes
/// give way, never a fingerprint, a file row or the keys.
fn box_lines(
    app: &App,
    shown: &CertificateBox,
    across: usize,
    room: usize,
    theme: &Theme,
) -> Vec<Line<'static>> {
    let conn = &app.overlays.conn;
    let served = conn.web_status.as_ref();
    let certificate = secure::certificate(served);
    let mut head = Vec::new();
    let mut prints = Vec::new();
    match certificate {
        Some(certificate) => {
            let source = match certificate.source {
                CertificateSource::Svolder => "svolder's own",
                CertificateSource::Files => "your own files",
                CertificateSource::Unknown => "unknown",
            };
            head.push(labelled("From", source.to_string(), theme));
            head.push(labelled("Last day", certificate.last_day.clone(), theme));
            prints = fingerprints(certificate, theme);
        }
        None => head.push(labelled(
            "Certificate",
            secure::no_certificate(&conn.web, served, conn.daemon_up),
            theme,
        )),
    }
    let tail = tail_lines(app, shown, across, theme);
    let spare = room.saturating_sub(head.len() + prints.len() + tail.len());
    let mut middle = Vec::new();
    if let Some(certificate) = certificate {
        let mut notes: Vec<String> = certificate.notes.clone();
        notes.extend(secure::not_named(served, conn.lan));
        let mut warnings: Vec<Line<'static>> = notes
            .iter()
            .flat_map(|note| wrapped(note, across, Role::Warn, theme))
            .collect();
        // A line of the names is kept, and the warnings take what is left after it.
        cut(&mut warnings, spare.saturating_sub(1), theme);
        let mut names: Vec<Line<'static>> = widgets::text::wrap(
            &certificate.names.join(", "),
            across.saturating_sub(LABEL + 1),
        )
        .into_iter()
        .enumerate()
        .map(|(at, part)| match at {
            0 => labelled("Names", part, theme),
            _ => labelled("", part, theme),
        })
        .collect();
        cut(&mut names, spare.saturating_sub(warnings.len()), theme);
        head.extend(names);
        middle = warnings;
    }
    head.extend(prints);
    head.extend(middle);
    head.extend(tail);
    head
}

/// Keep at most `room` of `lines`, the last of them saying that more are left out.
fn cut(lines: &mut Vec<Line<'static>>, room: usize, theme: &Theme) {
    if lines.len() <= room {
        return;
    }
    lines.truncate(room);
    if let Some(last) = lines.last_mut() {
        *last = labelled(
            "",
            "… svolder web certificate has it all".to_string(),
            theme,
        );
    }
}

/// A label and its value on one line.
fn labelled(label: &str, value: String, theme: &Theme) -> Line<'static> {
    Line::from(vec![
        Span::raw(" "),
        Span::styled(
            widgets::rows::label(label, LABEL).content.to_string(),
            theme.style(Role::Dim),
        ),
        Span::styled(value, theme.style(Role::Text)),
    ])
}

/// `text` wrapped with a cell of margin on each side.
fn wrapped(text: &str, across: usize, role: Role, theme: &Theme) -> Vec<Line<'static>> {
    widgets::text::wrap(text, across.saturating_sub(2))
        .into_iter()
        .map(|part| Line::from(Span::styled(format!(" {part}"), theme.style(role))))
        .collect()
}

/// Each fingerprint under its name, whole, in lines of [`BYTES_A_LINE`] bytes.
fn fingerprints(certificate: &CertificateInfo, theme: &Theme) -> Vec<Line<'static>> {
    let prints = &certificate.fingerprints;
    let named = [
        ("SHA-256 normal", Some(&prints.normal)),
        ("SHA-256 quantum-proof", prints.quantum_proof.as_ref()),
    ];
    let mut lines = Vec::new();
    for (name, print) in named {
        let Some(print) = print else {
            continue;
        };
        lines.push(Line::from(Span::styled(
            format!(" {name}"),
            theme.style(Role::Dim),
        )));
        let bytes: Vec<&str> = print.split(':').collect();
        let last = bytes.len().div_ceil(BYTES_A_LINE);
        for (at, part) in bytes.chunks(BYTES_A_LINE).enumerate() {
            let colon = if at + 1 < last { ":" } else { "" };
            lines.push(Line::from(Span::styled(
                format!("   {}{colon}", part.join(":")),
                theme.style(Role::Text),
            )));
        }
    }
    lines
}

/// The end of the box: the two files, then the question or the keys.
fn tail_lines(
    app: &App,
    shown: &CertificateBox,
    across: usize,
    theme: &Theme,
) -> Vec<Line<'static>> {
    let web = &app.overlays.conn.web;
    let room = across.saturating_sub(LABEL + 2);
    let mut lines = vec![Line::default()];
    for row in [FileRow::Certificate, FileRow::Key] {
        let on = shown.row == row;
        let style = match on {
            true => theme.style(Role::Selected),
            false => theme.style(Role::Text),
        };
        let value = match (&shown.editing, on) {
            _ if on && shown.paste.is_some() => "pasted text ignored: Esc".to_string(),
            // The end of what is typed stays in view, the cursor's place marked in it.
            (Some((text, caret)), true) => {
                let mut chars: Vec<char> = text.chars().collect();
                chars.insert((*caret).min(chars.len()), '▏');
                let from = (*caret + 1).saturating_sub(room);
                chars.iter().skip(from).take(room).collect()
            }
            _ => match shown.shown(row, web) {
                Some(path) => tail_of(path, room),
                None => "(none: svolder makes one)".to_string(),
            },
        };
        let held = matches!(&shown.held, Some((held, _)) if *held == row);
        lines.push(Line::from(vec![
            Span::raw(" "),
            Span::styled(
                widgets::rows::label(row.label(), LABEL).content.to_string(),
                style,
            ),
            Span::styled(value, style),
        ]));
        if held {
            lines.push(Line::from(vec![
                Span::raw(" ".repeat(LABEL + 1)),
                Span::styled(
                    format!("held until {} is named", row.other().label().to_lowercase()),
                    theme.style(Role::Warn),
                ),
            ]));
        }
    }
    lines.push(Line::default());
    if shown.renewing {
        lines.push(Line::from(Span::styled(
            " Make a new certificate? [y/N]",
            theme.style(Role::Warn),
        )));
        lines.push(Line::from(Span::styled(
            " every browser asks once more",
            theme.style(Role::Warn),
        )));
        lines.push(widgets::surfaces::modal_keys(
            &[("y", "makes it"), ("Enter/n/Esc", "cancels")],
            theme,
        ));
        return lines;
    }
    let keys: &[(&str, &str)] = match shown.editing {
        _ if shown.paste.is_some() => &[("Esc", "ends")],
        Some(_) if shown.refused => &[("Enter", "saves"), ("Esc", "cancels")],
        Some(_) => &[
            ("Enter", "saves"),
            ("Esc", "cancels"),
            ("empty", "clears both"),
        ],
        None => &[
            ("↑↓", "files"),
            ("Enter", "edits"),
            ("n", "new one"),
            ("Esc/q", "back"),
        ],
    };
    lines.push(widgets::surfaces::modal_keys(keys, theme));
    lines
}

/// `path` in `room` cells, its end kept: that is where two files differ.
fn tail_of(path: &str, room: usize) -> String {
    let count = path.chars().count();
    if count <= room {
        return path.to_string();
    }
    let kept: String = path.chars().skip(count + 1 - room).collect();
    format!("…{kept}")
}
