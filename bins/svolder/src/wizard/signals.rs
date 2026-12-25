// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Leaving a daemon's walk, or the TUI, by a signal: Ctrl-C at the plain prompts, and SIGHUP or
//! SIGTERM anywhere (the terminal closed, an ssh session dropped).
//!
//! A process that dies with the walk's prompt up leaves the daemon's one walk busy until its idle
//! bound, so while this client runs a walk it counts those three signals, and the front end
//! cancels its own walk and leaves when one comes. The TUI counts them for as long as it has the
//! terminal, a walk inside it or not, so that it gives the terminal back and turns off what it
//! put in the sound's path. With neither, a signal takes the default course, unless the process
//! has more to put away than the TUI knows of ([`never_default`]).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Once};

use crate::commands::interrupts::Presses;

/// The presses of the walk that is running now, if one is.
static ACTIVE: Mutex<Option<Arc<Presses>>> = Mutex::new(None);

/// The presses of the TUI, while it has the terminal.
static SCREEN: Mutex<Option<Arc<Presses>>> = Mutex::new(None);

/// The OS handlers are installed once per process (tokio installs each once and keeps it), so
/// they are never taken down again: with no walk running, a signal does what its default does.
static INSTALLED: Once = Once::new();

/// Whether a signal nothing counts is let go of instead ([`never_default`]).
static NEVER_DEFAULT: AtomicBool = AtomicBool::new(false);

/// From now on a signal nothing here counts is let go of, for as long as the process lives. For
/// the demo, which ends by the first signal itself and then has its daemon and its directory to
/// put away once the runtime is gone: a second signal, as a closed window sends, must not end it
/// before that.
pub(crate) fn never_default() {
    NEVER_DEFAULT.store(true, Ordering::SeqCst);
}

/// Count SIGINT, SIGTERM and SIGHUP for the one walk that holds a guard and for the TUI; with
/// neither, put the default action back for that signal and raise it again, which is what the
/// process did before anything counted them, or do nothing after [`never_default`].
fn install() {
    use tokio::signal::unix::{SignalKind, signal};

    INSTALLED.call_once(|| {
        for (kind, number) in [
            (SignalKind::interrupt(), libc::SIGINT),
            (SignalKind::terminate(), libc::SIGTERM),
            (SignalKind::hangup(), libc::SIGHUP),
        ] {
            let Ok(mut stream) = signal(kind) else {
                continue;
            };
            tokio::spawn(async move {
                while stream.recv().await.is_some() {
                    let counting: Vec<_> = [&ACTIVE, &SCREEN]
                        .into_iter()
                        .filter_map(|held| held.lock().ok()?.clone())
                        .collect();
                    if counting.is_empty() && !NEVER_DEFAULT.load(Ordering::SeqCst) {
                        // SAFETY: the default action, raised again, ends the process as the
                        // signal always did.
                        unsafe {
                            libc::signal(number, libc::SIG_DFL);
                            libc::raise(number);
                        }
                    }
                    for presses in counting {
                        presses.press();
                    }
                }
            });
        }
    });
}

/// The signals a daemon's walk or the TUI is left by, counted while this is held.
pub(crate) struct Signals {
    presses: Arc<Presses>,
    /// Where they are counted for.
    held: &'static Mutex<Option<Arc<Presses>>>,
}

impl Signals {
    /// Count the signals for a walk from now until this is dropped. Must run inside the tokio
    /// runtime that lives as long as the process does.
    pub(crate) fn listen() -> Signals {
        Signals::counted_in(&ACTIVE)
    }

    /// [`Signals::listen`] for the TUI, beside whatever walk runs inside it. A second one counts in
    /// place of the first.
    pub(crate) fn for_the_screen() -> Signals {
        Signals::counted_in(&SCREEN)
    }

    fn counted_in(held: &'static Mutex<Option<Arc<Presses>>>) -> Signals {
        install();
        let presses = Arc::new(Presses::new());
        if let Ok(mut held) = held.lock() {
            *held = Some(Arc::clone(&presses));
        }
        Signals { presses, held }
    }

    /// Presses a test makes itself: nothing is counted for it.
    #[cfg(test)]
    pub(crate) fn scripted(presses: Arc<Presses>) -> Signals {
        Signals {
            presses,
            held: &ACTIVE,
        }
    }

    /// The presses, for a front end to wait on beside its own work.
    pub(crate) fn presses(&self) -> Arc<Presses> {
        Arc::clone(&self.presses)
    }
}

impl Drop for Signals {
    /// Nothing counts for this walk any more; a signal then takes its default course, unless the
    /// TUI still counts it.
    fn drop(&mut self) {
        if let Ok(mut held) = self.held.lock()
            && held
                .as_ref()
                .is_some_and(|mine| Arc::ptr_eq(mine, &self.presses))
        {
            *held = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two walks in a row in one process are each left by a signal: the second `listen` must
    /// catch what the first did, though the OS handler is installed once per process. The TUI
    /// round them hears both. (This is the only case that raises a signal, and it never raises one
    /// while nothing holds a guard.)
    #[tokio::test]
    async fn a_signal_leaves_each_of_two_walks_in_a_row() {
        let screen = Signals::for_the_screen();
        let within = std::time::Duration::from_secs(10);
        for _ in 0..2 {
            let held = Signals::listen();
            let presses = held.presses();
            // SAFETY: raising a signal this process handles.
            unsafe { libc::raise(libc::SIGHUP) };
            tokio::time::timeout(within, presses.next())
                .await
                .expect("the signal was counted for the walk");
            tokio::time::timeout(within, screen.presses().next())
                .await
                .expect("the signal was counted for the TUI");
            drop(held);
        }
        // SAFETY: raising a signal this process handles.
        unsafe { libc::raise(libc::SIGHUP) };
        tokio::time::timeout(within, screen.presses().next())
            .await
            .expect("with no walk the TUI counts it still");
    }
}
