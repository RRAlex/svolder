// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `watch`: the device's values, then every status it sends until Ctrl-C.

use std::future::Future;
use std::process::ExitCode;

use futures::future::BoxFuture;
use svolder_ble::BleError;
use svolder_ipc::ValueObject;

use crate::backend::{Backend, Failure, Globals, OnlyWhile, Update};
use crate::commands::interrupts::Presses;
use crate::format::print_value;
use crate::recovery::{DAEMON_STOPPED, Kind, code_for};

use super::{opened_keeping_refusal, print_values};

/// Reach the device, print the snapshot it holds, then print every status it sends until
/// Ctrl-C or the device stops coming back.
///
/// The snapshot is printed here because a refresh burst is otherwise drained silently; without
/// it, `watch` would show nothing until the device's next spontaneous status.
///
/// Ctrl-C exits 0, and so does a reader of stdout that has gone (`watch | head -1`), found at the
/// next line printed. A dropped link is reconnected (by the session on the direct path, by the
/// daemon on the remote one); it going down and coming back is printed to stderr, and the snapshot
/// is reprinted after a reconnect so a value that changed while the device was away is visible.
/// Whatever ends the loop, the backend is closed before returning, so a direct session releases
/// its BLE connection.
///
/// A Ctrl-C while the device is still being reached ends the process by the signal; the handler
/// is in place from the moment the first reading can be printed. One task receives SIGINT for the
/// whole command and counts each press ([`Presses`]), so presses made while nothing waits are
/// kept, one for each wait that follows.
pub async fn watch(g: &Globals<'_>, json: bool) -> Result<ExitCode, Failure> {
    let mut backend = opened_keeping_refusal(g, true).await?;
    // The process-wide SIGINT handler `ctrl_c()` installs, held for the whole command.
    let mut sigint = match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::interrupt())
    {
        Ok(sigint) => sigint,
        Err(e) => {
            // Release the link before the error ends the command.
            backend.close().await;
            return Err(format!("cannot listen for Ctrl-C: {e}").into());
        }
    };
    let presses = std::sync::Arc::new(Presses::new());
    let receiver = {
        let presses = std::sync::Arc::clone(&presses);
        tokio::spawn(async move {
            while sigint.recv().await.is_some() {
                presses.press();
            }
        })
    };
    let interrupt = || presses.next();
    let code = watch_loop(
        &mut backend,
        &interrupt,
        Backend::snapshot_request,
        |shown| match shown {
            Shown::Reading(vo) => print_value(vo, json),
            Shown::Values(values) => print_values(values, json),
        },
    )
    .await
    .map_or_else(Failure::report, |()| ExitCode::SUCCESS);
    let name = backend
        .configured_name()
        .or_else(|| g.device.map(str::to_string))
        .unwrap_or_else(|| backend.profile().display.clone());
    // Unlocked: a lock held across the release would block the trace lines other threads
    // print to stderr while the release waits.
    let code = release_or_give_up(backend, &name, code, &interrupt, &mut std::io::stderr()).await;
    receiver.abort();
    Ok(code)
}

