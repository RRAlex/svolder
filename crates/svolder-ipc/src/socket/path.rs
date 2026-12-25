// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Unix socket path resolution and management.

use std::path::{Path, PathBuf};

/// Resolve the socket path: `--socket`, then `SVOLDER_SOCKET`, then the configuration's
/// `socket`, then `svolder.sock` in `$XDG_RUNTIME_DIR`, in `/run/user/<uid>` when it exists,
/// else in the private `/tmp/svolder-<uid>`.
pub fn resolve(flag: Option<&str>, config: Option<&str>) -> PathBuf {
    let env = std::env::var("SVOLDER_SOCKET").ok();
    let xdg = runtime_dir();
    resolve_from(flag, env.as_deref(), config, xdg.as_deref(), uid(), |p| {
        p.is_dir()
    })
}

/// `$XDG_RUNTIME_DIR`, when it says something.
pub(crate) fn runtime_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_RUNTIME_DIR")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
}

/// The pure core of `resolve`, with every environment input passed in so it is testable.
///
/// A blank override is no override: an empty `--socket`, `SVOLDER_SOCKET` or `socket` field
/// falls through to the next source rather than naming the empty path, which `bind` would
/// turn into an anonymous abstract socket no client can reach. So does a blank
/// `$XDG_RUNTIME_DIR`, which would name a socket in whatever directory each process runs in.
fn resolve_from(
    flag: Option<&str>,
    env: Option<&str>,
    config: Option<&str>,
    xdg_runtime_dir: Option<&Path>,
    uid: u32,
    dir_exists: impl Fn(&Path) -> bool,
) -> PathBuf {
    if let Some(f) = given(flag) {
        return PathBuf::from(f);
    }
    if let Some(e) = given(env) {
        return PathBuf::from(e);
    }
    if let Some(c) = given(config) {
        return PathBuf::from(c);
    }
    if let Some(dir) = xdg_runtime_dir.filter(|dir| !dir.as_os_str().is_empty()) {
        return dir.join("svolder.sock");
    }
    let run_user = PathBuf::from(format!("/run/user/{uid}"));
    if dir_exists(&run_user) {
        return run_user.join("svolder.sock");
    }
    tmp_fallback_dir(uid).join("svolder.sock")
}

/// The directory the socket would live in with no override at all, created when it is this
/// uid's private `/tmp/svolder-<uid>` fallback: a place for a short-lived private file.
///
/// A directory that somebody else owns, that others may write to, or that is a symlink is
/// refused, so nothing is placed in a directory another user prepared.
pub fn private_dir() -> std::io::Result<PathBuf> {
    let xdg = runtime_dir();
    let socket = resolve_from(None, None, None, xdg.as_deref(), uid(), |p| p.is_dir());
    ensure_parent(&socket)?;
    let dir = socket
        .parent()
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf);
    require_private(&dir, uid())?;
    Ok(dir)
}

/// Refuse `dir` unless it is a directory owned by `uid` that nobody else can write to. A symlink
/// is not one, wherever it leads.
fn require_private(dir: &Path, uid: u32) -> std::io::Result<()> {
    let meta = std::fs::symlink_metadata(dir).map_err(|e| named(dir, e))?;
    match is_private_to(&meta, uid) {
        true => Ok(()),
        false => Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            format!("{}: not a private directory of this user", dir.display()),
        )),
    }
}

/// Whether `meta` describes a directory owned by `uid` that neither group nor others can write.
fn is_private_to(meta: &std::fs::Metadata, uid: u32) -> bool {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    meta.is_dir() && meta.uid() == uid && meta.permissions().mode() & 0o022 == 0
}

/// One source's value when it names something, and `None` when it is absent or blank.
fn given(source: Option<&str>) -> Option<&str> {
    source.filter(|s| !s.trim().is_empty())
}

/// The private fallback directory for this uid, `/tmp/svolder-<uid>`.
fn tmp_fallback_dir(uid: u32) -> PathBuf {
    PathBuf::from(format!("/tmp/svolder-{uid}"))
}

