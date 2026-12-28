// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the daemon serves its other front ends with, the MQTT client, the MCP server and the web
//! UI, each brought in line with its section of the configuration.

use std::sync::Arc;

use svolder_ipc::config::{McpConfig, MqttConfig, WebConfig};
use svolder_ipc::{CODE_USAGE, MqttStatus, Response};
use svolder_profiles::tone::preset::Preset;

use super::Daemon;
use crate::device::DeviceHandle;
use crate::fleet::DaemonFleet;
use crate::locks::locked;
use crate::log;
use crate::mcp::McpServer;
use crate::mqtt_bridge::Bridge;
use crate::web::WebServer;
use crate::web::https::Https;
use crate::writer::{Mode, Origin};

/// The MQTT client the daemon runs, the section the next one is started from while the one
/// before it stops, and whether the daemon's own stop has begun — after which no bridge is
/// started at all.
#[derive(Default)]
pub(super) struct BridgeSlot {
    running: Option<Bridge>,
    starting: Option<MqttConfig>,
    stopping: bool,
}

impl Daemon {
    /// Bring the MQTT client in line with `mqtt` and the devices as they now stand: a bridge
    /// already running that section keeps its connection and gets the current devices; one on
    /// a changed section is stopped (`offline` for every device and for itself) and the one
    /// `mqtt` describes, if any, started in its place.
    ///
    /// Stopping the old bridge first clears devices the file no longer names, so their
    /// entities leave Home Assistant at once; `version` reports connecting until the next
    /// bridge starts.
    ///
    /// A reload that meets the daemon's stop (a hangup, or a `reload` request racing SIGTERM)
    /// starts nothing: [`Daemon::stop_bridge`] marks the stop under the same lock
    /// [`Daemon::start_bridge`] checks, so a handover the stop overtook ends with the old
    /// bridge stopped and no new one.
    pub async fn bridge_to(&self, mqtt: &MqttConfig, presets: &[Preset]) {
        let devices = self.devices();
        let replaced = {
            let mut slot = locked(&self.bridge);
            if let Some(running) = slot.running.as_ref()
                && running.config() == mqtt
            {
                running.presets(presets.to_vec());
                running.devices(devices);
                return;
            }
            slot.starting = Some(mqtt.clone());
            slot.running.take()
        };
        if let Some(old) = replaced {
            log::info("mqtt: the [mqtt] section changed; stopping the MQTT client it described");
            old.stop(&devices).await;
        }
        self.start_bridge(mqtt, devices, presets);
    }

    /// Start the bridge `mqtt` describes in the slot, unless the daemon's stop has begun. The
    /// check and the start are one step under the lock, so a stop marked a moment earlier is
    /// always seen.
    pub(super) fn start_bridge(
        &self,
        mqtt: &MqttConfig,
        devices: Vec<Arc<DeviceHandle>>,
        presets: &[Preset],
    ) {
        let mut slot = locked(&self.bridge);
        slot.starting = None;
        if slot.stopping {
            return;
        }
        let computer = crate::mqtt_bridge::ComputerLink {
            view: self.host.changes(),
            switch: self.host.eq_switch(),
            slow: Some(self.host.slow_holds()),
            scenes: self.scenes_link(),
        };
        slot.running = Bridge::start(
            mqtt,
            devices,
            presets.to_vec(),
            Some(computer),
            &self.socket,
            &crate::mqtt_bridge::read_hostname(std::path::Path::new(
                crate::mqtt_bridge::HOSTNAME_FILE,
            )),
        );
    }

    /// Stop the MQTT client, if one runs, with `offline` for every device and for itself.
    ///
    /// Marks the stop first, so a reload running at the same time starts no bridge after it.
    pub(super) async fn stop_bridge(&self) {
        let running = {
            let mut slot = locked(&self.bridge);
            slot.stopping = true;
            slot.starting = None;
            slot.running.take()
        };
        if let Some(bridge) = running {
            bridge.stop(&self.devices()).await;
        }
    }

    /// Bring both HTTP servers in line with their sections in one go: each slot releases what
    /// it no longer serves before either starts a server, so servers that swapped ports find
    /// them free rather than one failing until the next reload. The web UI's https comes last, once
    /// both serve ([`Daemon::https_again`]).
    pub(super) async fn servers_to(&self, mcp: &McpConfig, web: &WebConfig) {
        let start_mcp = self.mcp.release(mcp, mcp.enabled).await;
        let start_web = self.web.release(web, web.enabled).await;
        if start_mcp {
            self.start_mcp(mcp).await;
        }
        if start_web {
            self.start_web(web).await;
        }
        self.https_again().await;
    }

