// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The daemon's stderr log: one level, read once from `RUST_LOG` or `-v`. Whatever a line says,
//! it stays one line (or indented continuations) of bounded length with no control character, and
//! the log file the daemon writes of its own has a bounded size.

use std::os::fd::{AsRawFd, RawFd};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use svolder_proto::{Message, function::FunctionClass};

/// How much the daemon says. Ordered from quietest to loudest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    /// Only failures.
    Error = 0,
    /// Failures and things that look wrong but are survivable.
    Warn = 1,
    /// The default: lifecycle lines a user would want in a journal.
    Info = 2,
    /// Every command sent and status received.
    Debug = 3,
    /// Everything `Debug` says, reserved for finer detail later.
    Trace = 4,
}

static LEVEL: AtomicU8 = AtomicU8::new(Level::Info as u8);

/// Whether each line carries its own timestamp: not when the journal stamps it.
static STAMPED: AtomicBool = AtomicBool::new(true);

/// Where stderr goes, as the `version` reply says: a file's path, or `journal`.
static TARGET: OnceLock<Option<String>> = OnceLock::new();

/// What the reply's `log` field names for the `journal`.
const JOURNAL: &str = "journal";

/// The most bytes of one message a line carries; a long refusal with its file path is under one.
const LINE_MAX: usize = 8 * 1024;

/// The file a front end that starts the daemon points its output at.
const OWN_LOG: &str = "svolderd.log";

/// The size past which that file is put aside as `svolderd.log.1`, in place of the one before:
/// months of ordinary logging.
const LOG_MAX: u64 = 16 * 1024 * 1024;

/// Set the level from `RUST_LOG`, raised to `Debug` when `-v` was given, and read where
/// stderr goes.
pub fn init(verbose: bool) {
    let journal = stderr_is_journal(
        std::env::var("JOURNAL_STREAM").ok().as_deref(),
        stderr_identity(),
    );
    STAMPED.store(!journal, Ordering::Relaxed);
    let file = std::fs::read_link("/proc/self/fd/2")
        .ok()
        .filter(|path| path.is_absolute() && path.is_file());
    let _ = TARGET.set(target_from(journal, file));
    // The transport crate prints through the same stamp.
    svolder_ble::set_logger(ble_line);
    let from_env = level_from(&std::env::var("RUST_LOG").unwrap_or_default());
    let level = if verbose {
        from_env.max(Level::Debug)
    } else {
        from_env
    };
    LEVEL.store(level as u8, Ordering::Relaxed);
}

/// The level a `RUST_LOG` value names: a bare level, or the level after `=` in a
/// `target=level` form such as `svolderd=debug`. Anything else is `Info`.
fn level_from(text: &str) -> Level {
    let word = text.rsplit('=').next().unwrap_or(text).trim();
    match word.to_ascii_lowercase().as_str() {
        "error" => Level::Error,
        "warn" => Level::Warn,
        "debug" => Level::Debug,
        "trace" => Level::Trace,
        _ => Level::Info,
    }
}

/// Whether a message at `level` is printed.
fn enabled(level: Level) -> bool {
    LEVEL.load(Ordering::Relaxed) >= level as u8
}

/// Where this daemon's stderr goes, for the `version` reply: a file's path, `journal`, or
/// nothing when it is a terminal or a pipe. Read once at start.
pub fn target() -> Option<String> {
    TARGET.get().cloned().flatten()
}

/// What the reply names for stderr: the journal when `journal`, else the file `file` that
/// stderr is open on.
fn target_from(journal: bool, file: Option<PathBuf>) -> Option<String> {
    match journal {
        true => Some(JOURNAL.to_string()),
        false => file.map(|path| path.display().to_string()),
    }
}