/// Create the socket's parent directory with mode 0700 when, and only when, it is this uid's
/// private `/tmp/svolder-<uid>` fallback, and refuse that fallback when it is not private to this
/// user: anyone may make a directory of that name in `/tmp` first, and whoever owns it can put
/// another socket in the daemon's place. Any other parent is left alone: the runtime directories
/// already exist, and a custom path's directory is the user's to provide.
pub fn ensure_parent(path: &Path) -> std::io::Result<()> {
    ensure_parent_of(path, &tmp_fallback_dir(uid()), uid())
}

/// The pure core of `ensure_parent`, with the fallback directory and the user passed in so tests
/// can point it at a scratch directory.
fn ensure_parent_of(path: &Path, fallback_dir: &Path, uid: u32) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    if path.parent() != Some(fallback_dir) {
        return Ok(());
    }
    // An existing directory is left as it is and judged below.
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(fallback_dir)
        .map_err(|e| named(fallback_dir, e))?;
    require_private(fallback_dir, uid)
}

/// Refuse a socket path a client must not talk to: one in the `/tmp/svolder-<uid>` fallback while
/// that directory is not private to this user, where what listens may be another user's. Nothing is
/// created, and a fallback that is not there holds no daemon and is not refused.
pub(crate) fn may_connect(path: &Path) -> std::io::Result<()> {
    may_connect_in(path, &tmp_fallback_dir(uid()), uid())
}

/// The pure core of `may_connect`, as `ensure_parent_of` is of `ensure_parent`.
fn may_connect_in(path: &Path, fallback_dir: &Path, uid: u32) -> std::io::Result<()> {
    if path.parent() != Some(fallback_dir) {
        return Ok(());
    }
    match require_private(fallback_dir, uid) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        judged => judged,
    }
}

/// The lock file beside `socket`, `<socket>.lock`, which the daemon on it holds locked for as long
/// as it runs.
pub fn lock_path(socket: &Path) -> PathBuf {
    let mut name = socket.as_os_str().to_owned();
    name.push(".lock");
    PathBuf::from(name)
}

/// Open the lock file beside `socket`, making it at mode 0600 where it is missing when `make`.
///
/// A custom socket path can sit in a directory others write to, so what is there under the
/// lock's name is not taken on trust: a symbolic link is not followed, a pipe is not waited on,
/// and a file that is not a plain one of this user's own is no lock, since whoever owns it could
/// hold it for ever.
pub fn open_lock(socket: &Path, make: bool) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    let file = std::fs::OpenOptions::new()
        .read(!make)
        .append(make)
        .create(make)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open(lock_path(socket))?;
    match is_own_file(&file.metadata()?, euid()) {
        true => Ok(file),
        false => Err(std::io::Error::other("it is not a file of this user's own")),
    }
}

/// Whether `meta` describes a plain file owned by `uid`.
fn is_own_file(meta: &std::fs::Metadata, uid: u32) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.is_file() && meta.uid() == uid
}

/// The user the process's files are made as.
fn euid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail; it only reads the process's own id.
    unsafe { libc::geteuid() }
}

/// `e`, with `path` said in its message: neither `create_dir_all` nor `set_permissions` names
/// the path in the error they return on their own.
fn named(path: &Path, e: std::io::Error) -> std::io::Error {
    std::io::Error::new(e.kind(), format!("{}: {e}", path.display()))
}