/// What the loop puts on stdout.
enum Shown<'a> {
    /// One status the device sent.
    Reading(&'a ValueObject),
    /// The snapshot read at the start, or again after a reconnect.
    Values(&'a [ValueObject]),
}

/// A snapshot read that runs on its own, holding nothing of the backend.
type Reprint = BoxFuture<'static, Result<Vec<ValueObject>, Failure>>;

/// Release `backend`, and give up waiting for it when `interrupt` fires again.
///
/// The release is announced by `svolder: releasing NAME…` when it runs long. A further Ctrl-C
/// drops the release future and leaves with 130: the process is exiting, so what the release had
/// not finished is abandoned to the operating system and the device may stay held for a moment.
/// The line is written to `err`. Otherwise the code the loop ended with is returned.
async fn release_or_give_up<F: Future<Output = ()>>(
    backend: Backend,
    name: &str,
    code: ExitCode,
    interrupt: &impl Fn() -> F,
    err: &mut impl std::io::Write,
) -> ExitCode {
    tokio::select! {
        () = backend.release(name) => code,
        () = interrupt() => {
            let _ = writeln!(
                err,
                "svolder: not waiting for the release; the device may stay held for a moment"
            );
            ExitCode::from(130)
        }
    }
}

/// Print the snapshot, then every update until `interrupt` fires or the updates end.
///
/// `reprint` starts the snapshot read after a reconnect. It is polled as its own arm of the
/// `select!`, so a status or Ctrl-C arriving while it is in flight is handled at once; a read
/// still running when the link drops again is dropped.
async fn watch_loop<F: Future<Output = ()>>(
    backend: &mut Backend,
    interrupt: &impl Fn() -> F,
    reprint: impl Fn(&Backend) -> Reprint,
    mut print: impl FnMut(Shown<'_>),
) -> Result<(), Failure> {
    // Once, before anything reads it: subscribing consumes the daemon connection, and the
    // `select!` below drops whichever arm did not win.
    backend.open_feed().await.map_err(broken)?;
    let mut gates = OnlyWhile::default();
    let values = backend.state().await?;
    gates.note_all(backend.profile(), &values);
    print(Shown::Values(&values));
    // The snapshot was read successfully, so the link is up as of now: a first update
    // repeating that is not a transition and prints no marker.
    let mut connected = true;
    let mut reading: Option<Reprint> = None;
    let first = interrupt();
    tokio::pin!(first);
    loop {
        // Nobody reads any more (`watch | head -1`): the watch is over.
        if crate::output::stdout_gone() {
            return Ok(());
        }
        tokio::select! {
            // A reprint that is ready at once goes before a status that waits.
            biased;
            () = &mut first => return Ok(()),
            snapshot = async { reading.as_mut().expect("guarded").await }, if reading.is_some() => {
                reading = None;
                let values = snapshot?;
                gates.note_all(backend.profile(), &values);
                print(Shown::Values(&values));
            }
            update = backend.next_status() => match update.map_err(broken)? {
                Some(Update::Status(mut vo)) => {
                    let dependents = gates.apply(backend.profile(), &mut vo);
                    print(Shown::Reading(&vo));
                    for dependent in &dependents {
                        print(Shown::Reading(dependent));
                    }
                }
                Some(Update::Connection { connected: now }) => {
                    if now == connected {
                        continue;
                    }
                    connected = now;
                    if !now {
                        eprintln!("svolder: device disconnected");
                        reading = None;
                        continue;
                    }
                    eprintln!("svolder: reconnected");
                    reading = Some(reprint(backend));
                }
                // Watch prints readings, not recalls, and never asks for the host's view.
                Some(Update::Recalled(_) | Update::Host(_) | Update::Scenes(_)) => continue,
                // The link is gone for good: the session spent its reconnect deadline and the
                // grace after it, or the daemon's stream ended.
                None => return Err(feed_ended(backend).await),
            },
        }
    }
}

/// A feed's own failure, in its words alone.
fn broken(e: BleError) -> Failure {
    Failure::new(code_for(&e), e.to_string(), "")
}

/// Why a feed that ended did: a daemon that no longer answers on its socket stopped, and any
/// other end is the link, which spent its reconnect deadline or (through a daemon that still
/// answers) went quiet.
async fn feed_ended(backend: &Backend) -> Failure {
    if let Some(socket) = backend.daemon_socket()
        && !svolder_ipc::is_running(&socket).await
    {
        return Failure::of(Kind::DaemonStopped, DAEMON_STOPPED);
    }
    let what = match backend.connect_deadline() {
        Some(deadline) => {
            format!("connection failed: device did not reconnect within {deadline:?}")
        }
        None => "connection failed: the daemon stopped sending events".to_string(),
    };
    Failure::of(Kind::Dropped, what)
}

#[cfg(test)]
mod tests;
