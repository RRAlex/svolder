// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Carrying out what the user asked for: a key press, a click, or an intent, against what
//! the loop is watching.

use crate::tui::app::Side;

use super::arrival::show_found;
use super::*;

/// Press `button` on the player the daemon follows, which the daemon does: a toast says why if
/// the daemon refuses. The keys and clicks ask for no press where there is no player.
fn press_through_daemon(watching: &mut Watching, button: svolder_host::Button) {
    let request = svolder_ipc::Request::HostPress {
        button: button.method().to_ascii_lowercase(),
    };
    let ask = watching
        .backend
        .as_ref()
        .and_then(|backend| backend.daemon_request(request));
    match ask {
        Some(ask) => watching.host.press_through(ask),
        None => watching.app.notify(crate::tui::host::NO_PLAYER),
    }
}

/// Queue one write of the preset library for the job that carries it out.
///
/// A daemon that reads another file than this session edits would take the write into its own
/// file and leave the list looking as if it were lost: it is refused in words, as the other
/// configuration writes are.
fn write_preset<O: Open>(opener: &Opener<O>, watching: &mut Watching, op: PresetOp) {
    if let Some(words) = watching.app.overlays.conn.read_only() {
        watching.app.warn(words);
        return;
    }
    let socket = super::devices::daemon_socket(opener, watching);
    watching.jobs.write_preset(jobs::PresetJob {
        socket,
        file: opener.path.clone(),
        op,
    });
}

/// Focus row `row` of whichever preset list is open: the device's own, or the tone control's.
fn focus_list(app: &mut App, row: usize) {
    match app.presets.device_list.is_some() {
        true => device_presets::focus(app, row),
        false => presets::focus(app, row),
    }
}

/// Read the presets from the configuration file again, for the list that has just opened.
fn read_presets<O: Open>(opener: &Opener<O>, watching: &mut Watching) {
    match Config::load_from(&opener.path) {
        Ok(config) => presets::reread(&mut watching.app, config.presets),
        Err(e) => {
            watching.app.presets.landed = None;
            watching
                .app
                .notify_failure(&Failure::of(Kind::ConfigUnreadable, e.to_string()));
        }
    }
}

