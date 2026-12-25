// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

#[test]
fn parses_levels() {
    assert_eq!(level_from("debug"), Level::Debug);
    assert_eq!(level_from("svolderd=warn"), Level::Warn);
    assert_eq!(level_from(""), Level::Info);
    assert_eq!(level_from("ERROR"), Level::Error);
    assert_eq!(level_from(" trace "), Level::Trace);
    assert_eq!(level_from("svolderd=nonsense"), Level::Info);
    assert_eq!(level_from("info"), Level::Info);
}

#[test]
fn levels_order_from_quiet_to_loud() {
    assert!(Level::Error < Level::Warn);
    assert!(Level::Info < Level::Debug);
    assert_eq!(Level::Info.max(Level::Debug), Level::Debug);
    assert_eq!(Level::Trace.max(Level::Debug), Level::Trace);
}

/// A stamped line reads the local date and time, then the daemon's name.
#[test]
fn a_stamped_line_reads_date_time_then_the_prefix() {
    assert_eq!(
        render(Level::Info, "listening", Some("2026-10-04 18:04:26")),
        "2026-10-04 18:04:26 svolderd: listening"
    );
}

/// Under the journal there is no stamp and no name, since the journal adds both.
#[test]
fn an_unstamped_line_is_the_message() {
    assert_eq!(render(Level::Info, "listening", None), "listening");
}

/// Warnings and errors name their level after the prefix, and the other levels do not.
#[test]
fn warnings_and_errors_carry_their_label() {
    assert_eq!(
        render(Level::Warn, "slow", Some("T")),
        "T svolderd: warning: slow"
    );
    assert_eq!(render(Level::Error, "gone", None), "error: gone");
    assert_eq!(render(Level::Debug, "x", None), "x");
}

/// The journal check compares the `device:inode` pair with stderr's.
#[test]
fn the_journal_is_told_by_device_and_inode() {
    assert!(stderr_is_journal(Some("8:12345"), Some((8, 12345))));
    assert!(!stderr_is_journal(Some("8:12345"), Some((8, 99))));
    assert!(!stderr_is_journal(Some("9:12345"), Some((8, 12345))));
    assert!(!stderr_is_journal(Some("garbage"), Some((8, 12345))));
    assert!(!stderr_is_journal(None, Some((8, 12345))));
    assert!(!stderr_is_journal(Some("8:1"), None));
}

/// The reply names the journal, a file, or nothing.
#[test]
fn the_target_is_the_journal_a_file_or_nothing() {
    let file = Some(PathBuf::from(
        "/home/user/.local/state/svolder/svolderd.log",
    ));
    assert_eq!(target_from(true, file.clone()).as_deref(), Some("journal"));
    assert_eq!(
        target_from(false, file).as_deref(),
        Some("/home/user/.local/state/svolder/svolderd.log")
    );
    assert_eq!(target_from(false, None), None);
}

/// A message line names the device, the function, the type and the value.
#[test]
fn a_message_line_names_the_function_and_its_value() {
    let m = Message::command(
        svolder_proto::FunctionId::one(10),
        svolder_proto::Value::U8(42),
    );
    assert_eq!(message_line("->", "desk", &m), "desk -> 10 u8 42");
}

/// The value of the passphrase function is the code itself in a reversible form, so a log that
/// is kept or passed on never holds it, sent or received.
#[test]
fn a_passphrase_is_never_in_a_message_line() {
    let code = svolder_proto::Passphrase::from_digits([4, 8, 1, 5]).unwrap();
    let value = svolder_proto::Value::U32(code.encoded());
    for (direction, m) in [
        (
            "->",
            Message::command(svolder_proto::function::PASSPHRASE, value.clone()),
        ),
        (
            "<-",
            Message::status(svolder_proto::function::PASSPHRASE, value.clone()),
        ),
    ] {
        let line = message_line(direction, "desk", &m);
        assert!(!line.contains(&code.encoded().to_string()), "{line}");
        assert_eq!(line, format!("desk {direction} 250 u32 (not shown)"));
    }
}

/// Text from outside cannot start a line of its own or speak to the terminal: a line break
/// continues indented, and every other control character is written out.
#[test]
fn control_characters_are_written_out_and_a_break_continues_indented() {
    assert_eq!(
        render(
            Level::Info,
            "a\n2026 svolderd: forged\r\u{1b}[31mred\u{7}\tend",
            Some("T")
        ),
        "T svolderd: a\n    2026 svolderd: forged\\r\\u{1b}[31mred\\u{7}\tend"
    );
}

