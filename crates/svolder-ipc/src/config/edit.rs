// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! How a writer changes the file: read it as a TOML document, edit it, check it still
//! parses and put it back atomically; and the key-level edits that keep every comment,
//! blank line and commented-out default round the keys they touch.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use toml_edit::{
    Array, ArrayOfTables, Decor, DocumentMut, InlineTable, Item, Key, KeyMut, RawString, Table,
    TableLike, Value,
};

use super::flock::{self, Wait};
use super::template::commented_line;
use super::{Config, ConfigError};

/// How many temporary names a save tries before giving up on finding a free one.
const TMP_TRIES: u32 = 16;

/// How many symbolic links one file's name is followed through, as many as the kernel follows.
const LINKS_MAX: u32 = 40;

/// How long a writer waits for another svolder writing the same file before it gives up.
const LOCK_WAIT: Duration = Duration::from_secs(2);

std::thread_local! {
    /// Whether the writers on this thread refuse a file that is not there.
    static FILE_MUST_EXIST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Run `write` with every file writer on this thread refusing an absent file
/// ([`ConfigError::Gone`]) instead of starting one from the template. The check is made under
/// the file's lock, where the read is, so a file deleted at any moment before it is never made
/// again.
pub(super) fn while_file_must_exist<T>(write: impl FnOnce() -> T) -> T {
    struct Reset(bool);
    impl Drop for Reset {
        fn drop(&mut self) {
            FILE_MUST_EXIST.with(|flag| flag.set(self.0));
        }
    }
    let _reset = Reset(FILE_MUST_EXIST.with(|flag| flag.replace(true)));
    write()
}

/// Counts the temporary names this process has used, so two saves in one process never
/// pick the same one.
static TMP_COUNTER: AtomicU32 = AtomicU32::new(0);

/// Read the file at `path`, edit it as a TOML document, and write it back.
///
/// An absent file starts from [`Config::template`], so the first thing to write a
/// configuration leaves a whole commented one behind rather than a bare `schema` key, and the
/// parent directory is made if it is not there. What `edit` produced is parsed again with
/// [`Config::parse`] before it replaces the file, so a writer can never leave behind a
/// configuration the next run refuses to load. An existing file whose edited text equals what
/// was read is not written at all: its mtime stays. A list of named blocks the file holds inline
/// is written as blocks by an edit that changes it ([`into_blocks`]), and by no other.
///
/// The read, the edit and the write hold an exclusive lock on `<file>.lock` beside the file
/// ([`lock`]), waiting up to two seconds for another svolder's, so two writers take
/// turns and neither loses the other's change; a wait that runs out fails naming the file. Where
/// no lock file can be had (a directory the user cannot write, a read-only filesystem), the write
/// goes on without one and fails, or not, as it would anyway. The wait is a plain sleep, so a
/// caller with a screen to keep live (the TUI) runs the write off its event loop. A file its
/// owner cannot write is refused ([`ConfigError::ReadOnly`]), unless the edit would not change it.
pub(super) fn edit_file(
    path: &Path,
    edit: impl FnOnce(&mut DocumentMut) -> Result<(), ConfigError>,
) -> Result<(), ConfigError> {
    edit_file_private(path, |doc| edit(doc).map(|()| false)).map(|_| ())
}

/// [`edit_file`] for an edit that says whether it put a secret in the file (`true`): a file that
/// others can read is then written at 0600 (the temporary file is opened with it, so the secret
/// is never in a readable file). Answers whether the mode was tightened.
pub(super) fn edit_file_private(
    path: &Path,
    edit: impl FnOnce(&mut DocumentMut) -> Result<bool, ConfigError>,
) -> Result<bool, ConfigError> {
    if !FILE_MUST_EXIST.with(std::cell::Cell::get) {
        make_parent(path)?;
    }
    let held = lock(path)?;
    let (text, existed) = match std::fs::read_to_string(path) {
        Ok(text) => (text, true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if FILE_MUST_EXIST.with(std::cell::Cell::get) {
                return Err(ConfigError::Gone(path.to_path_buf()));
            }
            (Config::template(), false)
        }
        Err(e) => return Err(ConfigError::Io(path.to_path_buf(), e)),
    };
    #[cfg(test)]
    super::tests::after_read(path);
    let mut doc = text.parse::<DocumentMut>().map_err(|e| {
        let message = crate::error::without_value(e.message());
        ConfigError::Parse(match e.span() {
            Some(span) => {
                let (line, column) = crate::error::line_and_column(&text, span.start);
                format!("TOML parse error at line {line}, column {column}: {message}")
            }
            None => format!("TOML parse error: {message}"),
        })
    })?;
    let unedited = doc.clone();
    let secret = edit(&mut doc)?;
    let written = doc.to_string();
    Config::parse(&written)?;
    if existed && (written == text || written == with_blocks_of(unedited, &doc)) {
        return Ok(false);
    }
    refuse_read_only(path)?;
    if held.is_some() {
        take_away_left_overs(path);
    }
    let readable = secret && existed && readable_by_others(path);
    write_atomically_as(path, &written, readable)?;
    Ok(readable)
}

/// The keys whose blocks the writers find by name.
const BLOCK_KINDS: [&str; 4] = ["device", "preset", "scene", "hop"];

/// What `before` reads with every list written as blocks that `after` holds as blocks: the text
/// of `after` where the edit between the two changed nothing else.
fn with_blocks_of(mut before: DocumentMut, after: &DocumentMut) -> String {
    for kind in BLOCK_KINDS {
        if after.get(kind).is_some_and(Item::is_array_of_tables) {
            into_blocks(&mut before, kind);
        }
    }
    before.to_string()
}

/// Write the list `kind` of `doc`, where the file holds it inline (`device = [{ … }]`), as
/// `[[device]]` blocks, which is what a writer adds to, changes and takes out. Every comment goes
/// along: one above an entry leads its block, one beside a value stays beside it, and what stands
/// above the whole list is the file's, set apart from the first block by a blank line.
fn into_blocks(doc: &mut DocumentMut, kind: &str) {
    let inline = doc.get(kind).and_then(Item::as_array);
    if !inline.is_some_and(|list| list.iter().all(Value::is_inline_table)) {
        return;
    }
    let Some((key, Item::Value(Value::Array(list)))) = doc.as_table_mut().remove_entry(kind) else {
        return;
    };
    // What leads the next block.
    let mut lead = set_apart(comments(text_of(key.leaf_decor().prefix())));
    let mut blocks = ArrayOfTables::new();
    for entry in &list {
        let Some(inline) = entry.as_inline_table() else {
            continue;
        };
        let above = beside_last(&mut blocks, text_of(entry.decor().prefix()));
        lead.push_str(&comments(above));
        let (mut table, after) = block_of(inline);
        table.decor_mut().set_prefix(format!("\n{lead}"));
        blocks.push(table);
        let after = comments(&after) + &comments(text_of(entry.decor().suffix()));
        lead = set_apart(after);
    }
    let after = beside_last(&mut blocks, text_of(Some(list.trailing())));
    lead.push_str(&comments(after));
    lead.push_str(&comments(text_of(list.decor().suffix())));
    if !lead.is_empty() {
        let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
        doc.set_trailing(format!("{lead}{trailing}"));
    }
    if !blocks.is_empty() {
        doc.insert(kind, Item::ArrayOfTables(blocks));
    }
}

/// An entry of an inline list as a block, with the comments among its keys where they stood; and
/// what stands after its last value, which no key follows.
fn block_of(entry: &InlineTable) -> (Table, String) {
    // What stands before each value's key, and after the last value.
    let mut runs = vec![String::new()];
    for_each_value(&mut entry.clone(), &mut |key, value| {
        if let Some(run) = runs.last_mut() {
            run.push_str(text_of(key.leaf_decor().prefix()));
        }
        runs.push(text_of(value.decor().suffix()).to_string());
    });
    if let Some(run) = runs.last_mut() {
        run.push_str(text_of(Some(entry.trailing())));
    }
    let above = |at: usize| match at {
        0 => runs[0].as_str(),
        _ => beside(&runs[at]).1,
    };
    let mut table = entry.clone().into_table();
    let mut at = 0;
    for_each_value(&mut table, &mut |mut key, value| {
        key.leaf_decor_mut().clear();
        key.leaf_decor_mut().set_prefix(comments(above(at)));
        at += 1;
        value.decor_mut().clear();
        if let Some(line) = beside(&runs[at]).0 {
            value.decor_mut().set_suffix(format!(" {line}"));
        }
    });
    (table, above(at).to_string())
}

/// Run `each` on every key and value of `table` in order, those of its dotted keys
/// (`inputs.1 = …`) in their place.
fn for_each_value(table: &mut dyn TableLike, each: &mut dyn FnMut(KeyMut<'_>, &mut Value)) {
    for (key, item) in table.iter_mut() {
        let dotted = item.as_table_like().is_some_and(TableLike::is_dotted);
        if dotted {
            if let Some(inner) = item.as_table_like_mut() {
                for_each_value(inner, each);
            }
        } else if let Some(value) = item.as_value_mut() {
            each(key, value);
        }
    }
}

/// The comment on the first line of `run`, the text after a value, which is about that value; and
/// the rest of the run.
fn beside(run: &str) -> (Option<&str>, &str) {
    let (line, rest) = run.split_once('\n').unwrap_or((run, ""));
    match line.trim() {
        line if line.starts_with('#') => (Some(line), rest),
        _ => (None, run),
    }
}

/// `run` is what follows an entry's comma: a comment on that line is about the entry before, so it
/// goes beside the last value of the last of `blocks`, unless one is there. Answers the rest of
/// the run.
fn beside_last<'a>(blocks: &mut ArrayOfTables, run: &'a str) -> &'a str {
    let (Some(line), rest) = beside(run) else {
        return run;
    };
    let last = blocks.len().checked_sub(1);
    let Some(table) = last.and_then(|at| blocks.get_mut(at)) else {
        return run;
    };
    let mut values = 0;
    let mut taken = false;
    for_each_value(table, &mut |_, value| {
        values += 1;
        taken = value.decor().suffix().is_some();
    });
    if values == 0 || taken {
        return run;
    }
    for_each_value(table, &mut |_, value| {
        values -= 1;
        if values == 0 {
            value.decor_mut().set_suffix(format!(" {line}"));
        }
    });
    rest
}

