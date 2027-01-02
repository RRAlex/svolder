// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The loop's writes while a daemon says its configuration file is missing: nothing is written,
//! the daemon's words are shown, and the screen holds what it held before.

use std::path::PathBuf;

use svolder_ipc::config::{INTRO, RefreshWeeks};
use svolder_ipc::{ColorDepth, TuiValue};

use super::*;
use crate::test_support::stub_daemon::StubServer;
use crate::tui::app::ConnChange;
use crate::tui::app::TuiChange;
use crate::tui::boxes::presets::Done;

/// A session on a daemon that reads the returned file, which is gone, and says so.
async fn on_a_daemon_missing_its_file() -> (StubServer, PathBuf, Watching, Look) {
    let (daemon, path, watching) = on_a_daemon().await;
    daemon.says(None, Some(&path.display().to_string()));
    daemon.config_missing(true);
    std::fs::remove_file(&path).expect("the file is removed");
    let mut look = Look::new(TuiConfig::default(), true, ColorDepth::Ansi16, path.clone());
    look.token_site = look_over(&state_home()).0.token_site;
    look.socket = Some(daemon.socket.clone());
    (daemon, path, watching, look)
}

/// The toast shown, which must be the daemon's missing-file words.
fn assert_said_missing(watching: &Watching) {
    let text = watching.app.toast().map(|toast| toast.text.clone());
    let said = text
        .as_deref()
        .is_some_and(svolder_ipc::socket::daemon_version::is_config_missing_refusal);
    assert!(said, "got {text:?}");
}

#[tokio::test]
async fn a_settings_change_is_not_written_and_the_setting_goes_back() {
    let (_daemon, path, watching, mut look) = on_a_daemon_missing_its_file().await;
    let intro = look.tui.intro;
    let weeks = watching.app.presets.autoeq_weeks;
    let opener = opener_on_nothing(path.clone());

    let watching = taken(
        Intent::Tui(TuiChange::Set(&INTRO, TuiValue::Bool(!intro))),
        &opener,
        watching,
        &mut look,
    )
    .await;
    let next = Intent::AutoEqRefresh(RefreshWeeks::Never);
    let mut watching = taken(next, &opener, watching, &mut look).await;
    look.settle(&mut watching).await;

    assert!(!path.exists(), "the file was made again");
    assert_eq!(look.tui.intro, intro);
    assert_eq!(watching.app.tui.intro, intro);
    assert_eq!(watching.app.presets.autoeq_weeks, weeks);
    assert_said_missing(&watching);
    watching.close().await;
}

#[tokio::test]
async fn a_connect_row_and_an_adapter_pick_are_not_written() {
    let (_daemon, path, watching, mut look) = on_a_daemon_missing_its_file().await;
    let opener = opener_on_nothing(path.clone());

    let mut watching = taken(
        Intent::Connection(ConnChange::McpWrites(true)),
        &opener,
        watching,
        &mut look,
    )
    .await;
    assert!(!path.exists(), "the row made the file again");
    assert!(!watching.app.overlays.conn.mcp.writes);
    assert_said_missing(&watching);

    watching.app.dismiss_toast();
    let pick = Intent::PickAdapter {
        address: "00:11:22:33:44:55".into(),
        name: "hci1".into(),
    };
    let watching = taken(pick, &opener, watching, &mut look).await;
    assert!(!path.exists(), "the pick made the file again");
    assert_eq!(watching.app.overlays.conn.adapter, None);
    assert_said_missing(&watching);
    watching.close().await;
}

#[tokio::test]
async fn a_refused_preset_write_leaves_the_list_as_it_is() {
    let (_daemon, path, mut watching, _look) = on_a_daemon_missing_its_file().await;
    watching.app.devices.rows = device_rows();
    let rows = watching.app.devices.rows.len();
    watching.app.devices.in_file = device_rows().into_iter().map(|row| row.name).collect();
    let opener = opener_on_nothing(path.clone());
    let words =
        svolder_ipc::socket::daemon_version::config_missing_refusal(&path.display().to_string());

    folded(Done::PresetWritten(Err(words)), &opener, &mut watching);

    assert_eq!(watching.app.devices.rows.len(), rows);
    assert_said_missing(&watching);
    watching.close().await;
}
