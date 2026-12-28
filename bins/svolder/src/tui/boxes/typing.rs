// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The keys of the lines a box is typed into, and of the questions it asks.

use crossterm::event::KeyCode;

/// What `code` does to a line holding `text`, whose cursor stands before character `caret`: a
/// letter is typed there while the line holds fewer than `longest` characters, `Backspace` takes
/// the character before it, and the arrows, `Home` and `End` move it. Any other key does nothing.
pub(in crate::tui) fn key(text: &mut String, caret: &mut usize, code: KeyCode, longest: usize) {
    let len = text.chars().count();
    match code {
        KeyCode::Left => *caret = caret.saturating_sub(1),
        KeyCode::Right => *caret = (*caret + 1).min(len),
        KeyCode::Home => *caret = 0,
        KeyCode::End => *caret = len,
        KeyCode::Backspace if *caret > 0 => {
            *caret -= 1;
            text.remove(byte_at(text, *caret));
        }
        KeyCode::Char(letter) if len < longest => {
            text.insert(byte_at(text, *caret), letter);
            *caret += 1;
        }
        _ => {}
    }
}

/// Where character `at` of `text` starts, in bytes, and its end for a cursor past the last one.
fn byte_at(text: &str, at: usize) -> usize {
    text.char_indices()
        .nth(at)
        .map_or(text.len(), |(index, _)| index)
}

/// What `code` answers a `[y/N]` question: `y` is yes, `n`, `Esc` and `Enter` are no, since the
/// question's default is no, and any other key is no answer.
pub(in crate::tui) fn answer(code: KeyCode) -> Option<bool> {
    match code {
        KeyCode::Char('y' | 'Y') => Some(true),
        KeyCode::Enter | KeyCode::Esc | KeyCode::Char('n' | 'N') => Some(false),
        _ => None,
    }
}
