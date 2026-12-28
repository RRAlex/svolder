// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Players that follow what the test set.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tokio::sync::watch;

use crate::players::{Button, Changes, NowPlaying, Players, Status, changes_of};

/// Players that follow what the test set and record the presses they are asked for.
#[derive(Debug, Clone)]
pub struct FakePlayers {
    /// Where the changes are sent from, until the players are lost.
    sender: Arc<Mutex<Option<watch::Sender<Option<NowPlaying>>>>>,
    /// What the followed player plays, which outlives the sender.
    now: watch::Receiver<Option<NowPlaying>>,
    presses: Arc<Mutex<Vec<Button>>>,
    /// Whether a press turns the status over as a real player's would.
    answers: bool,
}

impl FakePlayers {
    /// Players following `now`: `None` is a bus with no player on it.
    pub fn new(now: Option<NowPlaying>) -> Self {
        let (sender, now) = watch::channel(now);
        Self {
            sender: Arc::new(Mutex::new(Some(sender))),
            now,
            presses: Arc::default(),
            answers: false,
        }
    }

    /// The same players, answering presses as a real player does: [`Button::Play`] makes the
    /// followed player `Playing` and [`Button::Pause`] makes it `Paused`, the change sent on
    /// [`Players::changes`], its position held where it stood. Previous and next change
    /// nothing.
    pub fn answering(mut self) -> Self {
        self.answers = true;
        self
    }

    /// What the followed player plays from now on, sent on [`Players::changes`] when it differs
    /// from what it played before. Once the players are lost, nothing.
    pub fn set(&self, now: Option<NowPlaying>) {
        if let Some(sender) = crate::locked(&self.sender).as_ref() {
            send_changed(sender, now);
        }
    }

    /// Lose the players, as `Mpris` does when the bus goes away: what is followed becomes
    /// `None` (sent as a last change when it was not already), every change stream ends, and
    /// nothing is followed again.
    pub fn lose(&self) {
        if let Some(sender) = crate::locked(&self.sender).take() {
            send_changed(&sender, None);
        }
    }

    /// Every press asked for, in order, whether a player was there to take it or not.
    pub fn presses(&self) -> Vec<Button> {
        crate::locked(&self.presses).clone()
    }
}

#[async_trait]
impl Players for FakePlayers {
    fn now_playing(&self) -> Option<NowPlaying> {
        self.now.borrow().clone()
    }

    fn changes(&self) -> Changes {
        changes_of(&self.now)
    }

    async fn press(&self, button: Button) -> bool {
        crate::locked(&self.presses).push(button);
        if self.answers
            && let Some(sender) = crate::locked(&self.sender).as_ref()
        {
            sender.send_if_modified(|playing| answer(playing.as_mut(), button));
        }
        self.now.borrow().is_some()
    }
}

/// What a player does on `button`: play and pause turn its status over, holding the position
/// where it stood (a pause counts the time played since the position was read). Whether
/// anything changed.
fn answer(playing: Option<&mut NowPlaying>, button: Button) -> bool {
    let Some(playing) = playing else {
        return false;
    };
    let status = match button {
        Button::Play => Status::Playing,
        Button::Pause => Status::Paused,
        Button::Previous | Button::Next => return false,
    };
    if playing.status == status {
        return false;
    }
    let now_ms = crate::players::unix_ms();
    if let Some(progress) = playing.progress.as_mut() {
        if playing.status == Status::Playing {
            let played_ms = now_ms.saturating_sub(progress.read_at_ms);
            progress.position_us += played_ms * 1_000 * u64::from(progress.rate_milli) / 1_000;
        }
        progress.read_at_ms = now_ms;
    }
    playing.status = status;
    true
}

