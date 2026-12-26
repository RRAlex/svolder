// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Whether BlueZ is on the system bus, asked without starting it.
//!
//! Anything sent to `org.bluez` has the system bus start BlueZ where it is not running, wait for it
//! and write two lines to the system's journal when it does not come. A program that looks for
//! Bluetooth again and again asks the bus itself who is there, which starts nothing.

use std::sync::Arc;
use std::time::Duration;

use dbus::blocking::Connection;
use tokio::sync::oneshot::error::TryRecvError;
use tokio::sync::{Mutex, oneshot};

use crate::error::BleError;

/// How long the bus has to answer once it has taken the connection.
const ANSWER: Duration = Duration::from_secs(2);

/// What the bus said, or why it could not be asked.
type Answer = Result<bool, String>;

/// Asks the system bus whether BlueZ is running, as often as wanted.
///
/// Connecting to the bus blocks, with no bound of its own, so each question is asked on a thread
/// that lives as long as it does. One caller's question that is given up on stays on its way and is
/// what the next caller waits for: a bus that takes connections and never answers holds one thread
/// and one connection, however often it is asked.
pub struct BluezPresence {
    ask: Arc<dyn Fn() -> Answer + Send + Sync>,
    /// The question on its way.
    asked: Mutex<Option<oneshot::Receiver<Answer>>>,
}

impl Default for BluezPresence {
    fn default() -> Self {
        BluezPresence::asking(|| has_owner("org.bluez"))
    }
}

impl BluezPresence {
    fn asking(ask: impl Fn() -> Answer + Send + Sync + 'static) -> BluezPresence {
        BluezPresence {
            ask: Arc::new(ask),
            asked: Mutex::new(None),
        }
    }

    /// Whether BlueZ is running now. It may be given up on at any point.
    pub async fn is_running(&self) -> Result<bool, BleError> {
        let mut asked = self.asked.lock().await;
        let asked = &mut *asked;
        // An answer that came after its caller had gone says how things were then.
        if let Some(earlier) = asked
            && !matches!(earlier.try_recv(), Err(TryRecvError::Empty))
        {
            *asked = None;
        }
        let question = match asked {
            Some(question) => question,
            None => asked.insert(self.question()?),
        };
        let answer = question.await;
        *asked = None;
        answer
            .unwrap_or_else(|_| Err("the question ended without an answer".to_string()))
            .map_err(BleError::Adapter)
    }

    /// Ask, on a thread of the question's own.
    fn question(&self) -> Result<oneshot::Receiver<Answer>, BleError> {
        let (told, answer) = oneshot::channel();
        let ask = Arc::clone(&self.ask);
        std::thread::Builder::new()
            .name("svolder-bus".into())
            .spawn(move || {
                let _ = told.send(ask());
            })
            .map_err(|e| BleError::Adapter(format!("the system bus cannot be asked: {e}")))?;
        Ok(answer)
    }
}

/// Whether somebody on the system bus has the name `name`.
fn has_owner(name: &str) -> Answer {
    let words = |e: dbus::Error| e.to_string();
    let connection = Connection::new_system().map_err(words)?;
    let bus = connection.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", ANSWER);
    let (owned,): (bool,) = bus
        .method_call("org.freedesktop.DBus", "NameHasOwner", (name,))
        .map_err(words)?;
    Ok(owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::on_a_private_bus;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;

    /// BlueZ is running for as long as its name on the bus has an owner.
    #[tokio::test]
    async fn bluez_is_running_while_its_name_is_owned() {
        if !on_a_private_bus("bluez::presence::tests::bluez_is_running_while_its_name_is_owned") {
            return;
        }
        let presence = BluezPresence::default();
        assert!(matches!(presence.is_running().await, Ok(false)));
        let bluez = Connection::new_system().expect("a connection to the private bus");
        bluez
            .request_name("org.bluez", false, false, true)
            .expect("the name on the private bus");
        assert!(matches!(presence.is_running().await, Ok(true)));
        drop(bluez);
        assert!(matches!(presence.is_running().await, Ok(false)));
    }

    /// A bus that does not answer is asked once, however many looks give up on it; the answer to a
    /// question its look gave up on is used by the look that waits when it comes, and one that came
    /// while nobody waited is not used at all.
    #[tokio::test]
    async fn a_bus_that_does_not_answer_is_asked_once() {
        let asked = Arc::new(AtomicUsize::new(0));
        let (answer, answers) = mpsc::channel::<Answer>();
        let answers = std::sync::Mutex::new(answers);
        let presence = {
            let asked = Arc::clone(&asked);
            BluezPresence::asking(move || {
                asked.fetch_add(1, Ordering::SeqCst);
                answers.lock().unwrap().recv().expect("an answer")
            })
        };
        let bound = Duration::from_millis(50);
        for _ in 0..3 {
            let look = tokio::time::timeout(bound, presence.is_running()).await;
            assert!(look.is_err(), "answered by nobody: {look:?}");
        }
        assert_eq!(asked.load(Ordering::SeqCst), 1);

        let (look, sent) = tokio::join!(presence.is_running(), async {
            tokio::time::sleep(bound).await;
            answer.send(Ok(true))
        });
        assert!(sent.is_ok() && matches!(look, Ok(true)), "{look:?}");
        assert_eq!(asked.load(Ordering::SeqCst), 1);

        let look = tokio::time::timeout(bound, presence.is_running()).await;
        assert!(look.is_err(), "answered by nobody: {look:?}");
        answer.send(Ok(true)).unwrap();
        tokio::time::sleep(bound).await;
        answer.send(Ok(false)).unwrap();
        let look = presence.is_running().await;
        assert!(matches!(look, Ok(false)), "an answer from before: {look:?}");
        assert_eq!(asked.load(Ordering::SeqCst), 3);
    }
}
