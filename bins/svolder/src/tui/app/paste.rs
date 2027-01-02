// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a paste does: it is typed into the text field that is open, and nowhere else, so no key
//! binding ever runs from pasted text.

use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

use crate::tui::boxes::connections::Modal;
use crate::tui::boxes::editor::EditorRow;
use crate::tui::boxes::presets::Step as PresetStep;
use crate::tui::boxes::scenes::Step as SceneStep;
use crate::tui::boxes::speakers::Step as SetStep;

use super::{App, Intent};

/// The most characters one paste types: a field with no limit of its own takes no more.
pub(in crate::tui) const PASTE_MAX: usize = 4096;

/// What the open field takes of a paste.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Takes {
    /// Every printable character, held to its limits by the field itself.
    Text,
    /// The digits of a passphrase's code.
    Digits,
}

impl App {
    /// Type `pasted` into the text field that is open, its control characters and line ends left
    /// out; with no field open, do nothing.
    pub(in crate::tui) fn paste(&mut self, pasted: &str) -> Vec<Intent> {
        if self.certificate_paste(pasted) {
            return Vec::new();
        }
        let mut intents = Vec::new();
        for letter in pasted.chars().filter(|c| !c.is_control()).take(PASTE_MAX) {
            // Asked for each character: a field that has closed takes no more.
            let Some(takes) = self.field_open() else {
                break;
            };
            if takes == Takes::Digits && !letter.is_ascii_digit() {
                continue;
            }
            intents.extend(self.key(KeyEvent::new(KeyCode::Char(letter), KeyModifiers::NONE)));
        }
        intents
    }

    /// The text field the next character typed goes into, if one is open, in the order the keys
    /// are handed out.
    fn field_open(&mut self) -> Option<Takes> {
        let over = &self.overlays;
        if over.quitting || over.menu.is_some() || over.help_open || over.setup.is_some() {
            return None;
        }
        if over.settings.is_some() {
            return match over.conn.modal.as_ref()? {
                Modal::Editing(_) => Some(Takes::Text),
                Modal::Web(web) => {
                    let shown = web.certificate.as_ref()?;
                    let typed = shown.editing.is_some() && shown.paste.is_none();
                    typed.then_some(Takes::Text)
                }
                _ => None,
            };
        }
        if let Some(editor) = self.devices.editor.as_ref() {
            return match editor.focused() {
                EditorRow::Name => Some(Takes::Text),
                EditorRow::Passphrase => Some(Takes::Digits),
                _ => None,
            };
        }
        if self.devices.confirm.is_some() {
            return None;
        }
        if let Some(list) = self.presets.preset_list.as_ref() {
            return match list.step {
                PresetStep::Naming(_) | PresetStep::Searching(_) | PresetStep::Prompting(_) => {
                    Some(Takes::Text)
                }
                _ => None,
            };
        }
        if self.presets.device_list.is_some() {
            return None;
        }
        if let Some(list) = self.speakers_box.list.as_ref() {
            return matches!(list.step, SetStep::Importing(_)).then_some(Takes::Text);
        }
        if let Some(list) = self.scenes.list.as_ref() {
            let named = matches!(list.step, SceneStep::Naming(_)) && self.scenes.pending.is_none();
            return named.then_some(Takes::Text);
        }
        let line = self.tone.edit_line.is_some()
            || self.tone.point_line.is_some()
            || (self.tone.xf_line.is_some() && self.line_row_held());
        line.then_some(Takes::Text)
    }
}