/// Carry out one intent exactly as the key that means it would, whichever asked for it: a key
/// press, or mouse support reading a click or the wheel back into the same intent.
///
/// `Quit` ends the loop; `Tui` and `SwitchDevice` are this loop's own to act on; the intents that
/// change configuration (a device, the default device, a preset) are written to the file and
/// told to whatever holds the devices; `Refresh` with the feed already closed reopens the device
/// rather than asking it something it cannot answer; everything else dispatches to the device
/// as any other write.
pub(super) async fn take_intent<O: Open, M: MouseCapture>(
    intent: Intent,
    opener: &Opener<O>,
    watching: &mut Watching,
    mouse: &mut M,
    look: &mut Look,
    screen: &mut dyn Shown,
) -> Flow {
    match intent {
        Intent::Quit => return Flow::Ended(QUIT),
        // A setting is neither a write nor anything the device has heard of: it changes how
        // this loop draws, and is saved where a hand edit would have put it.
        Intent::Tui(change) => {
            look.change(&change, &mut watching.app, mouse);
            // With capture off, a drag button's release goes to the terminal instead, so let
            // the drag go where it last was.
            let let_go = curve_drag::capture_off(&mut watching.app);
            send(let_go, watching).await;
            let let_go = glide::capture_off(&mut watching.app);
            send(let_go, watching).await;
            divider::capture_off(&mut watching.app);
        }
        // The refresh applies whether or not it can be saved, as a `[tui]` change does.
        Intent::AutoEqRefresh(weeks) => {
            look.change_autoeq(weeks, &mut watching.app);
        }
        Intent::Connection(change) => {
            Box::pin(connect::changed(
                opener,
                watching,
                &look.token_site,
                &change,
                look,
                screen,
            ))
            .await;
        }
        Intent::ListAdapters => adapters::list(opener, watching),
        Intent::PickAdapter { address, name } => {
            if Box::pin(adapters::pick(
                opener, watching, address, name, look, screen,
            ))
            .await
                == Switched::GaveUp
            {
                return Flow::Ended(QUIT);
            }
        }
        Intent::RevealToken => connect::reveal(watching, &look.token_site),
        Intent::CopyToken => {
            connect::copy(watching, look);
        }
        Intent::RotateToken => connect::rotate(watching, &look.token_site).await,
        Intent::WebLink => web_box::asked_by_key(watching, true),
        Intent::WebPair => web_box::asked_by_key(watching, false),
        Intent::CopyWebLink => web_box::copy(watching, look),
        Intent::OpenWebLink => web_box::open(watching, look),
        Intent::RotateWebToken => connect::rotate_web(watching, &look.token_site).await,
        Intent::SwitchDevice(name) => {
            if Box::pin(switch_device(opener, watching, &name, look, screen)).await
                == Switched::GaveUp
            {
                return Flow::Ended(QUIT);
            }
        }
        Intent::NewDevice => return Flow::Adding,
        Intent::UpdateDevice(name, device) => {
            let switched = Box::pin(update_device(
                opener, watching, &name, &device, look, screen,
            ))
            .await;
            if switched == Switched::GaveUp {
                return Flow::Ended(QUIT);
            }
        }
        Intent::RemoveDevice(name) => {
            match Box::pin(remove_device(opener, watching, &name, look, screen)).await {
                Removed::Kept => {}
                Removed::Empty => return Flow::Adding,
                Removed::GaveUp => return Flow::Ended(QUIT),
            }
        }
        Intent::DefaultDevice(name) => {
            let op = match &name {
                Some(device) => DeviceConfigOp::SetDefault {
                    device: device.clone(),
                },
                None => DeviceConfigOp::ClearDefault,
            };
            write_device(opener, watching, look, screen, op, move |path| {
                Config::set_default_device(path, name.as_deref())
            })
            .await;
        }
        // The preset list's writes are queued: the daemon writes the library while one runs, the
        // file's own writer does when none does, and the loop is never held for either.
        Intent::SavePreset(preset) => {
            let op = PresetOp::Save {
                preset: Box::new(preset),
                force: false,
            };
            write_preset(opener, watching, op);
        }
        Intent::UpdatePreset(name, mut preset) => {
            preset.name = name;
            let op = PresetOp::Update {
                preset: Box::new(preset),
            };
            write_preset(opener, watching, op);
        }
        Intent::RenamePreset(from, to) => {
            write_preset(opener, watching, PresetOp::Rename { from, to });
        }
        Intent::RemovePreset(name) => {
            write_preset(opener, watching, PresetOp::Delete { name });
        }
        // The list shows the file as it stands when it opens, whatever wrote it since.
        Intent::ReadPresets => read_presets(opener, watching),
        Intent::AutoEqSearch { ask, soon } => {
            let call = watching.backend.as_ref().and_then(|backend| {
                let request = crate::autoeq::search_op(&ask.query, ask.refresh);
                let within = Some(crate::autoeq::SEARCH_WAIT);
                let call = backend.daemon_long_request(request, within)?;
                Some(Box::pin(call) as jobs::Call)
            });
            watching.jobs.search(call, ask, soon);
        }
        Intent::AutoEqImport {
            variant,
            name,
            target,
        } => {
            let socket = watching.backend.as_ref().and_then(Backend::daemon_socket);
            watching.jobs.import(socket, *variant, name, target);
        }
        Intent::Speakers(call) => start_speakers(watching, *call),
        Intent::Scene(op) => {
            let socket = watching.backend.as_ref().and_then(Backend::daemon_socket);
            watching.jobs.scene(socket, op);
        }
        Intent::HostEq(op) => computer::eq(watching, *op),
        Intent::MoveToDac(name) => computer::move_to_dac(watching, name),
        // The computer's volume and mute: a request to the daemon when joined to one, else the
        // loop's own sink. Nothing of it is asked while host audio is not shown.
        Intent::HostVolume(percent) if watching.app.host_shown() => {
            computer::volume(watching, percent);
        }
        Intent::HostMute if watching.app.host_shown() => computer::mute(watching),
        Intent::HostPress(button) if watching.app.host_shown() => {
            if watching.app.host.daemon_owns() {
                press_through_daemon(watching, button);
            } else if !watching.host.press(button) {
                watching.app.notify(crate::tui::host::NO_PLAYER);
            }
        }
        Intent::HostVolume(_) | Intent::HostMute | Intent::HostPress(_) => {}
        // The link is gone for good, so there is nothing to ask: reading the device again is
        // what opening it again does.
        // The same goes for a loop with no device open: reading it again is opening it again.
        Intent::Refresh if !watching.feed_open || watching.app.session.holding.is_some() => {
            // Whatever a wait for the daemon would find, this open looks at it first.
            watching.reconnect = None;
            let landing = matches!(watching.app.session.holding, Some(Holding::Nothing { .. }));
            let app = &watching.app;
            // The computer's side stays where a device is waited for behind it, or the user went
            // to it themselves.
            let stays = app.computer_alone() && (!landing || app.side_picked);
            // A start that found no computer to show has shown neither side yet.
            let switched = match landing && app.side == Side::Dac && !app.side_picked {
                true => Box::pin(start_again(opener, watching, look, screen)).await,
                false => Box::pin(switch(opener, watching, None, look, screen)).await,
            };
            match switched {
                Switched::GaveUp => return Flow::Ended(QUIT),
                Switched::Opened if stays && watching.app.session.holding.is_none() => {
                    watching.app.say_here();
                }
                // A retry of a start that opened nothing is a start: it lands on the device
                // screen, the way a switch from the list does, not on the list it was asked from.
                Switched::Opened if landing => show_found(&mut watching.app, false),
                Switched::Opened | Switched::Stayed => {}
            }
        }
        other => dispatch(other, watching).await,
    }
    Flow::Continue
}