/// One line never carries more than [`LINE_MAX`] bytes of message.
#[test]
fn a_very_long_message_is_cut() {
    let line = render(Level::Warn, &"é".repeat(LINE_MAX), None);
    assert!(line.len() < LINE_MAX + 64, "{}", line.len());
    assert!(line.ends_with(" ... (cut)"), "{line}");
    let whole = "x".repeat(LINE_MAX);
    assert_eq!(render(Level::Info, &whole, None), whole);
}

/// A log file of the daemon's own that has grown past its bound is put aside, once, and the
/// stream goes on into a new file of the same name.
#[test]
fn a_full_log_file_is_put_aside_and_begun_anew() {
    use std::io::Write as _;
    use std::os::fd::AsRawFd;
    let dir = std::env::temp_dir().join(format!("svolderd-log-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a directory");
    let path = dir.join("svolderd.log");
    let mut stream = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .expect("the log file");
    writeln!(stream, "short").expect("a line");
    put_aside_when_full(&path, stream.as_raw_fd(), 64);
    assert!(!dir.join("svolderd.log.1").exists(), "not full yet");
    writeln!(stream, "{}", "x".repeat(100)).expect("a line");
    put_aside_when_full(&path, stream.as_raw_fd(), 64);
    writeln!(stream, "after").expect("a line");
    assert_eq!(std::fs::read_to_string(&path).expect("new"), "after\n");
    let old = std::fs::read_to_string(dir.join("svolderd.log.1")).expect("old");
    assert!(old.starts_with("short\n"));
    std::fs::remove_dir_all(&dir).expect("clean up");
}

/// Only the file the daemon's own starter names is looked after: any other stays as it is.
#[test]
fn only_the_daemons_own_log_file_is_put_aside() {
    assert!(own_log("/home/user/.local/state/svolder/svolderd.log"));
    assert!(!own_log("/var/log/mine.log"));
    assert!(!own_log(JOURNAL));
}

/// A directory of one test's own.
fn log_dir(case: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("svolderd-log-{case}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a directory");
    dir
}

/// A stream appending to the log at `path`, as a daemon's starter hands it one.
fn appending(path: &Path) -> std::fs::File {
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .expect("the log file")
}

/// Threads that find the file full at the same moment put it aside once: what was in it stays.
#[test]
fn a_full_log_found_by_several_threads_is_put_aside_once() {
    use std::os::fd::AsRawFd;
    let dir = log_dir("threads");
    let path = dir.join("svolderd.log");
    let old = "o".repeat(5000);
    for round in 0..300 {
        std::fs::write(&path, &old).expect("a full log");
        let _ = std::fs::remove_file(dir.join("svolderd.log.1"));
        let stream = appending(&path);
        let start = std::sync::Barrier::new(4);
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    start.wait();
                    put_aside_when_full(&path, stream.as_raw_fd(), 4096);
                });
            }
        });
        let aside = std::fs::read_to_string(dir.join("svolderd.log.1")).expect("put aside");
        assert_eq!(aside.len(), old.len(), "round {round}");
    }
    std::fs::remove_dir_all(&dir).expect("clean up");
}

/// A daemon whose log another one has put aside goes on in the new file, also after the other
/// has put it aside twice: what either writes stays bounded and can be read.
#[test]
fn a_second_daemon_follows_the_log_the_first_put_aside() {
    use std::io::Write as _;
    use std::os::fd::AsRawFd;
    let dir = log_dir("two");
    let path = dir.join("svolderd.log");
    let mut first = appending(&path);
    let mut second = appending(&path);
    writeln!(first, "{}", "x".repeat(100)).expect("a line");
    put_aside_when_full(&path, first.as_raw_fd(), 64);
    writeln!(second, "from the second").expect("a line");
    put_aside_when_full(&path, second.as_raw_fd(), 64);
    writeln!(second, "and again").expect("a line");
    assert_eq!(std::fs::read_to_string(&path).expect("new"), "and again\n");

    // Put aside twice with nothing said in between: the second daemon's file has no name left.
    for _ in 0..2 {
        writeln!(first, "{}", "y".repeat(100)).expect("a line");
        put_aside_when_full(&path, first.as_raw_fd(), 64);
    }
    writeln!(second, "lost").expect("a line");
    put_aside_when_full(&path, second.as_raw_fd(), 64);
    writeln!(second, "back").expect("a line");
    assert_eq!(std::fs::read_to_string(&path).expect("new"), "back\n");

    for n in 0..1000 {
        writeln!(second, "line {n}").expect("a line");
        put_aside_when_full(&path, second.as_raw_fd(), 64);
    }
    for name in ["svolderd.log", "svolderd.log.1"] {
        let bytes = std::fs::metadata(dir.join(name)).map_or(0, |m| m.len());
        assert!(bytes < 200, "{name}: {bytes}");
    }
    std::fs::remove_dir_all(&dir).expect("clean up");
}
