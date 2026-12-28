// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Helpers several of the crate's test modules share: a temporary directory a case owns, the
//! options of a command line, the stub daemon a backend or a command talks to, the count of daemons a case left running and the
//! one way a test writes a script it runs.
//! A helper that several modules' tests use lives in the narrowest `test_support` module that
//! covers them all; this is the one for the whole crate.

pub(crate) mod autoeq_script;
pub(crate) mod scenes_script;
pub(crate) mod speakers_script;
pub(crate) mod stub_daemon;
pub(crate) mod walk_script;

#[path = "../../../crates/svolder-host/tests/common/script.rs"]
mod script;

pub(crate) use script::install_script;

#[path = "../../../crates/svolder-host/tests/common/short_socket.rs"]
mod short_socket;

pub(crate) use short_socket::short_socket;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use futures::StreamExt;
use futures::stream::BoxStream;
use svolder_ipc::{Event, Handler, Request, Response};

use crate::backend::Globals;

/// A temporary runtime directory, removed when the test that made it ends.
pub(crate) struct TempDir(pub(crate) PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl std::ops::Deref for TempDir {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl AsRef<Path> for TempDir {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

/// A directory of this test's own, standing in for the whole of one user's runtime, state
/// and configuration.
pub(crate) fn temp_dir(what: &str) -> TempDir {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let at = NEXT.fetch_add(1, Ordering::Relaxed);
    // The time stamp tells apart two test binaries that share a pid in two PID namespaces, so
    // neither removes, or reuses, the other's directory.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    let dir = std::env::temp_dir().join(format!(
        "svolder-{what}-{}-{at}-{secs:x}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("the temporary directory is made");
    TempDir(dir)
}

/// The options of a command line that names a `transport` and, where the case has one, the
/// daemon's `socket`, and nothing else.
pub(crate) fn globals<'a>(transport: &'a str, socket: Option<&'a str>) -> Globals<'a> {
    Globals {
        transport,
        adapter: None,
        socket,
        device: None,
        verbose: false,
    }
}

/// Like [`temp_dir`], for a case that binds a socket in it: the directory is short whatever
/// `TMPDIR` is, because a socket path over `SUN_LEN` (108 bytes) cannot be bound.
pub(crate) fn short_dir(what: &str) -> TempDir {
    TempDir(short_socket::short_dir(what))
}

/// Every running `svolderd` that was started on `socket`, by pid.
///
/// The environment is what says which daemon is whose: the whole suite runs at once and
/// other cases have daemons of their own, so a daemon counts here only when it was handed
/// this case's socket. A process that has stopped has no environment left to read, so a
/// daemon that raced for the socket and lost is not counted as one that is running.
pub(crate) fn daemons_on(socket: &Path) -> Vec<u32> {
    let needle = format!("SVOLDER_SOCKET={}", socket.display());
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let pid: u32 = entry.file_name().to_str()?.parse().ok()?;
            let environ = std::fs::read(entry.path().join("environ")).ok()?;
            environ
                .split(|byte| *byte == 0)
                .any(|value| value == needle.as_bytes())
                .then_some(pid)
        })
        .collect()
}

/// A daemon on `socket` that reads one request of each connection and closes it unanswered, as
/// one that stops under a command does.
pub(crate) fn a_daemon_that_hangs_up(socket: &std::path::Path) {
    use tokio::io::AsyncBufReadExt;
    let listener = tokio::net::UnixListener::bind(socket).expect("the socket is free");
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let mut line = String::new();
            let _ = tokio::io::BufReader::new(stream).read_line(&mut line).await;
        }
    });
}

/// A daemon of [`serve_answers`], which ends when the case stops or drops it.
pub(crate) struct Served {
    stop: tokio::sync::oneshot::Sender<()>,
    serving: tokio::task::JoinHandle<()>,
}

impl Served {
    /// Stop the daemon and wait until its socket is free.
    pub(crate) async fn stop(self) {
        let _ = self.stop.send(());
        let _ = self.serving.await;
    }
}

