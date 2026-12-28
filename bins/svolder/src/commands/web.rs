// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder web`: open the daemon's web UI in this machine's browser, signed in by
//! a one-use link code; `--qr` prints that link as a QR code for a phone; `web pair` prints a
//! six-digit pairing code.
//!
//! A link carries a code the daemon mints, never the token: `xdg-open`'s arguments are readable
//! by every local user while it runs, and a QR code can be photographed; a code is spent the
//! moment it is used and lasts five minutes.

use std::io::IsTerminal;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::Path;
use std::process::{ExitCode, Stdio};

use svolder_ipc::config::WebAuth;
use svolder_ipc::socket::daemon_version::{RESTART_COMMAND, VERSION_WAIT, version_within};
use svolder_ipc::token::Store;
use svolder_ipc::{
    Client, Config, HTTPS_OPENING, HttpsStatus, Request, Response, Server, WebStatus, lan,
    normal_origin, socket,
};

use crate::backend::{Failure, Globals};
use crate::cli::{GuestMode, WebCommand};
use crate::commands::{server_switch, token};
use crate::qr;

pub(crate) mod https;

/// Carry out `web` or one of its sub-commands.
pub(crate) async fn run(
    g: &Globals<'_>,
    qr: bool,
    plain: bool,
    command: Option<WebCommand>,
) -> Result<ExitCode, Failure> {
    match command {
        None => open(g, qr, plain).await,
        Some(WebCommand::On) => server_switch::run(g, Server::Web, true).await,
        Some(WebCommand::Off) => server_switch::run(g, Server::Web, false).await,
        Some(WebCommand::Guest { mode }) => {
            server_switch::run_guest(g, matches!(mode, GuestMode::On)).await
        }
        Some(WebCommand::Pair { http }) => pair(g, http).await,
        Some(WebCommand::Https { command }) => https::run(g, command).await,
        Some(WebCommand::Certificate { renew, save }) => {
            https::certificate(g, renew, save.as_deref()).await
        }
        Some(WebCommand::Token { rotate }) => token::token(g, Store::WEB, rotate).await,
    }
}

/// Open the web UI in this machine's browser, or with `qr` print the link for a phone: over
/// https once https reaches the network, unless `plain` asks for http.
async fn open(g: &Globals<'_>, qr_code: bool, plain: bool) -> Result<ExitCode, Failure> {
    let config = Config::load().map_err(|e| e.to_string())?;
    let socket = socket::path::resolve(g.socket, config.socket.as_deref());
    let url = config.web.url.as_deref();
    let (base, note) = open_base(&socket, url, lan_here(), qr_code, plain).await?;
    if let Some(note) = note {
        eprintln!("svolder: {note}");
    }
    let (code, secs) = code(&socket, true).await?;
    let link = login_link(&base, &code);
    if qr_code {
        for line in qr_lines(&link, std::io::stdout().is_terminal())? {
            println!("{line}");
        }
        println!("{link}");
        println!("Scan within {}; it signs in one browser.", minutes(secs));
        return Ok(ExitCode::SUCCESS);
    }
    eprintln!("svolder: opening the web UI in your browser: {base}");
    if let Err(why) = open_link(Path::new("xdg-open"), &link) {
        eprintln!(
            "svolder: {why}; open this link within {}, once:",
            minutes(secs)
        );
        println!("{link}");
    }
    Ok(ExitCode::SUCCESS)
}

/// `link` as the lines of a QR code, painted black on white only when `terminal` says the
/// output is one (a pipe or a file gets the plain glyphs).
fn qr_lines(link: &str, terminal: bool) -> Result<Vec<String>, String> {
    let lines = qr::half_blocks(link)?;
    Ok(match terminal {
        true => qr::painted(&lines),
        false => lines,
    })
}

/// Print a pairing code on stdout, and on stderr how long it lasts and where to type it
/// ([`pair_base`]).
async fn pair(g: &Globals<'_>, plain: bool) -> Result<ExitCode, Failure> {
    let config = Config::load().map_err(|e| e.to_string())?;
    let socket = socket::path::resolve(g.socket, config.socket.as_deref());
    let url = config.web.url.as_deref();
    let (base, note) = pair_base(&socket, url, lan_here(), plain).await?;
    let (code, secs) = code(&socket, false).await?;
    if let Some(note) = note {
        eprintln!("svolder: {note}");
    }
    println!("{code}");
    eprintln!("svolder: {}", pairing_note(&minutes(secs), &base));
    Ok(ExitCode::SUCCESS)
}

