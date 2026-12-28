// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The question a change of the computer's tube stage asks when it makes quiet passages louder:
//! what a call leaves the stage as, the rise measured on the stage itself, and the words.

use svolder_host::eq::tube::{TubeOp, TubeSettings, TubeView, low_level_rise_db};
use svolder_ipc::host::{tube_voicing_label, tube_voicing_word};

use super::{Ask, MAX_RISE_DB};

/// The stage's state a call leaves it in, played on the settings with the controller's own
/// transition. A roll is played with seed 0, so the number it lands on, and with it the measured
/// rise, is approximate by design (the number moves the rise by 0.06 dB at most).
pub(super) struct Played {
    pub(super) settings: TubeSettings,
    pub(super) on: bool,
}

impl Played {
    pub(super) fn apply(&mut self, op: TubeOp) -> Result<(), String> {
        match op {
            TubeOp::On => self.on = true,
            TubeOp::Off => self.on = false,
            _ => {
                self.settings = self.settings.after(&op, 0).map_err(|why| why.message)?;
            }
        }
        Ok(())
    }
}

/// The low-level rise, in dB, above which a change asks: the volume rule's step.
const ASK_RISE_DB: f32 = MAX_RISE_DB as f32;

/// How much more than what plays the rise of the settings a call leaves must be for it to ask.
const ASK_RISE_MARGIN_DB: f32 = 0.5;

/// The question a change asks when the settings it leaves make quiet passages louder, against
/// loud ones, by more than [`ASK_RISE_DB`] and by more than [`ASK_RISE_MARGIN_DB`] over what plays
/// now (nothing with the stage off). Lowering, turning off and a change that stays at or under
/// the step never ask. Peaks stay under the chain's ceiling at any setting; the question is for
/// the quiet passages. The two rises are measured on the real stage on a blocking thread.
pub(super) async fn lifts_quiet_passages(
    before: &TubeView,
    after: &Played,
    held: bool,
) -> Option<Ask> {
    let cause = if held { Cause::HeldTube } else { Cause::Tube };
    rise_question(before, after, cause, measure_rise).await
}

/// The low-level rise of `settings` on the real stage, at 48 kHz.
pub(super) fn measure_rise(settings: &TubeSettings) -> Option<f32> {
    low_level_rise_db(settings, 0)
}

/// What brings the stage to the settings a question is about.
#[derive(Clone, Copy)]
pub(super) enum Cause {
    /// A `set_host_tube` call.
    Tube,
    /// A `set_host_tube` call on a stage the bypass holds: nothing is heard until the bypass ends.
    HeldTube,
    /// Ending the bypass that holds the stage.
    Bypass,
    /// Recalling a scene.
    Scene,
}

/// The one measurement at a time: further calls wait their turn without holding a thread.
static RISE_PERMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Runs `work` on a blocking thread once every earlier measurement is done; `None` when it did
/// not finish (a panic).
pub(super) async fn measured<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let _turn = RISE_PERMIT.acquire().await.ok()?;
    tokio::task::spawn_blocking(work).await.ok()
}

/// The question for what `cause` leaves the stage as `after`, against what plays in `before`.
pub(super) async fn rise_question(
    before: &TubeView,
    after: &Played,
    cause: Cause,
    measure: fn(&TubeSettings) -> Option<f32>,
) -> Option<Ask> {
    let tag = match cause {
        Cause::Tube | Cause::HeldTube => "host_tube",
        Cause::Bypass => "host_bypass_tube",
        Cause::Scene => "host_scene_tube",
    };
    if !after.on || (before.on && before.settings == after.settings) {
        return None;
    }
    let (was_on, was) = (before.on, before.settings);
    let now = after.settings;
    let rises = measured(move || {
        let now_rise = measure(&now)?;
        let was_rise = if was_on && now_rise > ASK_RISE_DB {
            measure(&was)?
        } else {
            0.0
        };
        Some((now_rise, was_rise))
    })
    .await
    .flatten();
    let what = match (cause, before.on) {
        (Cause::Bypass, _) => "ending the bypass, which brings the computer's tube stage back,",
        (Cause::Scene, false) => "recalling this scene, which turns the computer's tube stage on,",
        (Cause::Scene, true) => "recalling this scene, which changes the computer's tube stage,",
        (Cause::Tube, false) => "turning the computer's tube stage on",
        (Cause::Tube, true) => "changing the computer's tube stage",
        (Cause::HeldTube, _) => {
            "changing the tube stage the bypass holds, which plays once the bypass ends,"
        }
    };
    let title = match cause {
        Cause::Bypass => "End the bypass",
        Cause::Tube | Cause::HeldTube | Cause::Scene => "Colour the sound with the tube stage",
    };
    let voicing = tube_voicing_word(after.settings.voicing);
    let label = tube_voicing_label(after.settings.voicing);
    let Some((now_rise, was_rise)) = rises else {
        return Some(Ask {
            message: format!(
                "{what} cannot be judged: the tube stage's rise of quiet passages against loud \
                 ones could not be measured for the {label} voicing, so it is not known to stay \
                 at or under {ASK_RISE_DB} dB"
            ),
            title: title.to_string(),
            state: format!(
                "{tag}|unmeasured|{voicing}|{}|{}",
                after.settings.knobs().tube,
                before.on
            ),
        });
    };
    if now_rise <= ASK_RISE_DB || now_rise - was_rise <= ASK_RISE_MARGIN_DB {
        return None;
    }
    Some(Ask {
        message: format!(
            "{what} with the {label} voicing makes quiet passages {now_rise:.1} dB louder \
             against loud ones, more than {ASK_RISE_DB} dB (peaks stay under the chain's ceiling)"
        ),
        title: title.to_string(),
        state: format!(
            "{tag}|{voicing}|{}|{:.1}|{}",
            after.settings.knobs().tube,
            now_rise,
            before.on
        ),
    })
}