/// The text of a run of decoration, none for one that says nothing.
fn text_of(run: Option<&RawString>) -> &str {
    run.and_then(RawString::as_str).unwrap_or_default()
}

/// The comment lines of `run`, each on a line of its own, with a blank line wherever the run has
/// one or more between two of them or after the last.
fn comments(run: &str) -> String {
    let mut kept = String::new();
    let mut blank = false;
    for line in run.split_inclusive('\n') {
        let comment = line.trim();
        if comment.starts_with('#') {
            if blank && !kept.is_empty() {
                kept.push('\n');
            }
            kept.push_str(comment);
            kept.push('\n');
            blank = false;
        } else if line.ends_with('\n') {
            blank = true;
        }
    }
    match blank {
        true => set_apart(kept),
        false => kept,
    }
}

/// `comments` with a blank line after them, so that they are not the next block's own.
fn set_apart(mut comments: String) -> String {
    if !comments.is_empty() && !comments.ends_with("\n\n") {
        comments.push('\n');
    }
    comments
}

/// Whether group or others can read or write the file at `path`.
fn readable_by_others(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|meta| meta.permissions().mode() & 0o077 != 0)
}

/// Refuse a file whose owner cannot write it (`chmod 444`): a configuration made read-only is
/// read-only on purpose, and a writer leaves it as it is rather than replace it.
fn refuse_read_only(path: &Path) -> Result<(), ConfigError> {
    use std::os::unix::fs::PermissionsExt;
    match std::fs::metadata(path) {
        Ok(meta) if meta.permissions().mode() & 0o200 == 0 => {
            Err(ConfigError::ReadOnly(path.to_path_buf()))
        }
        _ => Ok(()),
    }
}