/// The address `web` opens in this computer's browser, or with `qr` the one its code carries for
/// a phone ([`link_base`]), from where the daemon on `socket` serves; with what to say of it.
pub(crate) async fn open_base(
    socket: &Path,
    url: Option<&str>,
    lan: Option<Ipv4Addr>,
    qr: bool,
    plain: bool,
) -> Result<(String, Option<String>), String> {
    let (listen, auth, https) = served_both(socket).await?;
    match qr {
        true => link_base(url, listen, auth, https.as_ref(), lan, plain),
        false => Ok((local_base(listen), None)),
    }
}

/// The address `web pair` says to type its code at: [`link_base`]'s, or this computer's own when
/// a phone reaches none; with what to say of it.
pub(crate) async fn pair_base(
    socket: &Path,
    url: Option<&str>,
    lan: Option<Ipv4Addr>,
    plain: bool,
) -> Result<(String, Option<String>), String> {
    let (listen, auth, https) = served_both(socket).await?;
    let unserved = match (url, plain) {
        (None, false) => https.as_ref().and_then(unserved),
        _ => None,
    };
    Ok(link_base(url, listen, auth, https.as_ref(), lan, plain)
        .unwrap_or_else(|_| (local_base(listen), unserved)))
}

/// Where a link's fragment names the code that signs a browser in.
pub(crate) const LOGIN_FRAGMENT: &str = "#login=";

/// The link that signs a browser in: `base` and the one-use `code` in the fragment, which a
/// browser never sends to a server and a proxy never logs.
pub(crate) fn login_link(base: &str, code: &str) -> String {
    format!("{base}{LOGIN_FRAGMENT}{code}")
}

/// What `web pair` says on stderr: where to type the code and how long it lasts. A pairing code
/// has five tries, and junk sent to the web UI's address can use them up, so the link and the QR
/// code are named as the way round.
fn pairing_note(lasts: &str, base: &str) -> String {
    format!(
        "type it within {lasts} on the web UI's sign-in page, under \"or pair this browser\": \
         {base}; if it stops working, `svolder web` opens a link and `svolder web --qr` shows one \
         for a phone, and neither can be used up by anyone else's tries"
    )
}

/// Where the web UI of the daemon on `socket` listens, or why there is nothing to reach.
pub(crate) async fn served(socket: &Path) -> Result<SocketAddr, String> {
    Ok(served_both(socket).await?.0)
}

/// [`served`], with how it signs in and where https stands beside it while https is on.
async fn served_both(socket: &Path) -> Result<(SocketAddr, WebAuth, Option<HttpsStatus>), String> {
    let Some(info) = version_within(socket, VERSION_WAIT).await else {
        return Err(format!(
            "no daemon answers on {}: the daemon serves the web UI; {RESTART_COMMAND} starts \
             one, and `svolder web on` turns the web UI on",
            socket.display()
        ));
    };
    let listen = listening_at(info.web.as_ref())?;
    let (auth, https) = match info.web {
        Some(WebStatus::Listening { auth, https, .. }) => (auth, https),
        _ => (WebAuth::Token, None),
    };
    Ok((listen, auth, https))
}

/// The address a web UI that `web` describes listens on, or why there is none, naming the fix.
fn listening_at(web: Option<&WebStatus>) -> Result<SocketAddr, String> {
    match web {
        Some(WebStatus::Listening { listen, .. }) => Ok(*listen),
        Some(WebStatus::Off) => Err(svolder_ipc::WEB_OFF.to_string()),
        Some(WebStatus::Failed { listen, error }) => Err(format!(
            "the web UI could not start on {listen}: {error}; see `svolder doctor`"
        )),
        Some(WebStatus::Unknown) | None => Err(format!(
            "{}; run {RESTART_COMMAND}",
            crate::reach::too_old_words(None, "serve a web UI")
        )),
    }
}

/// A link code (`link`) or a pairing code from the daemon on `socket`, and its seconds.
pub(crate) async fn code(socket: &Path, link: bool) -> Result<(String, u64), String> {
    let mut client = Client::connect(socket).await.map_err(|e| e.to_string())?;
    let ask = match link {
        true => Request::WebLink,
        false => Request::WebPair,
    };
    match client.request(ask).await.map_err(|e| e.to_string())? {
        Response::WebLink {
            code,
            expires_in_secs,
        }
        | Response::WebPair {
            code,
            expires_in_secs,
        } => Ok((code, expires_in_secs)),
        Response::Error { message, .. } => Err(message),
        other => Err(format!("the daemon answered {other:?}")),
    }
}

/// The address this machine's browser opens: the loopback address on a loopback or wildcard
/// listen, the port kept, and the listen address otherwise.
pub(crate) fn local_base(listen: SocketAddr) -> String {
    let ip = match listen.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    format!("http://{}/", SocketAddr::new(ip, listen.port()))
}