/// Serve a daemon on `socket` that answers every request with what `answer` makes of it and has
/// no event to tell, and wait until it listens.
pub(crate) async fn serve_answers<F, A>(socket: &Path, answer: F) -> Served
where
    F: Fn(Request) -> A + Send + Sync + 'static,
    A: Future<Output = Response> + Send + 'static,
{
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let serving = tokio::spawn({
        let socket = socket.to_path_buf();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(Answers(answer)), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..500 {
        if svolder_ipc::is_running(socket).await {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    Served { stop, serving }
}

/// The handler of [`serve_answers`].
struct Answers<F>(F);

#[async_trait::async_trait]
impl<F, A> Handler for Answers<F>
where
    F: Fn(Request) -> A + Send + Sync + 'static,
    A: Future<Output = Response> + Send + 'static,
{
    async fn handle(&self, request: Request) -> Response {
        (self.0)(request).await
    }

    async fn subscribe(&self, _device: Option<String>) -> BoxStream<'static, Event> {
        futures::stream::pending().boxed()
    }
}

/// What a [`a_daemon_with_a_job`] does once a front end follows its job.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Follow {
    /// Closes the stream with no end told, as a daemon that is killed does.
    Closes,
    /// Says the job is cancelled and closes, as a daemon that stops does.
    CancelsAndCloses,
    /// Says the job is cancelled and leaves the stream open, answering nothing from then on, as
    /// a stopping daemon on a socket the service manager holds does.
    CancelsAndGoesSilent,
    /// Says the job is cancelled, holds the stream for a while yet and closes it, and only then
    /// answers what was asked meanwhile, as a daemon slow to stop under a socket unit does: the
    /// one started after it answers.
    CancelsAndStopsSlowly,
    /// Says the job is cancelled and goes on serving: another client cancelled it.
    CancelsAndStays,
    /// Answers the start with a line that is no reply.
    Garbles,
}

/// A daemon on `socket` that starts whatever job it is asked for and then does `follow`.
pub(crate) fn a_daemon_with_a_job(socket: &std::path::Path, follow: Follow) {
    use svolder_ipc::socket::protocol::Reply;
    use svolder_ipc::{JobEvent, JobState};
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
    let reply_line =
        |reply: &Reply| serde_json::to_string(reply).expect("a reply serialises") + "\n";
    let listener = tokio::net::UnixListener::bind(socket).expect("the socket is free");
    tokio::spawn(async move {
        // The connections left open, so that their clients see no end.
        let mut held = Vec::new();
        while let Ok((stream, _)) = listener.accept().await {
            let mut stream = tokio::io::BufReader::new(stream);
            let mut line = String::new();
            let _ = stream.read_line(&mut line).await;
            let asked: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
            let (id, cmd) = (
                asked["id"].as_u64().unwrap_or_default(),
                asked["request"]["cmd"].as_str().unwrap_or_default(),
            );
            let answer = |response| reply_line(&Reply::Response { id, response });
            if line.contains("\"follow\"") {
                let _ = stream.write_all(answer(Response::Ack).as_bytes()).await;
                if !matches!(follow, Follow::Closes) {
                    let cancelled = JobEvent {
                        job: 7,
                        state: JobState::Cancelled,
                    };
                    let event = match cmd {
                        "speakers" => Event::Speakers(cancelled),
                        _ => Event::AutoEq(cancelled),
                    };
                    let line = reply_line(&Reply::Event { id, event });
                    let _ = stream.write_all(line.as_bytes()).await;
                }
                if matches!(
                    follow,
                    Follow::CancelsAndStays
                        | Follow::CancelsAndGoesSilent
                        | Follow::CancelsAndStopsSlowly
                ) {
                    held.push(stream);
                }
                continue;
            }
            if cmd == "version" {
                if matches!(follow, Follow::CancelsAndGoesSilent) {
                    held.push(stream);
                } else {
                    if matches!(follow, Follow::CancelsAndStopsSlowly) {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        held.clear();
                    }
                    let _ = stream.write_all(answer(Response::Ack).as_bytes()).await;
                }
                continue;
            }
            let started = match follow {
                Follow::Garbles => "no reply at all\n".to_string(),
                _ => answer(Response::Job { job: 7 }),
            };
            let _ = stream.write_all(started.as_bytes()).await;
        }
    });
}