/// Make the directory `path` sits in, at 0700, for the lock file and the file itself.
pub(super) fn make_parent(path: &Path) -> Result<(), ConfigError> {
    use std::os::unix::fs::DirBuilderExt;
    let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    else {
        return Ok(());
    };
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(parent)
        .map_err(|e| ConfigError::Io(parent.to_path_buf(), e))
}

/// The lock `path`'s writers take turns on, waiting up to [`LOCK_WAIT`]; `None` where no lock
/// file can be had, and the write goes on without one. It lies beside the file the write changes,
/// so a writer that comes through a link meets one that was given the file itself.
pub(super) fn lock(path: &Path) -> Result<Option<flock::Held>, ConfigError> {
    let file = written_to(path).unwrap_or_else(|_| path.to_path_buf());
    match flock::lock_beside(&file, Wait::Until(LOCK_WAIT)) {
        Ok(held) => Ok(Some(held)),
        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
            Err(ConfigError::Busy(path.to_path_buf()))
        }
        Err(_) => Ok(None),
    }
}

/// Take away the temporary files that writes cut off half way (a kill, a power cut) left beside
/// the file a write to `path` changes: they hold the codes and the broker's password. Only for a
/// caller that holds the file's lock, since no other write is then under way. Only a plain file
/// named as [`create_tmp`] names one is taken; whatever stays in the way is left.
fn take_away_left_overs(path: &Path) {
    let Ok(file) = written_to(path) else {
        return;
    };
    let Some(name) = file.file_name().and_then(|name| name.to_str()) else {
        return;
    };
    let dir = file
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let left = entry
            .file_name()
            .to_str()
            .is_some_and(|other| is_temporary_of(other, name));
        // The type of the entry itself: a link is not followed.
        if left && entry.file_type().is_ok_and(|kind| kind.is_file()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Whether `other` is `<name>.<digits>.<digits>.tmp`.
fn is_temporary_of(other: &str, name: &str) -> bool {
    let number = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
    other
        .strip_prefix(name)
        .and_then(|rest| {
            rest.strip_prefix('.')?
                .strip_suffix(".tmp")?
                .split_once('.')
        })
        .is_some_and(|(pid, n)| number(pid) && number(n))
}

/// Put `text` at `path`, through a temporary file beside it.
///
/// The text goes to a `<file name>.<pid>.<n>.tmp` in the same directory, is fsynced, and is
/// renamed over the target; the directory is fsynced after the rename, and an error from that
/// last step is ignored since the rename has already happened. A new file is created at 0600
/// whatever the umask, and one already there keeps the mode it had: the temporary file is
/// *opened* with it, so a config locked to 0600 over the four digits in it is never briefly
/// world-readable. A directory the write has to create is made at 0700. The temporary name is
/// unique to the process and the call and is created exclusively, so a concurrent save never
/// shares it and a file or symbolic link already at that name is never written through. A
/// failure before the rename removes the temporary file and reports `path`, not the
/// temporary one. A symbolic link at `path` stays one: all of the above happens to the file it
/// names ([`written_to`]), which is created where its directory is there.
pub(super) fn write_atomically(path: &Path, text: &str) -> Result<(), ConfigError> {
    write_atomically_as(path, text, false)
}

/// [`write_atomically`], with the mode narrowed to the owner's bits when `private`.
fn write_atomically_as(path: &Path, text: &str, private: bool) -> Result<(), ConfigError> {
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;

    make_parent(path)?;
    let file = written_to(path).map_err(|e| ConfigError::Io(path.to_path_buf(), e))?;
    // A file already there can carry a mode of its own, and it is read before the temporary
    // file is made rather than set on it afterwards: between the two there would be a window
    // where a config the user locked down is readable by anyone.
    let mode = match std::fs::metadata(&file) {
        Ok(meta) => Some(meta.permissions().mode()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(ConfigError::Io(path.to_path_buf(), e)),
    };
    let io_error = |e| ConfigError::Io(path.to_path_buf(), e);
    let mode = match private {
        true => Some(mode.unwrap_or(0o600) & 0o700),
        false => mode,
    };
    let parent = file
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let (tmp, mut open) = create_tmp(&file, mode).map_err(|e| {
        // Only a link can name a file in a directory `make_parent` has not just made.
        io_error(match e.kind() {
            std::io::ErrorKind::NotFound => std::io::Error::new(
                e.kind(),
                format!(
                    "it links to {}, whose directory is not there",
                    file.display()
                ),
            ),
            _ => e,
        })
    })?;
    let written = open
        .write_all(text.as_bytes())
        .and_then(|()| open.sync_all())
        .and_then(|()| std::fs::rename(&tmp, &file));
    drop(open);
    if let Err(e) = written {
        // The file is still the one that was there; the half-written one beside it is
        // not left behind to be read as a configuration of its own.
        let _ = std::fs::remove_file(&tmp);
        return Err(io_error(e));
    }
    let _ = std::fs::File::open(parent).and_then(|dir| dir.sync_all());
    Ok(())
}

/// The file a write to `path` changes: `path` itself, or what the symbolic links there name in
/// the end, whether or not that file is there.
pub(super) fn written_to(path: &Path) -> std::io::Result<PathBuf> {
    let mut at = path.to_path_buf();
    for _ in 0..LINKS_MAX {
        match std::fs::symlink_metadata(&at) {
            Ok(meta) if meta.is_symlink() => {
                // A relative target is read from the link's own directory.
                let target = std::fs::read_link(&at)?;
                at = match at.parent() {
                    Some(parent) => parent.join(target),
                    None => target,
                };
            }
            Ok(_) => return Ok(at),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(at),
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::from_raw_os_error(libc::ELOOP))
}

/// Create the temporary file for a write to `path`, and give back its name and the open file.
///
/// The name is `<file name>.<pid>.<n>.tmp` beside `path`, with `n` from a per-process
/// counter; the file is created with `create_new`, so a name already taken moves the counter
/// on, up to 16 tries, and the `AlreadyExists` of the last one is what is reported.
fn create_tmp(path: &Path, mode: Option<u32>) -> std::io::Result<(PathBuf, std::fs::File)> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let mut last = None;
    for _ in 0..TMP_TRIES {
        let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = path.with_file_name(format!("{name}.{}.{n}.tmp", std::process::id()));
        match open_tmp(&tmp, mode) {
            Ok(file) => return Ok((tmp, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => last = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last.expect("at least one try was made"))
}

/// The temporary file a write goes through, created exclusively and open for writing.
///
/// `mode` is the target's when it has one and 0600 when it does not. It is asked for on the
/// way in rather than set afterwards, and then set outright so the umask cannot narrow it: a
/// config a user locked to 0600 over the four digits in it would otherwise be a
/// world-readable file for as long as the write took. `create_new` fails with `AlreadyExists`
/// on any file or symbolic link already at `tmp`, and never writes through it. A file it
/// created but could not set the mode of is removed again.
fn open_tmp(tmp: &Path, mode: Option<u32>) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

    let mode = mode.unwrap_or(0o600);
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(mode)
        .open(tmp)?;
    if let Err(e) = file.set_permissions(std::fs::Permissions::from_mode(mode)) {
        let _ = std::fs::remove_file(tmp);
        return Err(e);
    }
    Ok(file)
}

/// One kind of named block, such as `[[preset]]`: how a writer finds, adds and removes them,
/// and the refusals that name the kind.
pub(super) struct Blocks {
    /// The key the blocks sit under, which is also what a refusal calls the kind.
    pub(super) kind: &'static str,
    /// The name of a block, as the loaded configuration spells it.
    pub(super) name_of: fn(&dyn TableLike) -> Option<&str>,
    /// Whether two names are the same block's.
    pub(super) same: fn(&str, &str) -> bool,
}

impl Blocks {
    /// The blocks of `doc`, in file order, whether the file holds them as blocks or inline.
    pub(super) fn all<'d>(&self, doc: &'d DocumentMut) -> Vec<&'d dyn TableLike> {
        match doc.as_table().get(self.kind) {
            Some(Item::ArrayOfTables(blocks)) => {
                blocks.iter().map(|block| block as &dyn TableLike).collect()
            }
            Some(Item::Value(Value::Array(list))) => list
                .iter()
                .filter_map(Value::as_inline_table)
                .map(|block| block as &dyn TableLike)
                .collect(),
            _ => Vec::new(),
        }
    }

    /// The names of the blocks of `doc`.
    pub(super) fn names(&self, doc: &DocumentMut) -> Vec<String> {
        self.all(doc)
            .into_iter()
            .filter_map(|block| (self.name_of)(block).map(str::to_string))
            .collect()
    }

    /// The first block of `doc` that carries `name`: where it sits, and its own name.
    fn find(&self, doc: &DocumentMut, name: &str) -> Option<(usize, String)> {
        let mut all = self.all(doc).into_iter().enumerate();
        all.find_map(|(at, block)| {
            let carried = (self.name_of)(block)?;
            (self.same)(carried, name).then(|| (at, carried.to_string()))
        })
    }

    /// The block of `doc` that carries `name`, as where it sits and its own name, or the
    /// refusal that says none does.
    pub(super) fn named(
        &self,
        doc: &DocumentMut,
        name: &str,
    ) -> Result<(usize, String), ConfigError> {
        self.find(doc, name).ok_or_else(|| self.missing(name))
    }

    /// Refuse `name` where a block of `doc` carries it already; `own` is where the block being
    /// written sits, which may keep its name in another spelling.
    pub(super) fn refuse_taken(
        &self,
        doc: &DocumentMut,
        name: &str,
        own: Option<usize>,
    ) -> Result<(), ConfigError> {
        match self.find(doc, name) {
            Some((at, clash)) if own != Some(at) => Err(self.taken(&clash)),
            _ => Ok(()),
        }
    }

    /// The block at `at` of `doc`, which the writer found by `name`, to write into.
    pub(super) fn at_mut<'d>(
        &self,
        doc: &'d mut DocumentMut,
        at: usize,
        name: &str,
    ) -> Result<&'d mut Table, ConfigError> {
        self.array_mut(doc)?
            .get_mut(at)
            .ok_or_else(|| ConfigError::Vanished {
                kind: self.kind,
                name: name.to_string(),
            })
    }

    /// The array of the blocks of `doc`, for a writer that has already found one in it to change:
    /// a list the file holds inline becomes blocks here.
    pub(super) fn array_mut<'d>(
        &self,
        doc: &'d mut DocumentMut,
    ) -> Result<&'d mut ArrayOfTables, ConfigError> {
        into_blocks(doc, self.kind);
        doc.as_table_mut()
            .get_mut(self.kind)
            .and_then(Item::as_array_of_tables_mut)
            .ok_or_else(|| ConfigError::Parse(format!("{} is not an array of tables", self.kind)))
    }

    /// Add `table`, already filled in, to `doc` as the last block.
    ///
    /// A file with no such block yet gets the array made by this write, so its table is the last
    /// one the document prints. Whatever the file ended with — the comments under its last table —
    /// is taken along as the block's own leading decoration, rather than being left to print
    /// after it and read as the new block's own.
    pub(super) fn push(&self, doc: &mut DocumentMut, mut table: Table) -> Result<(), ConfigError> {
        into_blocks(doc, self.kind);
        let root = doc.as_table_mut();
        if !root.contains_key(self.kind) {
            root.insert(self.kind, Item::ArrayOfTables(ArrayOfTables::new()));
            let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
            doc.set_trailing("");
            table.decor_mut().set_prefix(format!("{trailing}\n"));
        }
        self.array_mut(doc)?.push(table);
        Ok(())
    }

    /// Take the block that carries `name` out of `doc`, or refuse where none does.
    ///
    /// The comments written right above the block go with it; comments a blank line sets apart
    /// from it are the file's, and are handed to whatever the document prints next.
    pub(super) fn remove(&self, doc: &mut DocumentMut, name: &str) -> Result<(), ConfigError> {
        let (at, _) = self.named(doc, name)?;
        let taken = self.array_mut(doc)?.remove(at);
        let carried = detached(prefix_of(&taken));
        if !carried.is_empty() {
            self.hand_on(doc, at, carried)?;
        }
        Ok(())
    }

    /// Put `carried`, the comments a removed block left to the file, in front of whatever the
    /// document prints where the block at `at` was: the block that follows it, the table that
    /// follows the whole array, or the end of the file.
    fn hand_on(
        &self,
        doc: &mut DocumentMut,
        at: usize,
        carried: String,
    ) -> Result<(), ConfigError> {
        if let Some(next) = self.array_mut(doc)?.get_mut(at) {
            let own = leading(next.decor());
            next.decor_mut().set_prefix(format!("{carried}{own}"));
            return Ok(());
        }
        if let Some(step) = nested(doc.as_table(), Some(self.kind))
            && let Some(decor) = decor_at_mut(doc.as_table_mut(), &[step])
        {
            let own = leading(decor);
            decor.set_prefix(format!("{carried}{own}"));
            return Ok(());
        }
        let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
        doc.set_trailing(format!("{carried}{trailing}"));
        Ok(())
    }

    /// The refusal for a name no block carries.
    pub(super) fn missing(&self, name: &str) -> ConfigError {
        ConfigError::Missing {
            kind: self.kind,
            name: name.to_string(),
        }
    }

    /// The refusal for a name another block already carries.
    pub(super) fn taken(&self, name: &str) -> ConfigError {
        ConfigError::Taken {
            kind: self.kind,
            name: name.to_string(),
        }
    }
}