/// The device and inode of stderr, as `fstat(2)` reports them.
fn stderr_identity() -> Option<(u64, u64)> {
    let mut st = unsafe { std::mem::zeroed::<libc::stat>() };
    // SAFETY: `fstat` writes only into the `stat` we own.
    let rc = unsafe { libc::fstat(libc::STDERR_FILENO, &mut st) };
    // The field types differ between targets; `u64` is what `JOURNAL_STREAM` is read as.
    #[allow(clippy::unnecessary_cast)]
    let identity = (st.st_dev as u64, st.st_ino as u64);
    (rc == 0).then_some(identity)
}

/// Whether stderr is the systemd journal: `stream` is `JOURNAL_STREAM`, `device:inode` of the
/// stream systemd connected, and `stderr` is the identity of this process's stderr.
fn stderr_is_journal(stream: Option<&str>, stderr: Option<(u64, u64)>) -> bool {
    let named = stream.and_then(|text| {
        let (device, inode) = text.split_once(':')?;
        Some((device.parse::<u64>().ok()?, inode.parse::<u64>().ok()?))
    });
    named.is_some() && named == stderr
}

/// The line for `message` at `level`: the stamp and the daemon's name when there is a stamp, and
/// `warning:` or `error:` for the two levels a reader may colour. Under the journal there is
/// neither stamp nor name, since the journal tags the unit and the pid itself.
fn render(level: Level, message: &str, stamp: Option<&str>) -> String {
    let label = match level {
        Level::Error => "error: ",
        Level::Warn => "warning: ",
        _ => "",
    };
    let message = plain(message);
    match stamp {
        Some(stamp) => format!("{stamp} svolderd: {label}{message}"),
        None => format!("{label}{message}"),
    }
}

/// `message` as a line may carry it: cut at [`LINE_MAX`] bytes, a line break followed by an
/// indent so no continuation passes for a line of its own, and every other control character but
/// the tab written out (`\r`, `\u{1b}`).
fn plain(message: &str) -> String {
    let mut end = message.len().min(LINE_MAX);
    while !message.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = String::with_capacity(end);
    for c in message[..end].chars() {
        match c {
            '\n' => out.push_str("\n    "),
            '\t' => out.push(c),
            c if c.is_control() => out.extend(c.escape_default()),
            c => out.push(c),
        }
    }
    if end < message.len() {
        out.push_str(" ... (cut)");
    }
    out
}

/// Whether `target`, as [`target`] names it, is the log file of the daemon's own.
fn own_log(target: &str) -> bool {
    Path::new(target)
        .file_name()
        .is_some_and(|name| name == OWN_LOG)
}

/// Held while the log file is looked at and moved, so threads that find it full together move
/// it once.
static PUTTING_ASIDE: Mutex<()> = Mutex::new(());

/// When the file open on `stream` at `path` is past `max` bytes, move it to `<name>.1` and put a
/// new one of the same name and mode under `stream`. A stream whose file another daemon moved
/// there, or has since replaced there, goes on in the file now at `path`. Anything that fails
/// leaves the stream as it is.
fn put_aside_when_full(path: &Path, stream: RawFd, max: u64) {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let _one = crate::locks::locked(&PUTTING_ASIDE);
    let mut open = unsafe { std::mem::zeroed::<libc::stat>() };
    // SAFETY: `fstat` writes only into the `stat` we own.
    if unsafe { libc::fstat(stream, &mut open) } != 0 {
        return;
    }
    // The field types differ between targets.
    #[allow(clippy::unnecessary_cast)]
    let identity = (open.st_dev as u64, open.st_ino as u64);
    let is = |file: &std::fs::Metadata| (file.dev(), file.ino()) == identity;
    let mut aside = path.as_os_str().to_owned();
    aside.push(".1");
    match std::fs::metadata(path) {
        Ok(at_path) if is(&at_path) => {
            if at_path.len() <= max || std::fs::rename(path, &aside).is_err() {
                return;
            }
        }
        // Moved aside, or its name since taken by a later file.
        _ if open.st_nlink == 0 || std::fs::metadata(&aside).is_ok_and(|file| is(&file)) => {}
        _ => return,
    }
    let Ok(new) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .mode(open.st_mode & 0o777)
        .open(path)
    else {
        return;
    };
    // SAFETY: both descriptors are open; `stream` then names the new file.
    unsafe { libc::dup2(new.as_raw_fd(), stream) };
}