/// Carry out one key press: whatever the app reads it as, carried out in the order it asked
/// for it.
///
/// A click on a tab or on a word of a border comes through here too, so a key pressed and a key
/// clicked go the very same way.
pub(super) async fn take_key<O: Open, M: MouseCapture>(
    key: KeyEvent,
    opener: &Opener<O>,
    watching: &mut Watching,
    mouse: &mut M,
    look: &mut Look,
    screen: &mut dyn Shown,
) -> Flow {
    let intents = watching.app.key(key);
    take_intents(intents, opener, watching, mouse, look, screen).await
}

/// Carry out `intents` one after the other as [`take_intent`] does, stopping at the first that
/// ends the loop or asks for a device to be added.
pub(super) async fn take_intents<O: Open, M: MouseCapture>(
    intents: Vec<Intent>,
    opener: &Opener<O>,
    watching: &mut Watching,
    mouse: &mut M,
    look: &mut Look,
    screen: &mut dyn Shown,
) -> Flow {
    for intent in intents {
        match take_intent(intent, opener, watching, mouse, look, screen).await {
            // A `q` or Ctrl-C pressed while a write of the configuration file was waited for: the
            // write was seen through, and the loop ends now.
            Flow::Continue if watching.give_up_asked => return Flow::Ended(QUIT),
            Flow::Continue => {}
            ended => return ended,
        }
    }
    Flow::Continue
}

/// Carry out one [`MouseAction`] that mouse support resolved a click or the wheel to: what it
/// moves in the app, then every intent it asks for, as a key press asks for its own.
pub(super) async fn apply_action<O: Open, M: MouseCapture>(
    action: MouseAction,
    opener: &Opener<O>,
    watching: &mut Watching,
    mouse: &mut M,
    look: &mut Look,
    screen: &mut dyn Shown,
) -> Flow {
    let intents = asked_by(action, &mut watching.app);
    take_intents(intents, opener, watching, mouse, look, screen).await
}