/// Set `key` in `table`, a block's, to `new` where it already sits, or at the table's end, with the
/// comments around it kept as [`set_key`] keeps them.
///
/// No run of comments is offered to [`set_key`]: the template's commented block is an example of
/// what a block looks like rather than this block's own defaults, and a block is never written
/// over it.
pub(super) fn set_block_key(table: &mut Table, key: &str, new: impl Into<Value>) {
    set_key(table, &mut String::new(), key, new.into());
}

/// [`set_block_key`] for a key that may say nothing, and is then taken out.
pub(super) fn set_or_remove(table: &mut Table, key: &str, text: Option<&str>) {
    match text {
        Some(text) => set_block_key(table, key, text),
        None => {
            table.remove(key);
        }
    }
}

/// `rows` as svolder writes a list of tables in a block: an inline array of inline tables, one per
/// line, with a trailing comma on the last one and the closing bracket on a line of its own.
pub(super) fn rows(rows: impl Iterator<Item = InlineTable>) -> Value {
    let mut array = Array::new();
    for row in rows {
        let mut value = Value::InlineTable(row);
        value.decor_mut().set_prefix("\n  ");
        array.push_formatted(value);
    }
    array.set_trailing_comma(true);
    array.set_trailing("\n");
    Value::Array(array)
}