/// Send `now` on `sender` when it differs from what it holds.
fn send_changed(sender: &watch::Sender<Option<NowPlaying>>, now: Option<NowPlaying>) {
    sender.send_if_modified(|playing| {
        if *playing == now {
            return false;
        }
        *playing = now;
        true
    });
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use futures::stream::StreamExt;

    use super::*;
    use crate::players::Progress;

    fn track(title: &str, status: Status) -> NowPlaying {
        NowPlaying {
            genre: Vec::new(),
            title: title.to_string(),
            artist: "Miles Davis".to_string(),
            identity: "Fake Player".to_string(),
            status,
            ..Default::default()
        }
    }

    /// The next change, which a case expects at once.
    async fn change(changes: &mut Changes) -> Option<NowPlaying> {
        tokio::time::timeout(Duration::from_secs(1), changes.next())
            .await
            .expect("no change came")
            .expect("the changes ended")
    }

    /// Players that answer presses as a real one does: play and pause turn the status over and
    /// hold the position where it was, the other buttons change nothing.
    #[tokio::test]
    async fn answering_players_flip_the_status_on_presses() {
        let playing = NowPlaying {
            progress: Some(Progress {
                position_us: 5_000_000,
                rate_milli: 1000,
                read_at_ms: 1_000,
            }),
            ..track("So What", Status::Playing)
        };
        let players = FakePlayers::new(Some(playing)).answering();
        let mut changes = players.changes();

        assert!(players.press(Button::Pause).await);
        let paused = change(&mut changes).await.expect("a player");
        assert_eq!(paused.status, Status::Paused);
        let held = paused.progress.expect("a position");
        assert!(held.position_us > 5_000_000, "{held:?}");

        assert!(players.press(Button::Play).await);
        let resumed = change(&mut changes).await.expect("a player");
        assert_eq!(resumed.status, Status::Playing);
        assert_eq!(
            resumed.progress.expect("a position").position_us,
            held.position_us
        );

        assert!(players.press(Button::Next).await);
        assert_eq!(players.now_playing(), Some(resumed));
        assert_eq!(
            players.presses(),
            [Button::Pause, Button::Play, Button::Next]
        );
    }

    /// Players that were not told to answer leave the status alone.
    #[tokio::test]
    async fn plain_fake_players_ignore_what_a_press_would_do() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        assert!(players.press(Button::Pause).await);
        assert_eq!(
            players.now_playing().map(|now| now.status),
            Some(Status::Playing)
        );
    }

    #[tokio::test]
    async fn the_fake_players_send_each_change_and_record_each_press() {
        let players = FakePlayers::new(None);
        let held = players.clone();
        let mut changes = players.changes();
        assert!(!players.press(Button::Play).await);
        held.set(Some(track("So What", Status::Playing)));
        assert_eq!(
            change(&mut changes).await,
            Some(track("So What", Status::Playing))
        );
        assert_eq!(
            players.now_playing(),
            Some(track("So What", Status::Playing))
        );
        assert!(players.next().await);
        held.set(None);
        assert_eq!(change(&mut changes).await, None);
        assert_eq!(held.presses(), [Button::Play, Button::Next]);
    }

    #[tokio::test]
    async fn setting_the_same_track_again_sends_no_change() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        let mut changes = players.changes();
        players.set(Some(track("So What", Status::Playing)));
        assert!(
            tokio::time::timeout(Duration::from_millis(50), changes.next())
                .await
                .is_err(),
            "the same track again was sent as a change"
        );
        players.set(Some(track("So What", Status::Paused)));
        assert_eq!(
            change(&mut changes).await,
            Some(track("So What", Status::Paused))
        );
    }

    #[tokio::test]
    async fn lost_players_send_none_end_every_change_stream_and_take_no_press() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        let held = players.clone();
        let mut changes = players.changes();
        held.lose();
        assert_eq!(change(&mut changes).await, None);
        let ended = tokio::time::timeout(Duration::from_secs(1), changes.next()).await;
        assert_eq!(ended.expect("the changes ended in time"), None);
        assert_eq!(players.now_playing(), None);
        assert!(!players.press(Button::Play).await);
        assert_eq!(held.presses(), [Button::Play]);
        // A stream asked for afterwards ends at once, and nothing is followed again.
        let later = tokio::time::timeout(Duration::from_secs(1), players.changes().next()).await;
        assert_eq!(later.expect("a later stream ended in time"), None);
        held.set(Some(track("Blue in Green", Status::Playing)));
        assert_eq!(players.now_playing(), None);
    }
}