/// What `action` asks for once it has moved what it moves in the app: nothing for one that only
/// moves the focus, a screen, a box or a divider.
///
/// A click that writes a value is the user changing it, as the key would, so the row it writes to
/// earns the same sweep. `BandEdit` is finished the way a band key's writes are, so the wheel over
/// a band in Flat mode switches the tone control to EQ as the key would. A level bar is set from
/// the cell under the pointer, held while the button is down and written where it is let go
/// ([`glide`]), and a band's point on the tone curve goes the same way ([`curve_drag`]).
fn asked_by(action: MouseAction, app: &mut App) -> Vec<Intent> {
    let enter = KeyEvent::from(crossterm::event::KeyCode::Enter);
    let mut intents = Vec::new();
    match action {
        // A key notes the row it writes to itself.
        MouseAction::Key(code) => return app.key(KeyEvent::from(code)),
        MouseAction::PresetPick(row) => {
            focus_list(app, row);
            return app.key(enter);
        }
        MouseAction::ScenePick(row) => {
            if app.scenes.list.as_ref().map(|list| list.row) == Some(row) {
                return app.key(enter);
            }
            crate::tui::boxes::scenes::focus(app, row);
        }
        // Neither the switch, the player's buttons nor the set list marks a row as written to.
        MouseAction::Target(side) => return app.click_target(side),
        MouseAction::Transport(button) => return app.click_transport(button),
        MouseAction::SetRow(row) => return app.click_set_row(row),
        MouseAction::Intent(intent) => intents = vec![intent],
        MouseAction::BandEdit(writes) => intents = app.band_edit(writes),
        MouseAction::ToggleTone(row) => intents = app.click_tone_row(row),
        MouseAction::StepMode(dir) => intents = app.step_tone_mode(dir),
        MouseAction::PointField { point, field } => intents = app.click_point_field(point, field),
        MouseAction::Crossfeed { row, step } => intents = app.click_crossfeed(row, step),
        MouseAction::Tube { row, step } => intents = app.click_tube(row, step),
        MouseAction::Ld { row, step } => intents = app.click_ld(row, step),
        MouseAction::LdOn => intents = app.ld_toggle(None),
        MouseAction::Grab { band, gesture, at } => curve_drag::start(app, band, gesture, at),
        MouseAction::DragTo { at, curve } => intents = curve_drag::to(app, curve, at),
        MouseAction::Release { at, curve } => {
            intents = curve_drag::release(app, curve.map(|curve| (curve, at)));
        }
        MouseAction::BarPress { bar, at, area } => intents = glide::press(app, bar, area, at),
        MouseAction::BarTo { at, area } => intents = glide::to(app, area, at),
        MouseAction::BarRelease { at, area } => {
            intents = glide::release(app, area.map(|area| (area, at)));
        }
        MouseAction::Mascot => app.mascot.click(app.now),
        MouseAction::Focus(pane, row) => app.focus(pane, row),
        MouseAction::Band(band) => app.focus_band(band),
        MouseAction::Screen(screen) => app.show(screen),
        MouseAction::Stage(stage) => app.enter_stage(stage),
        MouseAction::PresetGo(row) => focus_list(app, row),
        MouseAction::Setting(at) => app.overlays.settings = Some(at),
        MouseAction::AdapterAt(at) => {
            use crate::tui::boxes::connections::Modal;
            if let Some(Modal::Adapters(list)) = app.overlays.conn.modal.as_mut() {
                list.at = at;
            }
        }
        MouseAction::DismissToast => app.dismiss_toast(),
        MouseAction::EditBand { band, field } => edit_line::open_at(app, band, field),
        MouseAction::DividerPress { at } => divider::press(app, at),
        MouseAction::DividerTo { at } => divider::to(app, at),
        MouseAction::DividerRelease => divider::release(app),
        MouseAction::DividerReset => divider::reset(app, Instant::now()),
    }
    app.touched(&intents);
    intents
}

/// Send a call to the virtual speakers' sets to the daemon, off the loop.
pub(super) fn start_speakers(
    watching: &mut Watching,
    call: crate::tui::boxes::speakers::SpeakersCall,
) {
    let socket = watching.backend.as_ref().and_then(Backend::daemon_socket);
    watching.jobs.speakers(socket, call);
}