/// The leading decoration of `table`, as the file wrote it.
pub(super) fn prefix_of(table: &Table) -> &str {
    table
        .decor()
        .prefix()
        .and_then(toml_edit::RawString::as_str)
        .unwrap_or_default()
}

/// The part of a block's leading decoration that is not the block's own: the comments a blank
/// line sets apart from its header, which explain the file rather than the block.
///
/// A run of nothing but whitespace is nobody's, and goes with the block.
fn detached(prefix: &str) -> String {
    let above = &prefix[..own_from(prefix)];
    if !above.contains('#') {
        return String::new();
    }
    format!("{}\n", above.trim_end_matches('\n'))
}

/// Where in `prefix`, the text above a block, the block's own part starts: after the last line
/// that is blank, or at the start where there is none.
pub(super) fn own_from(prefix: &str) -> usize {
    let mut at = 0;
    let mut from = 0;
    for line in prefix.split_inclusive('\n') {
        at += line.len();
        if line.trim().is_empty() {
            from = at;
        }
    }
    from
}

/// What `decor` leads its table with, or the blank line `toml_edit` writes for a table that
/// says nothing about it.
fn leading(decor: &Decor) -> String {
    decor
        .prefix()
        .and_then(toml_edit::RawString::as_str)
        .unwrap_or("\n")
        .to_string()
}