/// Print `line`, preceded by the local time unless the journal stamps it.
fn print(line: impl FnOnce(Option<&str>) -> String) {
    let stamp = STAMPED
        .load(Ordering::Relaxed)
        .then(|| svolder_ipc::clock::local_stamp(SystemTime::now()));
    eprintln!("{}", line(stamp.as_deref()));
    if let Some(Some(file)) = TARGET.get()
        && own_log(file)
    {
        put_aside_when_full(Path::new(file), libc::STDERR_FILENO, LOG_MAX);
    }
}

/// Print one line, prefixed with the daemon's name, when `level` is enabled.
fn emit(level: Level, message: &str) {
    #[cfg(test)]
    if hold(level, message) {
        return;
    }
    if enabled(level) {
        print(|stamp| render(level, message, stamp));
    }
}

/// A line from the transport crate, which names itself; a warning carries `warning:`.
fn ble_line(level: svolder_ble::LogLevel, text: &str) {
    let label = match level {
        svolder_ble::LogLevel::Warn => "warning: ",
        svolder_ble::LogLevel::Info => "",
    };
    let text = plain(text);
    print(|stamp| match stamp {
        Some(stamp) => format!("{stamp} svolder-ble: {label}{text}"),
        None => format!("svolder-ble: {label}{text}"),
    });
}

#[cfg(test)]
thread_local! {
    /// The lines this thread's log has been asked to keep instead of print, with the level each
    /// was said at. It is per thread: a test that reads it runs on a current-thread runtime,
    /// where every task it spawns runs on that thread too.
    static HELD: std::cell::RefCell<Option<Vec<(Level, String)>>> =
        const { std::cell::RefCell::new(None) };
}

/// Keep what this thread's log says from now on, instead of printing it.
#[cfg(test)]
pub fn hold_lines() {
    HELD.with(|held| *held.borrow_mut() = Some(Vec::new()));
}

/// Every line this thread's log has kept since [`hold_lines`], with its level.
#[cfg(test)]
pub fn held_lines() -> Vec<(Level, String)> {
    HELD.with(|held| held.borrow().clone().unwrap_or_default())
}

/// Keep `message` when this thread holds lines; says whether it did.
#[cfg(test)]
fn hold(level: Level, message: &str) -> bool {
    HELD.with(|held| match held.borrow_mut().as_mut() {
        Some(lines) => {
            lines.push((level, message.to_string()));
            true
        }
        None => false,
    })
}

/// Report a failure.
pub fn error(message: &str) {
    emit(Level::Error, message);
}

/// Report something survivable that looks wrong.
pub fn warn(message: &str) {
    emit(Level::Warn, message);
}

/// Report a lifecycle event.
pub fn info(message: &str) {
    emit(Level::Info, message);
}

/// Report a detail useful when something is being debugged.
pub fn debug(message: &str) {
    emit(Level::Debug, message);
}

/// Log one decoded message at `Debug`, as its id, wire type and value.
///
/// `direction` reads `->` for a command the daemon sent and `<-` for a status it received.
/// The frame bytes themselves are not visible outside `Session`, so they are not logged.
pub fn message(direction: &str, device: &str, m: &Message) {
    if enabled(Level::Debug) {
        print(|stamp| render(Level::Debug, &message_line(direction, device, m), stamp));
    }
}

/// The words of [`message`]. The value of the passphrase function is left out: it is the code.
fn message_line(direction: &str, device: &str, m: &Message) -> String {
    let value = match m.id.class() {
        FunctionClass::Sensitive => "(not shown)".to_string(),
        FunctionClass::Normal | FunctionClass::Restricted => m.value.to_string(),
    };
    format!(
        "{device} {direction} {} {} {value}",
        m.id,
        m.value.value_type()
    )
}

#[cfg(test)]
mod tests;
