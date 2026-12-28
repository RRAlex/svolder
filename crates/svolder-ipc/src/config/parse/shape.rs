// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A value of the wrong shape in a file, in the words of the file: which key, what it must be and
//! what is there. The parser's own words name the types the program reads the file into.

use serde::de::DeserializeOwned;
use toml_edit::{Document, Item, Table, TableLike, Value};

/// The value a refusal is about.
struct Place {
    /// The key as a person names it: `tui.mouse`, `[[device]] udid`.
    name: String,
    /// The key as a table's header names it: `device.inputs`.
    header: String,
    /// What is there: `a whole number`.
    found: String,
    /// Where the list is that the value is an entry of.
    list: Option<std::ops::Range<usize>>,
}

/// What `e`, met as `text` was read as a `T`, says of a value, in words that name its key:
/// `tui.mouse must be true or false, not text`. `None` where `e` is about no value: a line that is
/// no TOML, a key given twice.
pub(in crate::config) fn wrong_shape<T: DeserializeOwned>(
    e: &toml::de::Error,
    text: &str,
) -> Option<String> {
    let message = e.message();
    let span = e.span()?;
    let place = place_at(text, span.start);
    // No document holds a number of too many digits, so its place is looked for with another there.
    let long = place.is_none() && message.starts_with("invalid type: integer");
    let place = match long {
        true => place_at(&with(text, &span, "0")?, span.start)?,
        false => place?,
    };
    let Place { name, found, .. } = &place;
    if let Some(field) = message.strip_prefix("missing field ") {
        return Some(format!("{name} has no {}", field.trim_matches('`')));
    }
    if let Some(list) = &place.list {
        // What the list's own key takes is what the parser says of a number in its place.
        let instead = refusal_with::<T>(text, list, "0")?;
        let list = place_at(text, list.start)?;
        let entry = takes(message, &place)?;
        return Some(match takes(&instead, &list)?.as_str() {
            "a list" => format!("each entry of {} must be {entry}, not {found}", list.name),
            table => format!("{} must be {table}, not a list", list.name),
        });
    }
    let must = match message == "wanted string or table" {
        // One of a few words, which the parser lists when it finds another word there.
        true => takes(&refusal_with::<T>(text, &span, "\"\"")?, &place)?,
        false => takes(message, &place)?,
    };
    let found = match message {
        word if word.starts_with("unknown variant ") => "another word",
        number if number.starts_with("invalid value: integer") => "one out of its range",
        _ if long && must.ends_with("number") => "one out of its range",
        _ => found,
    };
    Some(format!("{name} must be {must}, not {found}"))
}

/// What the parser says of `text` with `value` in the place of `span`.
fn refusal_with<T: DeserializeOwned>(
    text: &str,
    span: &std::ops::Range<usize>,
    value: &str,
) -> Option<String> {
    let refused = toml::from_str::<T>(&with(text, span, value)?).err()?;
    Some(refused.message().to_string())
}

/// `text` with `value` in the place of `span`.
fn with(text: &str, span: &std::ops::Range<usize>, value: &str) -> Option<String> {
    Some(format!(
        "{}{value}{}",
        text.get(..span.start)?,
        text.get(span.end..)?
    ))
}

/// What the key at `place` takes, from what the parser's `message` expected there.
fn takes(message: &str, place: &Place) -> Option<String> {
    let (_, expected) = message.rsplit_once(", expected ")?;
    if message.starts_with("unknown variant ") {
        return Some(expected.replace('`', "\""));
    }
    Some(match expected {
        "a string" => "text in quotes".to_string(),
        "a boolean" => "true or false".to_string(),
        "a sequence" if BLOCKS.contains(&place.header.as_str()) => {
            format!("one or more [[{}]] blocks", place.header)
        }
        "a sequence" => "a list".to_string(),
        "f32" | "f64" => "a number".to_string(),
        "i8" | "i16" | "i32" | "i64" | "u8" | "u16" | "u32" | "u64" | "usize" => {
            "a whole number".to_string()
        }
        table if table == "a map" || table.starts_with("struct ") => {
            format!("a table, [{}]", place.header)
        }
        words => words.to_string(),
    })
}

/// The keys of the file that hold blocks, one `[[key]]` each.
const BLOCKS: [&str; 4] = ["device", "preset", "scene", "hop"];

/// The innermost value of `text` that holds byte `at`.
fn place_at(text: &str, at: usize) -> Option<Place> {
    let doc = Document::parse(text).ok()?;
    in_table(
        doc.as_table(),
        at,
        &Place {
            name: String::new(),
            header: String::new(),
            found: String::new(),
            list: None,
        },
    )
}

/// [`place_at`] among the keys of `table`, which stands at `parent`.
fn in_table(table: &dyn TableLike, at: usize, parent: &Place) -> Option<Place> {
    let joined = |before: &str, key: &str| match before {
        "" => key.to_string(),
        _ if before.ends_with(']') => format!("{before} {key}"),
        _ => format!("{before}.{key}"),
    };
    table.iter().find_map(|(key, item)| {
        let place = Place {
            name: joined(&parent.name, key),
            header: joined(&parent.header, key),
            found: kind_of(item),
            list: None,
        };
        in_item(item, at, place)
    })
}

/// [`place_at`] in `item`, which stands at `place`.
fn in_item(item: &Item, at: usize, place: Place) -> Option<Place> {
    let block = |place: &Place| Place {
        name: format!("[[{}]]", place.header),
        header: place.header.clone(),
        found: "a table".to_string(),
        list: None,
    };
    let holds = |span: Option<std::ops::Range<usize>>| span.is_some_and(|span| span.contains(&at));
    match item {
        Item::None => None,
        Item::ArrayOfTables(blocks) => {
            let place = block(&place);
            blocks.iter().find_map(|table: &Table| {
                in_table(table, at, &place).or_else(|| holds(table.span()).then(|| block(&place)))
            })
        }
        Item::Table(table) => {
            in_table(table, at, &place).or_else(|| holds(table.span()).then_some(place))
        }
        Item::Value(value) if !holds(value.span()) => None,
        Item::Value(Value::InlineTable(table)) => in_table(table, at, &place).or(Some(place)),
        Item::Value(Value::Array(array)) => {
            let inner = array.iter().find_map(|entry| match entry {
                Value::InlineTable(table) => in_table(table, at, &block(&place)),
                entry => holds(entry.span()).then(|| Place {
                    name: place.name.clone(),
                    header: place.header.clone(),
                    found: kind_of(&Item::Value(entry.clone())),
                    list: array.span(),
                }),
            });
            inner.or(Some(place))
        }
        Item::Value(_) => Some(place),
    }
}

/// What `item` is, in plain words. A text is not quoted: it may be a passphrase or a token.
fn kind_of(item: &Item) -> String {
    match item {
        Item::Value(Value::String(_)) => "text".to_string(),
        Item::Value(Value::Integer(_)) => "a whole number".to_string(),
        Item::Value(Value::Float(_)) => "a number with a point".to_string(),
        Item::Value(Value::Boolean(on)) => on.value().to_string(),
        Item::Value(Value::Datetime(_)) => "a date".to_string(),
        Item::Value(Value::Array(_)) => "a list".to_string(),
        _ => "a table".to_string(),
    }
}