/// Set `key` to `new` in the table of `doc` that `path` names.
///
/// This is [`set_key`] with the run of comments the document prints after that table's own
/// keys handed to it, which is where a key the table carries commented out at its default is
/// found. `toml_edit` keeps that run as the leading decoration of whatever the document prints
/// next, so it is read out of there, edited, and put back.
pub(super) fn set_key_at(
    doc: &mut DocumentMut,
    path: &[&str],
    key: &str,
    new: Value,
) -> Result<(), ConfigError> {
    let after = after(doc, path);
    let mut following = read_after(doc, &after);
    let table = table_at_mut(doc.as_table_mut(), path)
        .ok_or_else(|| ConfigError::Parse(format!("{} is not a table", path.join("."))))?;
    if !set_key(table, &mut following, key, new) {
        return Ok(());
    }
    write_after(doc, &after, following);
    Ok(())
}

/// The run of comments and blank lines `after` names, as text.
fn read_after(doc: &mut DocumentMut, after: &After) -> String {
    match after {
        After::Table(steps) => decor_at_mut(doc.as_table_mut(), steps)
            .and_then(|decor| decor.prefix())
            .and_then(toml_edit::RawString::as_str)
            .unwrap_or_default()
            .to_string(),
        After::Trailing => doc.trailing().as_str().unwrap_or_default().to_string(),
        After::Nothing => String::new(),
    }
}

/// Put `following` back where `after` names.
fn write_after(doc: &mut DocumentMut, after: &After, following: String) {
    match after {
        After::Table(steps) => {
            if let Some(decor) = decor_at_mut(doc.as_table_mut(), steps) {
                decor.set_prefix(following);
            }
        }
        After::Trailing => doc.set_trailing(following),
        After::Nothing => {}
    }
}

