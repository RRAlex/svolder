// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The `[[hop]]` blocks: what the sound goes through after the DAC, declared by hand or linked
//! to a configured device, and the writers that add, update, remove and move one.

use std::path::Path;

use svolder_profiles::tone::preset::{NAME_MAX, NameError, checked_name, same_name};
use toml_edit::{DocumentMut, Item, Key, Table, TableLike, Value};

use super::edit::{Blocks, edit_file, own_from, prefix_of, set_block_key, set_or_remove};
use super::tui_config::words;
use super::{Config, ConfigError};

/// What a declared hop is, from `kind` in its `[[hop]]` block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HopKind {
    /// A power or headphone amplifier.
    Amp,
    /// Headphones or earphones.
    Headphones,
    /// Loudspeakers.
    Speakers,
    /// Anything else the sound goes through.
    Other,
}

words!(HopKind {
    Amp: "amp",
    Headphones: "headphones",
    Speakers: "speakers",
    Other: "other"
});

impl HopKind {
    /// Every word, joined as the configuration error lists them: `amp, headphones, ...`.
    pub fn words() -> String {
        let words: Vec<&str> = HopKind::ALL.iter().map(|kind| kind.name()).collect();
        words.join(", ")
    }
}

/// What a `[[hop]]` block stands for.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub enum HopWhat {
    /// A piece of equipment named by hand, from `name` and `kind`.
    Declared {
        /// What sort of equipment it is.
        kind: HopKind,
        /// The name every front end shows and picks it by.
        name: String,
    },
    /// A configured device, from `device`: the same unit the `[[device]]` block configures,
    /// which a front end can reach.
    Linked {
        /// The configured device's name; it may name no configured device, which
        /// [`Config::warnings`] says.
        device: String,
    },
}

/// One `[[hop]]` block: a stage after the DAC.
///
/// The hops are listed in file order, which is the order the sound takes through them within
/// each DAC they follow.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Hop {
    /// A declared piece of equipment, or a configured device.
    pub what: HopWhat,
    /// A free line about it, from `note`.
    pub note: Option<String>,
    /// The configured device whose output it follows, from `after`; `None` follows the first
    /// device. It may name no configured device, which [`Config::warnings`] says.
    pub after: Option<String>,
}

impl Hop {
    /// What names the hop wherever one is picked: the declared name, or the linked device's.
    pub fn id(&self) -> &str {
        match &self.what {
            HopWhat::Declared { name, .. } => name,
            HopWhat::Linked { device } => device,
        }
    }
}

impl Config {
    /// The hop whose [`Hop::id`] is `id`, matching case and the blanks round it aside
    /// ([`same_name`]), or `None`.
    pub fn hop(&self, id: &str) -> Option<&Hop> {
        self.hops.iter().find(|hop| same_name(hop.id(), id))
    }

    /// Append `hop` to the file at `path` as a new `[[hop]]` block.
    ///
    /// The name or device is written without the blanks round it, and an id another hop
    /// already carries, compared as [`Config::hop`] compares, is refused, so the file never
    /// grows two hops a selector cannot tell apart. A `note` or an `after` with a control character
    /// in it is refused.
    pub fn add_hop(path: &Path, hop: &Hop) -> Result<(), ConfigError> {
        let hop = &written(hop, None)?;
        edit_file(path, |doc| {
            HOPS.refuse_taken(doc, hop.id(), None)?;
            let mut table = Table::new();
            write_hop(&mut table, hop);
            HOPS.push(doc, table)
        })
    }

    /// Write `hop` over the `[[hop]]` block whose id is `id` in the file at `path`, in the
    /// place it already holds.
    ///
    /// The caller merges whatever it keeps from the old hop into `hop` first: every key the
    /// new hop says nothing about (`note`, `after`) is taken out of the block. Each key that
    /// stays is set where it already sits, so the comments around the block survive, and
    /// turning a declared hop into a linked one, or back, takes the other's keys out.
    ///
    /// An id no block carries is refused, and so is renaming onto another hop's id; renaming a
    /// block to the id it has, or to another spelling of it, is no collision.
    #[cfg(test)]
    pub fn update_hop(path: &Path, id: &str, hop: &Hop) -> Result<(), ConfigError> {
        let hop = &written(hop, None)?;
        edit_file(path, |doc| put_hop(doc, id, hop))
    }

    /// Change the hop whose id is `id` in the file at `path`: `change` gets the hop as the file
    /// holds it once the file's lock is taken, and returns the hop to write over it, as
    /// `Config::update_hop` takes it. A change made from a hop read before the lock would
    /// write back what another writer changed in between; this one cannot. An id no block
    /// carries is refused, and so is what `change` refuses.
    pub fn edit_hop(
        path: &Path,
        id: &str,
        change: impl FnOnce(&Hop) -> Result<Hop, ConfigError>,
    ) -> Result<(), ConfigError> {
        edit_file(path, |doc| {
            let held = Config::parse(&doc.to_string())?;
            let old = held.hop(id).ok_or_else(|| HOPS.missing(id))?;
            let hop = written(&change(old)?, Some(old))?;
            put_hop(doc, id, &hop)
        })
    }

