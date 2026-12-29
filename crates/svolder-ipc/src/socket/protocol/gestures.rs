// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Numbered gestures on the volume: `Request::VolumeGestures`, and the volume's one goal that every
//! hand moves: `Event::VolumeGoal`.
//!
//! A front end does not work a level out: it says what its hand did, each gesture with the next
//! number, and the daemon counts from the goal, whoever moved that last. Over a connection that
//! loses, delays or swaps messages the front end sends every gesture again that it has not heard was
//! taken, oldest first; a number taken once is not taken again. The answer comes as soon as the
//! gestures are taken, before the device has done anything: how far they are taken, and the goal
//! with them in it. What becomes of them after that comes with the goal.
//!
//! A front end shows the goal with what it has not heard was taken on top of it. Of two goals of one
//! run the one with the higher `n` is newer, whichever came first; one of another run is newer than
//! any it has.
//!
//! A daemon that takes gestures lists the feature
//! [`FEATURE_VOLUME_GESTURES`](super::FEATURE_VOLUME_GESTURES).

use serde::{Deserialize, Serialize};
use svolder_profiles::tone::preset::{NAME_MAX, NameError, checked_name};

/// What a hand did to the volume. Levels are raw steps; one outside the range counts as its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum VolumeMove {
    /// a press of a button or a key, or a notch of a wheel
    Press {
        /// how many steps up, or down where it is negative
        by: i64,
    },
    /// a touch of a level: one below the level shown only lowers, wherever the volume is by then
    Level {
        /// the level touched
        raw: i64,
        /// the level the front end showed
        shown: i64,
    },
    /// the pointer took hold of the volume: it asks for nothing, and begins a drag
    Hold {
        /// where it took hold, on the level shown
        raw: i64,
    },
    /// the pointer moved on, or came down to the level shown: the volume goes with it. Once another
    /// hand has the volume lower than the pointer, it raises nothing until it has come down to there
    Pull {
        /// where the pointer is now
        raw: i64,
    },
    /// a touch that stops what is on its way: the volume stays where it is, or goes on down
    Stop,
    /// the volume is to be no higher than this: it raises nothing, and may be sent twice under two
    /// numbers
    Most {
        /// the level that was shown
        raw: i64,
    },
}

impl VolumeMove {
    /// This gesture as far as it does no harm to do it twice: `None` for one that may raise.
    pub fn twice(self) -> Option<VolumeMove> {
        match self {
            VolumeMove::Press { by } => (by < 0).then_some(self),
            VolumeMove::Level { raw, shown } => (raw < shown).then_some(self),
            VolumeMove::Pull { raw } => Some(VolumeMove::Most { raw }),
            VolumeMove::Hold { .. } | VolumeMove::Stop | VolumeMove::Most { .. } => Some(self),
        }
    }
}

/// A gesture with its number.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeGesture {
    /// its number among its front end's, which count up from 1
    pub n: u64,
    /// what the hand did
    #[serde(flatten)]
    pub does: VolumeMove,
}

/// The gestures of one front end that it has not heard were taken.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeGestures {
    /// the name the front end gave itself: another one each time it starts, that no other has; what a
    /// device's name can be ([`VolumeGestures::named`])
    pub from: String,
    /// the run of the goal it knew as it made them ([`VolumeGoal::run`]), absent before it has heard
    /// one. Of gestures made in another run, or of a front end that names none and is not known, none
    /// raises the volume: they may have been taken there
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    /// the gestures, oldest first: one that is left out is given up
    pub gestures: Vec<VolumeGesture>,
}

impl VolumeGestures {
    /// These under their front end's name as it is kept, without the blanks round it, or in words why
    /// that is no name: blank, longer than [`NAME_MAX`] characters or holding a control character.
    pub fn named(mut self) -> Result<VolumeGestures, String> {
        self.from = match checked_name(&self.from) {
            Ok(name) => name.to_string(),
            Err(NameError::Blank) => return Err("a front end needs a name".to_string()),
            Err(NameError::TooLong(length)) => {
                return Err(format!(
                    "a front end's name is at most {NAME_MAX} characters, not {length}"
                ));
            }
            Err(NameError::Control) => {
                return Err(
                    "a front end's name cannot hold a control character, such as a newline or a tab"
                        .to_string(),
                );
            }
        };
        Ok(self)
    }
}

/// A gesture that was taken and could not be carried out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeMissed {
    /// its number, or that of the last of several
    pub n: u64,
    /// why, for a person to read
    pub text: String,
}

/// How far the gestures of a front end are taken: the goal has them all in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeHand {
    /// the name of the front end
    pub from: String,
    /// the number of the last one taken
    pub taken: u64,
    /// the last one that was not carried out, until the front end makes another
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missed: Option<VolumeMissed>,
}

/// Where the volume is going, by everything any hand has asked of it so far.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeGoal {
    /// the raw step; `null` for a device whose volume was never read
    pub raw: Option<i64>,
    /// its number: of two goals of one run the one with the higher number is newer
    pub n: u64,
    /// the run it is of, another one each time the daemon starts
    pub run: String,
    /// the front ends that made gestures, the last ones only
    pub hands: Vec<VolumeHand>,
}

/// The early answer to gestures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeTaken {
    /// the number of the last gesture of that front end that is taken
    pub taken: u64,
    /// the goal with them
    pub goal: VolumeGoal,
}