/// The process's real user id.
fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail; it only reads the process's real uid.
    unsafe { libc::getuid() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    /// Only a plain file of the user a process runs as can be a daemon's lock.
    #[test]
    fn another_users_file_is_no_lock() {
        let dir = scratch();
        std::fs::create_dir_all(&dir.0).unwrap();
        let socket = dir.0.join("svolder.sock");
        assert!(open_lock(&socket, false).is_err(), "none is made to look");
        open_lock(&socket, true).unwrap();
        let meta = std::fs::metadata(lock_path(&socket)).unwrap();
        assert!(is_own_file(&meta, euid()));
        assert!(!is_own_file(&meta, euid() + 1));
        assert!(!is_own_file(&std::fs::metadata(&dir.0).unwrap(), euid()));
    }

    /// A path of its own under the temporary directory, removed with the value.
    fn scratch() -> crate::test_support::TempPath {
        let n = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        crate::test_support::TempPath(
            std::env::temp_dir().join(format!("svolder-socket-test-{}-{n}", std::process::id())),
        )
    }

    #[test]
    fn a_private_directory_is_owned_by_the_uid_and_closed_to_others() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("svolder-private-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = crate::test_support::TempPath(dir);
        let set =
            |mode| std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(mode)).unwrap();
        set(0o700);
        let meta = std::fs::metadata(&dir).unwrap();
        assert!(is_private_to(&meta, uid()));
        assert!(!is_private_to(&meta, uid() + 1), "another owner");
        set(0o770);
        assert!(
            !is_private_to(&std::fs::metadata(&dir).unwrap(), uid()),
            "group writable"
        );
        set(0o702);
        assert!(
            !is_private_to(&std::fs::metadata(&dir).unwrap(), uid()),
            "world writable"
        );
        set(0o700);
        let file = dir.join("f");
        std::fs::write(&file, b"").unwrap();
        assert!(
            !is_private_to(&std::fs::metadata(&file).unwrap(), uid()),
            "a file"
        );
    }

    #[test]
    fn flag_wins_over_everything() {
        assert_eq!(
            resolve(Some("/x/y.sock"), Some("/c.sock")),
            PathBuf::from("/x/y.sock")
        );
    }

    #[test]
    fn env_beats_config_and_config_beats_runtime_dir() {
        // Through the pure core, so the test never depends on the process environment.
        let rt = Some(Path::new("/run/user/1001"));
        assert_eq!(
            resolve_from(None, Some("/e.sock"), Some("/c.sock"), rt, 1001, |_| false),
            PathBuf::from("/e.sock")
        );
        assert_eq!(
            resolve_from(None, None, Some("/c.sock"), rt, 1001, |_| false),
            PathBuf::from("/c.sock")
        );
    }

    #[test]
    fn a_blank_flag_or_environment_socket_is_not_an_override() {
        let rt = Some(Path::new("/run/user/1001"));
        // An empty `--socket` falls through to the environment, and an empty
        // `SVOLDER_SOCKET` to the config, rather than naming the empty path.
        assert_eq!(
            resolve_from(Some(""), Some("/e.sock"), None, rt, 1001, |_| false),
            PathBuf::from("/e.sock")
        );
        assert_eq!(
            resolve_from(Some("  "), None, Some("/c.sock"), rt, 1001, |_| false),
            PathBuf::from("/c.sock")
        );
        assert_eq!(
            resolve_from(Some(""), Some(""), Some(""), rt, 1001, |_| false),
            PathBuf::from("/run/user/1001/svolder.sock")
        );
    }

    /// A blank `XDG_RUNTIME_DIR` is as good as none, not the directory the process runs in.
    #[test]
    fn a_blank_runtime_dir_is_no_runtime_dir() {
        let blank = Some(Path::new(""));
        assert_eq!(
            resolve_from(None, None, None, blank, 1000, |_| true),
            PathBuf::from("/run/user/1000/svolder.sock")
        );
        assert_eq!(
            resolve_from(None, None, None, blank, 1000, |_| false),
            PathBuf::from("/tmp/svolder-1000/svolder.sock")
        );
    }

    /// A fallback directory another user may have prepared is refused, by the daemon that would
    /// bind in it and by the client that would connect to what listens there: one others can
    /// write to, one somebody else owns, and a symlink in its place.
    #[test]
    fn a_fallback_directory_that_is_not_private_is_refused() {
        use std::os::unix::fs::PermissionsExt;
        let root = scratch();
        std::fs::create_dir_all(&*root).unwrap();
        let fallback = root.join("svolder-1001");
        let socket = fallback.join("svolder.sock");
        let refused = |what: &str, result: std::io::Result<()>| {
            let e = result.expect_err(what);
            assert_eq!(
                e.kind(),
                std::io::ErrorKind::PermissionDenied,
                "{what}: {e}"
            );
            assert!(
                e.to_string().contains(&fallback.display().to_string()),
                "{what}: {e}"
            );
        };

        std::fs::create_dir(&fallback).unwrap();
        std::fs::set_permissions(&fallback, std::fs::Permissions::from_mode(0o777)).unwrap();
        refused(
            "open to others",
            ensure_parent_of(&socket, &fallback, uid()),
        );
        refused("open to others", may_connect_in(&socket, &fallback, uid()));

        std::fs::set_permissions(&fallback, std::fs::Permissions::from_mode(0o700)).unwrap();
        ensure_parent_of(&socket, &fallback, uid()).expect("private to this user");
        may_connect_in(&socket, &fallback, uid()).expect("private to this user");
        for judged in [ensure_parent_of, may_connect_in] {
            refused("somebody else's", judged(&socket, &fallback, uid() + 1));
        }

        std::fs::remove_dir(&fallback).unwrap();
        may_connect_in(&socket, &fallback, uid()).expect("nothing is there to refuse");
        assert!(!fallback.exists(), "a client made the directory");
        let elsewhere = root.join("elsewhere");
        std::fs::create_dir(&elsewhere).unwrap();
        std::fs::set_permissions(&elsewhere, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &fallback).unwrap();
        refused("a symlink", ensure_parent_of(&socket, &fallback, uid()));
        refused("a symlink", may_connect_in(&socket, &fallback, uid()));
        may_connect_in(&elsewhere.join("svolder.sock"), &fallback, uid())
            .expect("any other directory is the user's to provide");
    }

    #[test]
    fn ensure_parent_creates_only_the_private_fallback_with_mode_0700() {
        use std::os::unix::fs::PermissionsExt;
        let root = scratch();
        let fallback = root.join("svolder-1001");
        // A socket inside the fallback: the directory is created, private to the user.
        ensure_parent_of(&fallback.join("svolder.sock"), &fallback, uid()).unwrap();
        let mode = std::fs::metadata(&fallback).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        // A socket anywhere else: nothing is created.
        let elsewhere = root.join("custom");
        ensure_parent_of(&elsewhere.join("x.sock"), &fallback, uid()).unwrap();
        assert!(!elsewhere.exists());
    }

    #[test]
    fn ensure_parent_names_the_path_it_could_not_create() {
        let root = scratch();
        // `root` is a plain file, so a fallback directory under it can never be created: every
        // `create_dir_all` on a path through it fails with the file in the way.
        std::fs::write(&root, b"not a directory").unwrap();
        let fallback = root.join("svolder-1001");
        let err = ensure_parent_of(&fallback.join("svolder.sock"), &fallback, uid()).unwrap_err();
        assert!(
            err.to_string().contains(&fallback.display().to_string()),
            "{err}"
        );
    }

    #[test]
    fn runtime_dir_default_is_svolder_sock() {
        // The `$XDG_RUNTIME_DIR/svolder.sock` fallback, exercised through the pure helper.
        let got = resolve_from(
            None,
            None,
            None,
            Some(Path::new("/run/user/1001")),
            1001,
            |_| false,
        );
        assert_eq!(got, PathBuf::from("/run/user/1001/svolder.sock"));
    }

    #[test]
    fn tmp_fallback_uses_uid_when_no_runtime_dir() {
        let got = resolve_from(None, None, None, None, 1001, |p| {
            p == Path::new("/run/user/1001")
        });
        // /run/user/1001 exists here, so it is preferred over /tmp.
        assert_eq!(got, PathBuf::from("/run/user/1001/svolder.sock"));
        let got2 = resolve_from(None, None, None, None, 1001, |_| false);
        assert_eq!(got2, PathBuf::from("/tmp/svolder-1001/svolder.sock"));
    }
}