/// Take `key` out of the table of `doc` that `path` names, and leave it documented at `value`.
///
/// Clearing a key the configuration template writes is the other half of setting it: the live
/// key goes, and the commented line the template shows it at takes its place, under the comment
/// that explains it. Setting a key and clearing it again leaves the file as it was found.
///
/// A key the table does not carry live is left exactly as it is, comment and all.
pub(super) fn clear_key_at(
    doc: &mut DocumentMut,
    path: &[&str],
    key: &str,
    value: impl Into<Value>,
) -> Result<(), ConfigError> {
    let after = after(doc, path);
    let mut following = read_after(doc, &after);
    let table = table_at_mut(doc.as_table_mut(), path)
        .ok_or_else(|| ConfigError::Parse(format!("{} is not a table", path.join("."))))?;
    let Some(head) = table
        .key(key)
        .and_then(|found| found.leaf_decor().prefix())
        .and_then(toml_edit::RawString::as_str)
        .map(str::to_string)
    else {
        table.remove(key);
        return Ok(());
    };
    let next = next_value(table, key);
    table.remove(key);
    // Everything that led the live key leads the commented line that replaces it, and what the
    // document printed next follows it, so the line lands exactly where the key was.
    let restored = format!("{head}{}", commented_line(key, value));
    match next {
        Some(next) => {
            if let Some(mut found) = table.key_mut(&next) {
                let own = found
                    .leaf_decor()
                    .prefix()
                    .and_then(toml_edit::RawString::as_str)
                    .unwrap_or_default()
                    .to_string();
                found
                    .leaf_decor_mut()
                    .set_prefix(format!("{restored}{own}"));
            }
            Ok(())
        }
        None => {
            following.insert_str(0, &restored);
            write_after(doc, &after, following);
            Ok(())
        }
    }
}

/// The key a table prints after `key`, which is the next of its own keys there is: a table
/// prints every one of its values before the first table nested under it.
fn next_value(table: &dyn TableLike, key: &str) -> Option<String> {
    let mut reached = false;
    for (name, item) in table.iter() {
        if !reached {
            reached = name == key;
            continue;
        }
        if item.is_value() {
            return Some(name.to_string());
        }
    }
    None
}

/// Set `key` in `table` to `new`, keeping whatever the file writes around it.
///
/// A key the file already carries is written through in place: the key, and so the comment and
/// blank lines above it, are never replaced, and the value's own decoration (spaces around the
/// `=`, the trailing comment) carries onto the new value — replacing the item outright, as
/// `insert` does, would drop all of that.
///
/// A key the file carries only as a commented-out line, the way [`Config::template`] writes
/// every key, takes that line's place: the comment is dropped and the live key goes where it
/// stood, under the line that explains it. That line is looked for in the decoration above each
/// of the table's own keys, then in `following` (the run the document prints after them); the
/// return value says whether `following` changed, for the caller to put back.
///
/// A key the file says nothing about at all is appended with no decoration of its own.
pub(super) fn set_key(
    table: &mut dyn TableLike,
    following: &mut String,
    key: &str,
    new: Value,
) -> bool {
    if let Some(old) = table.get_mut(key).and_then(Item::as_value_mut) {
        let decor = old.decor().clone();
        *old = new;
        *old.decor_mut() = decor;
        return false;
    }
    if matches!(table.entry(key), toml_edit::Entry::Occupied(_)) {
        // The key is taken by something no value can be written over — a table of the same
        // name — so nothing is written and nothing around it is disturbed either.
        return false;
    }
    let Some((slot, head, tail)) = commented_key(table, following, key) else {
        table.insert(key, Item::Value(new));
        return false;
    };
    // The key takes over the comment line's place: everything the decoration held above that
    // line leads the live key, and everything below it leads whatever came next.
    let formatted = Key::new(key).with_leaf_decor(Decor::new(head, " "));
    table.entry_format(&formatted).or_insert(Item::Value(new));
    match slot {
        Slot::Before(next) => {
            if let Some(mut following) = table.key_mut(&next) {
                following.leaf_decor_mut().set_prefix(tail);
            }
            move_before(table, key, &next);
            false
        }
        Slot::Following => {
            *following = tail;
            true
        }
    }
}

/// Where the commented-out line for a key was found.
pub(super) enum Slot {
    /// Above one of the table's own keys, which the live key has to be written before.
    Before(String),
    /// In the run the document prints after the table's keys, which the live key is appended
    /// in front of.
    Following,
}

/// The commented-out line for `key`, as the decoration before it and the decoration after it.
///
/// The table's own keys are looked through in the order they are printed — every value of a
/// table is printed before the first table nested under it — and then `following`.
pub(super) fn commented_key(
    table: &dyn TableLike,
    following: &str,
    key: &str,
) -> Option<(Slot, String, String)> {
    for (name, item) in table.iter() {
        if !item.is_value() {
            continue;
        }
        if let Some(prefix) = table
            .key(name)
            .and_then(|k| k.leaf_decor().prefix())
            .and_then(toml_edit::RawString::as_str)
            && let Some((head, tail)) = split_at_commented(prefix, key)
        {
            return Some((Slot::Before(name.to_string()), head, tail));
        }
    }
    let (head, tail) = split_at_commented(following, key)?;
    Some((Slot::Following, head, tail))
}

/// `text` without the line that comments `key` out, as what stood above it and what stood
/// below it, or `None` when it holds no such line.
fn split_at_commented(text: &str, key: &str) -> Option<(String, String)> {
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        if comments_out(line, key) {
            return Some((text[..at].to_string(), text[at + line.len()..].to_string()));
        }
        at += line.len();
    }
    None
}