    /// Take the `[[hop]]` block whose id is `id` out of the file at `path`.
    ///
    /// The comments written right above the block go with it, and comments a blank line sets
    /// apart from it are the file's, handed to whatever the document prints next, as
    /// [`Config::remove_preset`] does. An id no block carries is refused.
    pub fn remove_hop(path: &Path, id: &str) -> Result<(), ConfigError> {
        edit_file(path, |doc| HOPS.remove(doc, id))
    }

    /// Put the `[[hop]]` block whose id is `id` at position `to` among all the hops of the file
    /// at `path`, counted from 0; a position past the end puts it last.
    ///
    /// The block keeps its own keys and comments; the blocks round it keep theirs. An id no
    /// block carries is refused.
    pub fn move_hop(path: &Path, id: &str, to: usize) -> Result<(), ConfigError> {
        edit_file(path, |doc| {
            let (at, _) = HOPS.named(doc, id)?;
            let blocks = HOPS.array_mut(doc)?;
            let tables: Vec<Table> = std::mem::take(blocks).into_iter().collect();
            // The document prints its tables in the order of the positions they were read at,
            // so the places the blocks held are handed out again in the new order. What sits
            // above a block is the block's own only from its last blank line down; the spacing
            // and the comments a blank line sets apart stay with the place.
            let places: Vec<Option<isize>> = tables.iter().map(Table::position).collect();
            let above: Vec<(String, String)> = tables
                .iter()
                .map(|table| {
                    let (place, own) = prefix_of(table).split_at(own_from(prefix_of(table)));
                    (place.to_string(), own.to_string())
                })
                .collect();
            let mut order: Vec<usize> = (0..tables.len()).collect();
            let moved = order.remove(at);
            order.insert(to.min(order.len()), moved);
            let mut kept: Vec<Option<Table>> = tables.into_iter().map(Some).collect();
            for (now, &was) in order.iter().enumerate() {
                let mut table = kept[was].take().expect("each block is placed once");
                table.set_position(places[now]);
                table
                    .decor_mut()
                    .set_prefix(format!("{}{}", above[now].0, above[was].1));
                blocks.push(table);
            }
            Ok(())
        })
    }
}

/// The `[[hop]]` blocks, each found by its id: its `name`, else its `device`, without the blanks
/// round it.
pub(super) const HOPS: Blocks = Blocks {
    kind: "hop",
    name_of: |table| {
        let id = table.get("name").or_else(|| table.get("device"))?;
        Some(id.as_str()?.trim())
    },
    same: same_name,
};

/// Write `hop` over the block of `doc` whose id is `id`, unless another block has its new id.
fn put_hop(doc: &mut DocumentMut, id: &str, hop: &Hop) -> Result<(), ConfigError> {
    let (at, _) = HOPS.named(doc, id)?;
    HOPS.refuse_taken(doc, hop.id(), Some(at))?;
    write_hop(HOPS.at_mut(doc, at, id)?, hop);
    Ok(())
}

/// Whether `hop` names the device `name` under `key`.
fn holds(hop: &dyn TableLike, key: &str, name: &str) -> bool {
    hop.get(key)
        .and_then(Item::as_str)
        .is_some_and(|held| same_name(held, name))
}

/// Whether a hop of `doc` links the device `name` or follows it.
fn names_in_hops(doc: &DocumentMut, name: &str) -> bool {
    HOPS.all(doc)
        .into_iter()
        .any(|hop| holds(hop, "device", name) || holds(hop, "after", name))
}

/// Give every `device` and `after` of the hops of `doc` that names the device `old` its new name,
/// `new`. Refused where a hop links the device and another hop has the new name already, since the
/// two would then have one name.
pub(super) fn rename_in_hops(
    doc: &mut DocumentMut,
    old: &str,
    new: &str,
) -> Result<(), ConfigError> {
    if !names_in_hops(doc, old) {
        return Ok(());
    }
    let hops = HOPS.all(doc);
    if hops.iter().any(|hop| holds(*hop, "device", old)) {
        let clash = hops
            .iter()
            .filter(|hop| !holds(**hop, "device", old))
            .filter_map(|hop| (HOPS.name_of)(*hop))
            .find(|id| same_name(id, new));
        if let Some(clash) = clash {
            return Err(HOPS.taken(clash));
        }
    }
    for table in HOPS.array_mut(doc)?.iter_mut() {
        for key in ["device", "after"] {
            if holds(table, key, old) {
                set_block_key(table, key, new.trim());
            }
        }
    }
    Ok(())
}