    /// Bring the MCP server in line with `mcp`: one already serving that section, whatever its
    /// auth, keeps its port, and one with a token re-reads it (a rotated one takes effect at
    /// once); a failed one is tried again; one on a changed section, or on a section that turns
    /// it off, is stopped — its port closed — and the one `mcp` describes, if any, started in its
    /// place.
    ///
    /// A server that cannot start is logged and reported by `version`, and never stops
    /// anything else. A reload that meets the daemon's stop starts nothing, the way
    /// [`Daemon::bridge_to`] does.
    pub async fn mcp_to(&self, mcp: &McpConfig) {
        if self.mcp.release(mcp, mcp.enabled).await {
            self.start_mcp(mcp).await;
        }
    }

    /// Start the MCP server `mcp` describes in its slot.
    async fn start_mcp(&self, mcp: &McpConfig) {
        self.mcp
            .start(|| async {
                let fleet = self.server_fleet(Origin::Mcp, Mode::Ordered, "mcp", "MCP")?;
                let floors = Arc::clone(&self.mcp_floors);
                Some(McpServer::start(mcp, fleet, floors, self.mcp.activity()).await)
            })
            .await;
    }

    /// Bring the web UI in line with `web`, as [`Daemon::mcp_to`] does the MCP server.
    pub async fn web_to(&self, web: &WebConfig) {
        if self.web.release(web, web.enabled).await {
            self.start_web(web).await;
        }
        self.https_again().await;
    }

    /// https beside the web UI that serves now, where the file asks for it.
    pub(super) fn https_now(&self) -> Option<Arc<Https>> {
        self.web.with(|server| server.and_then(WebServer::https))
    }

    /// Have the https of the web UI that serves now open, try again to, or look at its certificate.
    /// The web UI is in its slot by then, so a certificate or an address that takes its time holds up
    /// neither its status nor its codes.
    async fn https_again(&self) {
        if let Some(https) = self.https_now() {
            https.again().await;
        }
    }

    /// Start the web UI `web` describes in its slot, its https on and not open yet
    /// ([`Daemon::https_again`]).
    async fn start_web(&self, web: &WebConfig) {
        self.web
            .start(|| async {
                let fleet = self.server_fleet(Origin::Web, Mode::Latest, "web", "web UI")?;
                let codes = Arc::clone(&self.web_codes);
                let activity = self.web.activity();
                Some(WebServer::start(web, fleet, codes, activity, &self.state_dir).await)
            })
            .await;
    }

    /// The daemon as the fleet the server `name` reaches it through, or a log line that it serves
    /// no `what`.
    fn server_fleet(
        &self,
        origin: Origin,
        mode: Mode,
        name: &str,
        what: &str,
    ) -> Option<Arc<DaemonFleet>> {
        let Some(me) = self.me.get().cloned() else {
            log::error(&format!(
                "{name}: the daemon was not made shared, so it serves no {what}"
            ));
            return None;
        };
        Some(Arc::new(DaemonFleet::new(me, origin, mode)))
    }

    /// A code from the web UI the daemon runs, answered as `answer` builds it; the words of
    /// [`svolder_ipc::WEB_OFF`] while it runs none.
    pub(super) fn web_code(
        &self,
        make: impl Fn(&WebServer) -> Result<(String, u64), String>,
        answer: impl Fn(String, u64) -> Response,
    ) -> Response {
        match self.web.with(|server| server.map(make)) {
            Some(Ok((code, secs))) => answer(code, secs),
            Some(Err(message)) => Response::error(CODE_USAGE, message),
            None => Response::error(CODE_USAGE, svolder_ipc::WEB_OFF.to_string()),
        }
    }

    /// Where the MQTT client stands: off while no section turns it on, and connecting while a
    /// reload hands over from one section's bridge to the next one's.
    pub(super) fn mqtt_status(&self) -> MqttStatus {
        let slot = locked(&self.bridge);
        match (&slot.running, &slot.starting) {
            (Some(bridge), _) => bridge.status(),
            (None, Some(next)) if next.enabled => match &next.host {
                Some(host) => MqttStatus::Connecting {
                    host: host.clone(),
                    port: next.port,
                    retry_in_secs: None,
                },
                None => MqttStatus::Off,
            },
            (None, _) => MqttStatus::Off,
        }
    }
}