/// The address a phone opens the plain page at: `[web] url`, else the listen address, else on a
/// wildcard listen `lan`. A loopback listen with no url is refused: a phone cannot reach it.
pub(crate) fn phone_base(
    url: Option<&str>,
    listen: SocketAddr,
    lan: Option<Ipv4Addr>,
) -> Result<String, String> {
    match url {
        Some(url) => url_base(url),
        None => address_base("http", listen, lan),
    }
}

/// The address a link for a phone carries, and what to say about it: `[web] url` when set, else
/// https's once https is served on an address off loopback, else http's ([`phone_base`]).
/// `plain` asks for http's. An https that is on and not served is said beside the plain address,
/// and so is a plain url that wins over an https the network reaches. Where a phone reaches
/// neither, the refusal starts with what https is short of, since that is what the person turned
/// on for a phone, and never sends them to put the plain page on the network.
pub(crate) fn link_base(
    url: Option<&str>,
    listen: SocketAddr,
    auth: WebAuth,
    https: Option<&HttpsStatus>,
    lan: Option<Ipv4Addr>,
    plain: bool,
) -> Result<(String, Option<String>), String> {
    let base = phone_base(url, listen, lan);
    let here = listen.ip().is_loopback();
    let reaches = |secure: &SocketAddr| !secure.ip().is_loopback();
    match (url, https) {
        _ if plain => Ok((base?, None)),
        (Some(_), Some(HttpsStatus::Listening { listen: secure, .. })) if reaches(secure) => {
            let base = base?;
            let note = base.starts_with("http://").then(|| {
                format!("this is the plain page, as [web] url says, though https is on {secure}")
            });
            Ok((base, note))
        }
        (None, Some(HttpsStatus::Listening { listen: secure, .. })) if reaches(secure) => {
            Ok((address_base("https", *secure, lan)?, None))
        }
        (None, Some(HttpsStatus::Listening { listen: secure, .. })) if here => Err(format!(
            "a phone cannot reach {}, and {}",
            listen.ip(),
            https::stays_here(auth, *secure)
        )),
        (None, Some(failed @ HttpsStatus::Failed { error, .. })) => match base {
            Ok(base) => Ok((base, unserved(failed))),
            Err(_) if here => Err(format!(
                "{}; the plain page is on this computer only, so a phone reaches neither: {}",
                failed.line(),
                match error == HTTPS_OPENING {
                    true => "try again in a moment",
                    false => "see `svolder doctor`",
                }
            )),
            Err(why) => Err(format!("{}; {why}", failed.line())),
        },
        _ => Ok((base?, None)),
    }
}

/// What is said beside the plain page's address while `https` is on and does not serve.
fn unserved(https: &HttpsStatus) -> Option<String> {
    matches!(https, HttpsStatus::Failed { .. })
        .then(|| format!("{}; this is the plain address", https.line()))
}

/// `listen` as a phone opens it under `scheme`.
fn address_base(scheme: &str, listen: SocketAddr, lan: Option<Ipv4Addr>) -> Result<String, String> {
    let ip = listen.ip();
    if ip.is_loopback() {
        return Err(format!(
            "a phone cannot reach {ip}; choose your network in the TUI's Web box, or set [web] \
             listen"
        ));
    }
    if !ip.is_unspecified() {
        return Ok(format!("{scheme}://{listen}/"));
    }
    lan.map(|lan| {
        format!(
            "{scheme}://{}/",
            SocketAddr::new(IpAddr::V4(lan), listen.port())
        )
    })
    .ok_or_else(|| {
        format!(
            "no address a phone could reach was found (a container on a bridge network has only \
             its own): set [web] url, or SVOLDER_WEB_URL in the container's environment, to the \
             address your phone reaches (e.g. {scheme}://<host-ip>:{})",
            listen.port()
        )
    })
}

/// `[web] url` as the base of a link: its scheme, host, port and path put together again, the
/// path ending in `/`. An address with user info, a port that is not a number or a scheme other
/// than http and https is refused, without echoing it.
fn url_base(url: &str) -> Result<String, String> {
    let refused = || {
        "[web] url must be an http:// or https:// address with a host and an optional numeric \
         port, no user info, query or fragment, such as \"https://svolder.home.lan/\""
            .to_string()
    };
    let (scheme, rest) = url.trim().split_once("://").ok_or_else(refused)?;
    let (authority, path) = match rest.find('/') {
        Some(at) => rest.split_at(at),
        None => (rest, "/"),
    };
    if path.contains(['?', '#']) {
        return Err(refused());
    }
    let origin = normal_origin(&format!("{scheme}://{authority}")).ok_or_else(refused)?;
    Ok(match path.ends_with('/') {
        true => format!("{origin}{path}"),
        false => format!("{origin}{path}/"),
    })
}