/// Whether `line` is `key` commented out: a `#`, the key, and the `=` that would assign it.
pub(super) fn comments_out(line: &str, key: &str) -> bool {
    let Some(rest) = line.trim_start().strip_prefix('#') else {
        return false;
    };
    let Some(rest) = rest.trim_start().strip_prefix(key) else {
        return false;
    };
    rest.trim_start().starts_with('=')
}

/// Move `key` in `table` to just in front of `before`.
///
/// A table prints its values in the order they were put into it, and a key that takes a
/// commented-out line's place has to print where that line stood. Everything from `before` on
/// is taken out and put back after `key`; this moves it up while every key keeps the
/// decoration it carries.
fn move_before(table: &mut dyn TableLike, key: &str, before: &str) {
    let mut moved: Vec<(Key, Item)> = Vec::new();
    let mut reached = false;
    for (name, item) in table.iter() {
        reached |= name == before;
        if reached
            && name != key
            && item.is_value()
            && let Some(found) = table.key(name)
        {
            moved.push((found.clone(), item.clone()));
        }
    }
    for (name, _) in &moved {
        table.remove(name.get());
    }
    for (name, item) in moved {
        table.entry_format(&name).or_insert(item);
    }
}

/// Where a document keeps the run of comments and blank lines it prints after a table's own
/// keys.
enum After {
    /// The leading decoration of the table this path names — the next header the document
    /// prints, which is where `toml_edit` parks everything written between the two.
    Table(Vec<Step>),
    /// The document's own trailing decoration, for a table nothing is printed after.
    Trailing,
    /// Nowhere of its own: a dotted table's keys are printed among its parent's.
    Nothing,
}

/// One step of the path to a table: the key that names it and, for a `[[table]]` array, which
/// of its blocks.
struct Step {
    /// The key the table sits under.
    key: String,
    /// Which block of the array, for a key that names an array of tables.
    index: Option<usize>,
}

/// Where the run of comments the document prints after the keys of the table at `path` is
/// kept.
///
/// A document prints a table's keys, then the tables nested under it, then its parent's next
/// table, and so on out to the end of the file — so the run is the leading decoration of the
/// first of those there is, and the document's trailing decoration when there is none.
fn after(doc: &DocumentMut, path: &[&str]) -> After {
    let Some(table) = table_at(doc.as_table(), path) else {
        return After::Nothing;
    };
    if table.is_dotted() {
        return After::Nothing;
    }
    if let Some(step) = nested(table, None) {
        return After::Table(steps(path, step));
    }
    for depth in (0..path.len()).rev() {
        if let Some(parent) = table_at(doc.as_table(), &path[..depth])
            && let Some(step) = nested(parent, Some(path[depth]))
        {
            return After::Table(steps(&path[..depth], step));
        }
    }
    After::Trailing
}

/// The path `path` names with `last` on the end of it.
fn steps(path: &[&str], last: Step) -> Vec<Step> {
    let mut steps: Vec<Step> = path
        .iter()
        .map(|key| Step {
            key: (*key).to_string(),
            index: None,
        })
        .collect();
    steps.push(last);
    steps
}

/// The first table `table` prints under itself, or the first one it prints after the key
/// `from` when one is named.
///
/// A dotted table is passed over: its keys are printed among this table's own rather than
/// under a header of their own.
fn nested(table: &Table, from: Option<&str>) -> Option<Step> {
    let mut reached = from.is_none();
    for (name, item) in table.iter() {
        if !reached {
            reached = Some(name) == from;
            continue;
        }
        match item {
            Item::Table(nested) if !nested.is_dotted() => {
                return Some(Step {
                    key: name.to_string(),
                    index: None,
                });
            }
            Item::ArrayOfTables(array) if !array.is_empty() => {
                return Some(Step {
                    key: name.to_string(),
                    index: Some(0),
                });
            }
            _ => {}
        }
    }
    None
}

/// The table `path` names under `table`.
pub(super) fn table_at<'a>(table: &'a Table, path: &[&str]) -> Option<&'a Table> {
    match path.split_first() {
        None => Some(table),
        Some((key, rest)) => table_at(table.get(key)?.as_table()?, rest),
    }
}

/// The table `path` names under `table`, to write into.
pub(super) fn table_at_mut<'a>(
    table: &'a mut Table,
    path: &[&str],
) -> Option<&'a mut dyn TableLike> {
    fn walk<'a>(table: &'a mut dyn TableLike, path: &[&str]) -> Option<&'a mut dyn TableLike> {
        match path.split_first() {
            None => Some(table),
            Some((key, rest)) => walk(table.get_mut(key)?.as_table_like_mut()?, rest),
        }
    }
    walk(table, path)
}

/// The leading decoration of the table `path` names under `table`.
fn decor_at_mut<'a>(table: &'a mut Table, path: &[Step]) -> Option<&'a mut Decor> {
    let (step, rest) = path.split_first()?;
    let item = table.get_mut(&step.key)?;
    let next = match step.index {
        None => item.as_table_mut()?,
        Some(index) => item.as_array_of_tables_mut()?.get_mut(index)?,
    };
    if rest.is_empty() {
        Some(next.decor_mut())
    } else {
        decor_at_mut(next, rest)
    }
}
