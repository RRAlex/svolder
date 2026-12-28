// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube node in the manager: the plugin file, the config's node, the fallback when the chain
//! does not come up with it.

use super::*;
use crate::eq::tube::{TubeConf, TubeSettings};

fn plugins(f: &Fixture) -> PathBuf {
    f.dir.join("state/svolder/plugins")
}

fn with_tube(name: &str) -> ApplyRequest {
    let mut asked = request(name);
    asked.tube = Some(TubeConf {
        settings: TubeSettings::default(),
        source: None,
        path: None,
    });
    asked
}

/// The plugin files in the plugins directory, by name.
fn files(f: &Fixture) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(plugins(f))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn conf(f: &Fixture) -> String {
    std::fs::read_to_string(f.dir.join("config/svolder/host-eq.conf")).unwrap()
}

#[tokio::test]
async fn the_first_apply_with_the_node_writes_the_named_plugin_and_puts_the_node_last() {
    let f = Fixture::new();
    let mut asked = with_tube("Tube");
    asked.speakers = Some(SpeakersConf {
        id: "set".to_string(),
        wav: PathBuf::from("/state/svolder/speakers/set/set.wav"),
        on: false,
    });
    let state = f.host(Manager::Process).apply(asked).await.unwrap();
    assert!(state.tube_loaded && !state.tube_on);
    let name = format!("svolder-tube-{}.so", svolder_tube_so::PLUGIN_HASH);
    assert_eq!(
        files(&f),
        vec![name.clone()],
        "the plugin, and no temporary file"
    );
    let path = plugins(&f).join(&name);
    assert_eq!(std::fs::read(&path).unwrap(), svolder_tube_so::PLUGIN);

    let text = conf(&f);
    let node = text
        .lines()
        .position(|line| line.contains("name = tube "))
        .expect("the node is in the config");
    let speakers = text
        .lines()
        .position(|line| line.contains("name = rvs "))
        .unwrap();
    assert!(node > speakers, "the node is after the speakers' stage");
    let line = text.lines().nth(node).unwrap();
    assert!(line.contains(&format!("plugin = \"{}\"", path.display())));
    assert!(line.contains("label = svolder_tube"));
    for port in (0..23).map(svolder_tube::ports::control) {
        assert!(
            line.contains(&format!("\"{}\" =", port.name)),
            "{}",
            port.name
        );
    }
    assert!(line.contains("\"on\" = 0 "), "off in the config: {line}");
    assert!(text.contains(r#"{ output = "lvs:Out" input = "tube:in_l" }"#));
    assert!(text.contains(r#"{ output = "rvs:Out" input = "tube:in_r" }"#));
    assert!(text.contains(r#"outputs = [ "tube:out_l" "tube:out_r" ]"#));
    assert!(!text.contains(r#"outputs = [ "lvs:Out""#));
}

#[tokio::test]
async fn a_chain_that_does_not_come_up_with_the_node_is_applied_without_it() {
    let f = Fixture::new();
    // A file that is no plugin: the fake chain dies when its config names a tube plugin.
    let broken = f.dir.join("broken.so");
    std::fs::write(&broken, b"not an elf").unwrap();
    std::fs::write(f.dir.join("pipewire-dies-with-tube"), "").unwrap();
    let mut asked = with_tube("Broken");
    asked.tube.as_mut().unwrap().source = Some(broken);
    let host = f.host(Manager::Process);
    let state = host.apply(asked).await.unwrap();
    assert!(state.on, "the EQ is applied");
    assert!(!state.tube_loaded && !state.tube_on);
    assert!(!conf(&f).contains("tube"), "the config has no node");
    assert_eq!(
        f.log("pipewire.log").len(),
        2,
        "started with it, then without"
    );
    let note = Chain::take_tube_note(&host).unwrap();
    assert!(note.contains("without it"), "{note}");
    assert_eq!(Chain::take_tube_note(&host), None, "said once");
    assert!(files(&f).is_empty(), "the plugin nobody loads is swept");
}

#[tokio::test]
async fn a_plugins_directory_that_cannot_be_written_leaves_the_node_out() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    std::fs::create_dir_all(plugins(&f)).unwrap();
    std::fs::set_permissions(plugins(&f), std::fs::Permissions::from_mode(0o555)).unwrap();
    let host = f.host(Manager::Process);
    let state = host.apply(with_tube("Locked")).await.unwrap();
    std::fs::set_permissions(plugins(&f), std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(state.on && !state.tube_loaded);
    assert!(!conf(&f).contains("tube"));
    assert_eq!(f.log("pipewire.log").len(), 1, "no second start was needed");
    let note = Chain::take_tube_note(&host).unwrap();
    assert!(note.contains("plugin could not be written"), "{note}");
}

#[tokio::test]
async fn other_plugin_files_go_only_after_the_new_chain_is_up() {
    let f = Fixture::new();
    std::fs::create_dir_all(plugins(&f)).unwrap();
    let old = plugins(&f).join("svolder-tube-000000000000.so");
    std::fs::write(&old, b"an earlier chain's plugin").unwrap();
    let other = plugins(&f).join("notes.txt");
    std::fs::write(&other, b"not ours").unwrap();

    // A chain that does not come up leaves the old plugin where it was.
    std::fs::write(f.dir.join("pipewire-dies"), "").unwrap();
    let host = f.host(Manager::Process);
    assert!(host.apply(with_tube("Down")).await.is_err());
    assert!(old.exists(), "the earlier chain still needs it");
    std::fs::remove_file(f.dir.join("pipewire-dies")).unwrap();

    host.apply(with_tube("Up")).await.unwrap();
    assert!(!old.exists(), "swept once the new chain is up");
    assert!(other.exists(), "only the plugin files are ours");
    assert_eq!(files(&f).len(), 2);

    // Without the node the plugin goes too, and a remove takes the rest.
    host.apply(request("Plain")).await.unwrap();
    assert_eq!(files(&f), vec!["notes.txt".to_string()]);
    host.apply(with_tube("Again")).await.unwrap();
    assert_eq!(files(&f).len(), 2);
    host.remove().await.unwrap();
    assert_eq!(files(&f), vec!["notes.txt".to_string()]);
    let state = host.state().unwrap();
    assert!(
        !state.tube_loaded && state.tube.is_some(),
        "the settings stay"
    );
}

#[tokio::test]
async fn a_kept_config_holds_the_node_off_and_names_the_same_file() {
    let f = Fixture::new();
    let host = f.host(Manager::Process);
    let mut asked = with_tube("Kept");
    host.apply(asked.clone()).await.unwrap();
    let applied = conf(&f);
    let mut louder = TubeSettings::default();
    louder.knobs_mut().amount_db = 20.0;
    asked.tube.as_mut().unwrap().settings = louder;
    host.keep_conf(asked).await.unwrap();
    let kept = conf(&f);
    assert_ne!(kept, applied, "the settings a restart finds");
    assert!(kept.contains("\"amount\" = 20 "), "{kept}");
    assert!(kept.contains("\"on\" = 0 "));
    assert!(!host.kept_without_tube(), "the node was written");
}

#[tokio::test]
async fn a_kept_config_that_cannot_write_the_plugin_says_it_has_no_node() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    let host = f.host(Manager::Process);
    host.apply(request("Kept")).await.unwrap();
    std::fs::create_dir_all(plugins(&f)).unwrap();
    std::fs::set_permissions(plugins(&f), std::fs::Permissions::from_mode(0o555)).unwrap();
    host.keep_conf(with_tube("Kept")).await.unwrap();
    std::fs::set_permissions(plugins(&f), std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(!conf(&f).contains("tube"));
    assert!(
        host.kept_without_tube(),
        "the controller must not pay the headroom"
    );
}

#[tokio::test]
async fn a_tube_setting_outside_its_range_is_refused_before_anything_changes() {
    let f = Fixture::new();
    let mut asked = with_tube("Bad");
    asked.tube.as_mut().unwrap().settings.load.rating_ohm = 0.0;
    let failure = f.host(Manager::Process).apply(asked).await.unwrap_err();
    assert!(failure.what.contains("zload"), "{failure:?}");
    assert!(f.written().is_empty(), "{:?}", f.written());
}

/// What the fake `systemctl` was asked to do, in order, with the reads left out.
fn unit_verbs(f: &Fixture) -> Vec<String> {
    f.systemctl_writes()
        .into_iter()
        .map(|line| line.replace("--user ", ""))
        .collect()
}

#[tokio::test]
async fn a_unit_whose_pipewire_dies_after_its_first_good_status_is_applied_without_the_node() {
    let f = Fixture::new();
    // The unit runs the fake pipewire, which exits a moment after it started because its
    // config loads the plugin: systemd called it `active` when it forked, and runs it again.
    std::fs::write(f.dir.join("unit-runs-pipewire"), "").unwrap();
    std::fs::write(f.dir.join("pipewire-dies-late-with-tube"), "").unwrap();
    let host = f.host(Manager::Systemd);
    let state = host.apply(with_tube("Late")).await.unwrap();
    assert!(state.on, "the EQ is applied");
    assert!(!state.tube_loaded && !state.tube_on, "{state:?}");
    assert!(!conf(&f).contains("tube"), "the config has no node");
    let note = Chain::take_tube_note(&host).unwrap();
    assert!(note.contains("without it"), "{note}");
    let verbs = unit_verbs(&f);
    let restarts: Vec<usize> = (0..verbs.len())
        .filter(|at| verbs[*at] == "restart svolder-host-eq.service")
        .collect();
    assert_eq!(
        restarts.len(),
        2,
        "started with it, then without: {verbs:?}"
    );
    assert!(
        verbs[restarts[0]..restarts[1]].contains(&"reset-failed svolder-host-eq.service".into()),
        "the failure is forgotten before the second start: {verbs:?}"
    );
    assert!(files(&f).is_empty(), "the plugin nobody loads is swept");
}

#[tokio::test]
async fn a_unit_that_restarts_itself_after_the_node_showed_is_applied_without_it() {
    let f = Fixture::new();
    std::fs::write(f.dir.join("unit-runs-pipewire"), "").unwrap();
    std::fs::write(f.dir.join("unit-flaps"), "").unwrap();
    let state = f
        .host(Manager::Systemd)
        .apply(with_tube("Flaps"))
        .await
        .unwrap();
    assert!(state.on && !state.tube_loaded, "{state:?}");
    assert!(!conf(&f).contains("tube"));
}

#[tokio::test]
async fn a_unit_that_comes_up_with_the_node_keeps_it_and_forgets_no_failure() {
    let f = Fixture::new();
    std::fs::write(f.dir.join("unit-runs-pipewire"), "").unwrap();
    let state = f
        .host(Manager::Systemd)
        .apply(with_tube("Fine"))
        .await
        .unwrap();
    assert!(state.on && state.tube_loaded, "{state:?}");
    assert!(conf(&f).contains("tube"));
    assert!(
        !unit_verbs(&f)
            .iter()
            .any(|verb| verb.starts_with("reset-failed")),
        "{:?}",
        unit_verbs(&f)
    );
    assert_eq!(
        unit_verbs(&f)
            .iter()
            .filter(|verb| verb.starts_with("restart"))
            .count(),
        1
    );
}

#[tokio::test]
async fn a_chain_whose_graph_never_shows_the_node_is_applied_without_it_under_every_manager() {
    for manager in [Manager::Process, Manager::Child] {
        let f = Fixture::new();
        // The process lives, and the graph has no node with the stage's controls.
        std::fs::write(f.dir.join("no-pw-dump"), "").unwrap();
        let host = f.host(manager);
        let state = host.apply(with_tube("Silent")).await.unwrap();
        assert!(state.on && !state.tube_loaded, "{manager:?} {state:?}");
        assert!(!conf(&f).contains("tube"), "{manager:?}");
        assert_eq!(f.log("pipewire.log").len(), 2, "{manager:?}");
        let note = Chain::take_tube_note(&host).unwrap();
        assert!(note.contains("without it"), "{note}");
        assert!(
            note.contains("not in the graph"),
            "says what was seen: {note}"
        );
    }
}

#[tokio::test]
async fn a_retry_that_fails_to_stage_cleans_up_as_a_chain_that_did_not_start() {
    let f = Fixture::new();
    // The unit is loaded, so every start stops and disables it first; the first chain dies with
    // the tube and, as it dies, makes `disable` fail for the retry.
    std::fs::write(f.dir.join("loaded-anyway"), "").unwrap();
    std::fs::write(f.dir.join("pipewire-dies-with-tube"), "").unwrap();
    std::fs::write(f.dir.join("then-disable-fails"), "").unwrap();
    let host = f.host(Manager::Process);
    let failure = host.apply(with_tube("Retry")).await.unwrap_err();
    assert!(failure.what.contains("access denied"), "{failure:?}");
    let left: Vec<String> = f
        .written()
        .into_iter()
        .filter(|file| !file.contains("/plugins/"))
        .collect();
    assert!(
        left.is_empty(),
        "the broken config and the autostart entry are taken away again: {left:?}"
    );
    assert!(host.state().is_none() || !host.state().unwrap().on);
}

/// The `Mult` of the preamp node in a config.
fn preamp_mult(text: &str) -> f64 {
    let node = text
        .lines()
        .find(|line| line.contains("name = lpre "))
        .unwrap();
    let at = node.find("Mult = ").unwrap() + "Mult = ".len();
    node[at..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap()
}

#[tokio::test]
async fn a_config_with_the_node_pays_the_reserve_in_its_preamp_and_one_without_pays_nothing() {
    let f = Fixture::new();
    f.host(Manager::Process)
        .apply(request("Plain"))
        .await
        .unwrap();
    let plain = preamp_mult(&conf(&f));
    f.host(Manager::Process)
        .apply(with_tube("Tube"))
        .await
        .unwrap();
    let with_node = preamp_mult(&conf(&f));
    let want = plain * 10f64.powf(-f64::from(svolder_tube::presets::RESERVE_DB) / 20.0);
    assert!(
        (with_node - want).abs() < 1e-6 * want.abs().max(1.0),
        "{plain} with the node's reserve is {want}, not {with_node}"
    );
}

#[tokio::test]
async fn a_remove_clears_every_stage_that_was_on_or_loaded_and_keeps_the_settings() {
    use crate::eq::crossfeed::{CrossfeedSettings, Model};
    let f = Fixture::new();
    let host = f.host(Manager::Process);
    let crossfeed = CrossfeedSettings::for_model(Model::MidSide);
    let mut asked = with_tube("All");
    asked.flat = true;
    asked.crossfeed = Some(crossfeed.clone());
    asked.speakers = Some(SpeakersConf {
        id: "set".to_string(),
        wav: PathBuf::from("/state/svolder/speakers/set/set.wav"),
        on: true,
    });
    host.apply(asked).await.unwrap();
    // The stages switched on live, as the controller records them.
    let mut state = host.state().unwrap();
    state.crossfeed_on = true;
    state.speakers_on = true;
    state.tube = Some(TubeSettings::default());
    state.tube_on = true;
    assert!(state.flat && state.tube_loaded);
    assert!(state.crossfeed_loaded.is_some() && state.speakers_loaded.is_some());
    state
        .save(&f.dir.join("state/svolder/host-eq.toml"))
        .unwrap();

    host.remove().await.unwrap();
    let state = host.state().unwrap();
    assert!(!state.on, "on");
    assert!(!state.flat, "flat");
    assert!(!state.crossfeed_on, "crossfeed_on");
    assert!(!state.speakers_on, "speakers_on");
    assert!(!state.tube_on, "tube_on");
    assert!(!state.tube_loaded, "tube_loaded");
    assert_eq!(state.crossfeed_loaded, None);
    assert_eq!(state.speakers_loaded, None);
    assert_eq!(state.crossfeed, Some(crossfeed));
    assert_eq!(state.speakers.as_deref(), Some("set"));
    assert_eq!(state.tube, Some(TubeSettings::default()));
}