/// The address a phone could open on this computer: the first of its network addresses, unless this
/// is a container on a bridge network, whose own address no phone reaches (see [`lan_in`]).
pub(crate) fn lan_here() -> Option<Ipv4Addr> {
    lan_in(
        svolder_ipc::checks::live::in_container(),
        &lan::interfaces(),
        std::fs::read_to_string("/proc/net/route")
            .ok()
            .and_then(|table| default_gateway(&table)),
    )
}

/// [`lan_here`] with whether this is a container, the interfaces and the default gateway given.
///
/// A container with host networking sees the host's interfaces, so its LAN address is right,
/// though `/.dockerenv` exists. One on a bridge network has an address of Docker's or Podman's
/// default range next to its gateway, or slirp4netns's and pasta's (which rootless Docker's host
/// networking has too): no use to a phone, so none is offered and the caller says to set `[web]
/// url`. A host whose own LAN is 172.16.0.0/12 is told the same from a host-networked container,
/// wrongly, and `[web] url` then fixes it. Bridges in other ranges cannot be told from a real LAN,
/// so they are offered, and the documentation says to set `url`.
pub(crate) fn lan_in(
    container: bool,
    interfaces: &[(String, Ipv4Addr, bool, bool)],
    gateway: Option<Ipv4Addr>,
) -> Option<Ipv4Addr> {
    let lan = lan::addresses(interfaces).next()?;
    let private_bridge = |ip: Ipv4Addr| {
        let [a, b, ..] = ip.octets();
        (a == 172 && (16..32).contains(&b)) || (a == 10 && b == 88)
    };
    let same_16 = |gw: Ipv4Addr| gw.octets()[..2] == lan.octets()[..2];
    let slirp = lan.octets()[..3] == [10, 0, 2] && gateway == Some(Ipv4Addr::new(10, 0, 2, 2));
    if container && ((private_bridge(lan) && gateway.is_some_and(same_16)) || slirp) {
        return None;
    }
    Some(lan)
}

/// The default route's gateway in the text of `/proc/net/route`, whose addresses are
/// little-endian hexadecimal.
pub(crate) fn default_gateway(table: &str) -> Option<Ipv4Addr> {
    table.lines().skip(1).find_map(|line| {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let (destination, gateway) = (fields.get(1)?, fields.get(2)?);
        if *destination != "00000000" {
            return None;
        }
        let raw = u32::from_str_radix(gateway, 16).ok()?;
        Some(Ipv4Addr::from(raw.swap_bytes()))
    })
}

/// How long an opener has to fail before it is taken to have opened the browser.
const OPENER_MOMENT: std::time::Duration = std::time::Duration::from_secs(2);

/// Hand `link` to `opener`, quietly: an opener that is missing or fails says why.
pub(crate) fn open_link(opener: &Path, link: &str) -> Result<(), String> {
    open_link_within(opener, link, OPENER_MOMENT)
}

/// Hand `link` to `opener` in a process group of its own (so a Ctrl-C here does not close the
/// browser) and wait up to `moment` for it: one that has failed by then is reported, one still
/// running is the browser held in the foreground (xdg-open without a desktop) and is left, a
/// thread waiting for it so that it does not stay a defunct process once it ends.
fn open_link_within(opener: &Path, link: &str, moment: std::time::Duration) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    let mut child = std::process::Command::new(opener)
        .arg(link)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|e| format!("{} could not be run: {e}", opener.display()))?;
    let until = std::time::Instant::now() + moment;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => {
                return Err(format!(
                    "{} could not open the browser ({status})",
                    opener.display()
                ));
            }
            Ok(None) if std::time::Instant::now() < until => {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Ok(None) => {
                let _ = std::thread::Builder::new()
                    .name("svolder-reap".to_string())
                    .spawn(move || {
                        let _ = child.wait();
                    });
                return Ok(());
            }
            Err(e) => return Err(format!("{} could not be waited for: {e}", opener.display())),
        }
    }
}

/// `secs` in words: `5 minutes`, `1 minute`, `90 seconds`.
pub(crate) fn minutes(secs: u64) -> String {
    match (secs % 60, secs / 60) {
        (0, 1) => "1 minute".to_string(),
        (0, m) => format!("{m} minutes"),
        _ => format!("{secs} seconds"),
    }
}

#[cfg(test)]
mod tests;