/// Let the hops of `doc` go of the removed device `name`: a hop that links it becomes a declared
/// one of `kind` under the same name, in the same place, and an `after` that names it is taken out.
pub(super) fn unlink_in_hops(doc: &mut DocumentMut, name: &str, kind: HopKind) {
    if !names_in_hops(doc, name) {
        return;
    }
    let Ok(hops) = HOPS.array_mut(doc) else {
        return;
    };
    for table in hops.iter_mut() {
        let after = table.get("after").and_then(Item::as_str);
        if after.is_some_and(|after| same_name(after, name)) {
            table.remove("after");
        }
        let device = table.get("device").and_then(Item::as_str);
        if device.is_some_and(|device| same_name(device, name)) {
            declare(table, kind);
        }
    }
}

/// Turn the `device` key of `table` into `name` and `kind`, where it stands and with the comments
/// round it.
fn declare(table: &mut Table, kind: HopKind) {
    let keys: Vec<String> = table.iter().map(|(key, _)| key.to_string()).collect();
    let entries: Vec<(Key, Item)> = keys
        .iter()
        .filter_map(|key| table.remove_entry(key))
        .collect();
    for (key, mut item) in entries {
        if key.get() != "device" {
            table.insert_formatted(&key, item);
            continue;
        }
        if let Some(value) = item.as_value_mut() {
            let decor = value.decor().clone();
            *value = Value::from(value.as_str().unwrap_or_default().trim());
            *value.decor_mut() = decor;
        }
        let name = Key::new("name").with_leaf_decor(key.leaf_decor().clone());
        table.insert_formatted(&name, item);
        table.insert("kind", Item::Value(Value::from(kind.name())));
    }
}

/// Why `why` makes no name for a hop, in words.
pub(super) fn name_refusal(why: NameError) -> String {
    match why {
        NameError::Blank => "a hop needs a name or a device".to_string(),
        NameError::TooLong(length) => {
            format!("a hop's name is at most {NAME_MAX} characters, not {length}")
        }
        NameError::Control => {
            "a hop's name cannot hold a control character, such as a newline or a tab".to_string()
        }
    }
}

/// `text` as a hop writer puts a name or a device in the file: without the blanks round it, or
/// the error saying why it is none.
fn written_name(text: &str) -> Result<String, ConfigError> {
    checked_name(text)
        .map(str::to_string)
        .map_err(|why| ConfigError::Parse(name_refusal(why)))
}

/// `text` as a hop writer puts the optional line `key` in the file: without the blanks round it,
/// and `None` for blanks alone, which says nothing at all.
///
/// A control character is refused, as in a name: the line is printed on terminals. One in `held`,
/// the line the file has now, is kept, so that a hop written by hand can still be edited.
fn written_line(
    key: &str,
    text: &Option<String>,
    held: Option<&str>,
) -> Result<Option<String>, ConfigError> {
    let Some(line) = text
        .as_deref()
        .map(str::trim)
        .filter(|line| !line.is_empty())
    else {
        return Ok(None);
    };
    if line.chars().any(char::is_control) && Some(line) != held {
        return Err(ConfigError::Parse(format!(
            "a hop's {key} cannot hold a control character, such as a newline or a tab"
        )));
    }
    Ok(Some(line.to_string()))
}

/// `hop` as a writer puts it in the file over `held` (none for a new hop), or the error saying why
/// it cannot be written.
fn written(hop: &Hop, held: Option<&Hop>) -> Result<Hop, ConfigError> {
    let what = match &hop.what {
        HopWhat::Declared { kind, name } => HopWhat::Declared {
            kind: *kind,
            name: written_name(name)?,
        },
        HopWhat::Linked { device } => HopWhat::Linked {
            device: written_name(device)?,
        },
    };
    Ok(Hop {
        what,
        note: written_line("note", &hop.note, held.and_then(|h| h.note.as_deref()))?,
        after: written_line("after", &hop.after, held.and_then(|h| h.after.as_deref()))?,
    })
}

/// Write the keys a hop is configured by into `table`: `name` and `kind`, or `device`, then
/// `note` and `after` where they say something, and none of the keys of the other sort or the
/// ones that say nothing.
///
/// Each key is set where it already sits, keeping the comments around it, by [`set_block_key`].
fn write_hop(table: &mut Table, hop: &Hop) {
    match &hop.what {
        HopWhat::Declared { kind, name } => {
            table.remove("device");
            set_block_key(table, "name", name.as_str());
            set_block_key(table, "kind", kind.name());
        }
        HopWhat::Linked { device } => {
            table.remove("name");
            table.remove("kind");
            set_block_key(table, "device", device.as_str());
        }
    }
    set_or_remove(table, "note", hop.note.as_deref());
    set_or_remove(table, "after", hop.after.as_deref());
}
