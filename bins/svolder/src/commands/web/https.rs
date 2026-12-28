// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder web https on|off` and `svolder web certificate`: the web UI's https, from the
//! terminal.
//!
//! A daemon that answers does the work (`Request::Https`): it writes the keys, makes and keeps the
//! certificates and says where https stands. With no daemon, `on` and `off` write the keys in this
//! side's own file, as `web on|off` do, and everything that needs a certificate says to start one.
//! Lines go to stdout and notes to stderr. A verb succeeds only when https stands as asked.

use std::io::{IsTerminal, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use svolder_ipc::config::WebAuth;
use svolder_ipc::socket::daemon_version::{RESTART_COMMAND, version_on};
use svolder_ipc::{
    CertificateInfo, CertificateSource, Config, FEATURE_HTTPS, HttpsOp, HttpsStatus, Request,
    Response, WebStatus,
};

use crate::backend::{Failure, Globals};
use crate::cli::HttpsCommand;
use crate::commands::server_switch::{self, Failed, ask_daemon};
use crate::reach::{daemon_with, too_old_words};

/// What one of these verbs came to.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Said {
    /// for stdout, in order
    pub(crate) lines: Vec<String>,
    /// for stderr, in order
    pub(crate) notes: Vec<String>,
}

/// What a daemon too old for `https` cannot do.
const WHAT: &str = "serve the page over https";

/// The line said while http is on the network beside https.
pub(crate) const PLAIN_BESIDE: &str =
    "the plain page is on your network too; Reach keeps it on this computer";

/// Carry out `web https on|off`.
pub(super) async fn run(g: &Globals<'_>, command: HttpsCommand) -> Result<ExitCode, Failure> {
    let (socket, own) = server_switch::places(g)?;
    let said = match command {
        HttpsCommand::On => on(&socket, &own).await,
        HttpsCommand::Off { forget } => off(&socket, &own, forget).await,
    };
    print(said)
}

/// Carry out `web certificate`.
pub(super) async fn certificate(
    g: &Globals<'_>,
    renew: bool,
    save: Option<&Path>,
) -> Result<ExitCode, Failure> {
    let (socket, _) = server_switch::places(g)?;
    let terminal = std::io::stdin().is_terminal() && std::io::stderr().is_terminal();
    let ask: &dyn Fn(&Path) -> bool = &asked_at_the_terminal;
    print(certificate_on(&socket, renew, save, terminal.then_some(ask)).await)
}

/// Print what a verb came to.
fn print(said: Result<Said, Failed>) -> Result<ExitCode, Failure> {
    let said = said?;
    for line in said.lines {
        println!("{line}");
    }
    for note in said.notes {
        eprintln!("svolder: {note}");
    }
    Ok(ExitCode::SUCCESS)
}

/// That https listens on this computer alone, on `secure`, and what puts it on the network.
fn here_only(secure: SocketAddr) -> String {
    format!(
        "https is on this computer only; [web] https_listen = \"0.0.0.0:{}\" reaches your phone",
        secure.port()
    )
}

/// That https stays on this computer, on `secure`, signed in as `auth` says: with what puts it on
/// the network, or, with no sign-in, why nothing does.
pub(super) fn stays_here(auth: WebAuth, secure: SocketAddr) -> String {
    match auth {
        WebAuth::None => "web.auth = \"none\": https stays on this computer".to_string(),
        WebAuth::Token => here_only(secure),
    }
}

/// What is said of the addresses once https is on at `secure`, http at `plain`, signed in as
/// `auth` says.
fn address_notes(auth: WebAuth, plain: SocketAddr, secure: SocketAddr) -> Vec<String> {
    let mut notes = Vec::new();
    if secure.ip().is_loopback() {
        notes.push(stays_here(auth, secure));
    }
    if !plain.ip().is_loopback() {
        notes.push(PLAIN_BESIDE.to_string());
    }
    notes
}

/// `web https on` over the daemon on `socket`, or written to `own` when none answers. Either
/// asks for the network's address where nothing names one; the daemon judges that by its own
/// file and environment.
pub(crate) async fn on(socket: &Path, own: &Path) -> Result<Said, Failed> {
    let request = Request::Https {
        op: HttpsOp::On {
            listen: None,
            network: true,
        },
    };
    let Some(answer) = ask_daemon(socket, FEATURE_HTTPS, WHAT, request).await? else {
        return on_alone(socket, own).await;
    };
    let status = web_of(answer)?;
    let written = "[web] https = true is written";
    let (plain, auth, https) = match status {
        WebStatus::Listening {
            listen,
            auth,
            https,
            ..
        } => (listen, auth, https),
        WebStatus::Off => {
            return Ok(Said {
                lines: vec![status.line()],
                notes: vec![format!("{written}; https opens with `svolder web on`")],
            });
        }
        _ => return Err(format!("{} ({written})", status.line()).into()),
    };
    match https {
        Some(
            ref https @ HttpsStatus::Listening {
                listen,
                ref certificate,
            },
        ) => {
            let mut lines = vec![https.line()];
            lines.extend(certificate_lines(certificate));
            let mut notes = certificate.notes.clone();
            if certificate.source == CertificateSource::Svolder {
                let which = match certificate.fingerprints.quantum_proof {
                    Some(_) => "one of the two must match",
                    None => "it must match",
                };
                notes.push(format!(
                    "each browser warns at the first visit: compare the whole fingerprint it \
                     shows, {which}"
                ));
            }
            notes.extend(address_notes(auth, plain, listen));
            Ok(Said { lines, notes })
        }
        Some(ref failed @ HttpsStatus::Failed { .. }) => Err(format!(
            "{} ({written}; `svolder web https off` takes it back)",
            failed.line()
        )
        .into()),
        _ => Err(
            format!("{written} and the daemon has not acted on it: svolder daemon status").into(),
        ),
    }
}

/// [`on`] with no daemon: the keys are written here, and a daemon that has started since and
/// reads the file is told. No status shows where https listens, so the address is said.
async fn on_alone(socket: &Path, own: &Path) -> Result<Said, Failed> {
    Config::https_on(own, None, true).map_err(|e| e.to_string())?;
    crate::backend::reload_if_reads(socket.to_path_buf(), own).await;
    let web = Config::load_from(own).map_err(|e| e.to_string())?.web;
    let mut notes = vec![format!(
        "nothing answers on {}: https opens on {} with the next daemon, and `svolder web \
         certificate` shows its certificate then",
        socket.display(),
        web.https_listen
    )];
    if !web.enabled {
        notes.push("https opens with `svolder web on`".to_string());
    }
    notes.extend(address_notes(web.auth, web.listen, web.https_listen));
    Ok(Said {
        lines: vec![format!("https: on in {}", own.display())],
        notes,
    })
}

/// `web https off` over the daemon on `socket`, or written to `own` when none answers.
pub(crate) async fn off(socket: &Path, own: &Path, forget: bool) -> Result<Said, Failed> {
    let request = Request::Https {
        op: HttpsOp::Off { forget },
    };
    let Some(answer) = ask_daemon(socket, FEATURE_HTTPS, WHAT, request).await? else {
        return off_alone(socket, own, forget).await;
    };
    if let WebStatus::Listening { https: Some(_), .. } = web_of(answer)? {
        return Err(
            "[web] https = false is written and the daemon has not acted on it: \
                    svolder daemon status"
                .to_string()
                .into(),
        );
    }
    let note = match forget {
        // Said as what holds now: the answer does not say whether there was a set to delete.
        true => {
            "svolder keeps no certificate or key of its own now; files of your own are left alone"
        }
        false => {
            "a certificate svolder made stays for next time; `svolder web https off --forget` \
             deletes it"
        }
    };
    Ok(Said {
        lines: vec!["https: off".to_string()],
        notes: vec![note.to_string()],
    })
}

/// [`off`] with no daemon: the key is written here. Nothing is deleted, so `forget` fails.
async fn off_alone(socket: &Path, own: &Path, forget: bool) -> Result<Said, Failed> {
    Config::update_web(own, |web| web.https = false).map_err(|e| e.to_string())?;
    crate::backend::reload_if_reads(socket.to_path_buf(), own).await;
    let nothing = format!("nothing answers on {}", socket.display());
    if forget {
        return Err(format!(
            "[web] https = false is written; {nothing}, so svolder's certificate and key are \
             kept: once a daemon runs ({RESTART_COMMAND}), `svolder web https off --forget` \
             deletes them"
        )
        .into());
    }
    Ok(Said {
        lines: vec![format!("https: off in {}", own.display())],
        notes: vec![nothing],
    })
}

/// The web UI's status in the answer to a request that switches or renews.
fn web_of(answer: Response) -> Result<WebStatus, Failed> {
    match answer {
        Response::ServerSwitch { web, .. } => Ok(web),
        other => Err(format!("the daemon answered {other:?}").into()),
    }
}

/// `web certificate` over the daemon on `socket`: `renew` first, then `save`, then the
/// certificate's lines unless only saving was asked. `ask` answers whether a file that exists may
/// be written over; `None` when nobody can be asked. The file to save is settled before anything
/// is renewed, so a refused one leaves the certificate as it was.
pub(crate) async fn certificate_on(
    socket: &Path,
    renew: bool,
    save: Option<&Path>,
    ask: Option<&dyn Fn(&Path) -> bool>,
) -> Result<Said, Failed> {
    let nobody = || {
        Failed::from(format!(
            "no daemon answers on {}: svolderd keeps the certificate; {RESTART_COMMAND} starts one",
            socket.display()
        ))
    };
    let over = match save {
        Some(file) => settle_file(file, ask)?,
        None => false,
    };
    let mut renewed = None;
    if renew {
        let request = Request::Https { op: HttpsOp::Renew };
        let answer = ask_daemon(socket, FEATURE_HTTPS, WHAT, request)
            .await?
            .ok_or_else(nobody)?;
        renewed = Some(web_of(answer)?);
    }
    let mut notes = Vec::new();
    if let Some(file) = save {
        let saved = match authority(socket, nobody).await {
            Ok(pem) => save_certificate(file, &pem, over).map_err(Failed::from),
            Err(why) => Err(why),
        };
        saved.map_err(|why| match renew {
            true => Failed::from(format!(
                "{why}; the new certificate is in use already, so each browser asks once more: \
                 `svolder web certificate --save FILE` saves its file without making another"
            )),
            false => why,
        })?;
        notes.push(format!(
            "{} is written: it holds no key; install it on the phone as a CA certificate",
            file.display()
        ));
        if !renew {
            return Ok(Said {
                lines: Vec::new(),
                notes,
            });
        }
    }
    if renew {
        notes.push(
            "a phone told to trust svolder needs the new file: \
             `svolder web certificate --save FILE`"
                .to_string(),
        );
    }
    let web = match renewed {
        Some(web) => Some(web),
        None => {
            let too_old = |version: &str| too_old_words(Some(version), WHAT);
            let mut client = daemon_with(socket, FEATURE_HTTPS, too_old)
                .await
                .map_err(|failure| match crate::reach::is_too_old(&failure) {
                    true => Failed::TooOld(failure),
                    false => Failed::from(failure.what),
                })?
                .ok_or_else(nobody)?;
            version_on(&mut client)
                .await
                .map_err(|why| why.to_string())?
                .info
                .web
        }
    };
    let certificate = certificate_of(web.as_ref())?;
    notes.extend(certificate.notes.clone());
    Ok(Said {
        lines: certificate_lines(certificate),
        notes,
    })
}

/// The authority's certificate from the daemon on `socket`; `nobody` says that none answers.
async fn authority(socket: &Path, nobody: impl Fn() -> Failed) -> Result<String, Failed> {
    let request = Request::Https {
        op: HttpsOp::Authority,
    };
    match ask_daemon(socket, FEATURE_HTTPS, WHAT, request)
        .await?
        .ok_or_else(nobody)?
    {
        Response::HttpsAuthority { certificate } => Ok(certificate),
        other => Err(format!("the daemon answered {other:?}").into()),
    }
}

/// The certificate https shows, or why there is none to show.
fn certificate_of(web: Option<&WebStatus>) -> Result<&CertificateInfo, String> {
    match web {
        Some(WebStatus::Listening { https, .. }) => match https {
            Some(HttpsStatus::Listening { certificate, .. }) => Ok(certificate),
            Some(failed @ HttpsStatus::Failed { .. }) => Err(failed.line()),
            Some(HttpsStatus::Unknown) => Err("https: unknown; svolder daemon status".to_string()),
            None => Err("https is off: `svolder web https on` turns it on".to_string()),
        },
        other => Err(super::listening_at(other)
            .err()
            .unwrap_or_else(|| "svolder daemon status".to_string())),
    }
}

/// The address a browser reaches https at, listening on `listen`, when svolder's certificate does
/// not name it: the listen address, or `lan` on a wildcard listen. None for this computer's own,
/// and none with the person's own certificate, whose names are theirs to choose.
pub(crate) fn address_not_named(
    listen: SocketAddr,
    certificate: &CertificateInfo,
    lan: Option<Ipv4Addr>,
) -> Option<IpAddr> {
    let ip = match listen.ip() {
        ip if ip.is_unspecified() => IpAddr::V4(lan?),
        ip => ip,
    };
    let named = certificate
        .names
        .iter()
        .any(|name| name.parse::<IpAddr>() == Ok(ip));
    let own = certificate.source == CertificateSource::Svolder;
    (own && !ip.is_loopback() && !named).then_some(ip)
}

/// A certificate as the terminal shows it.
fn certificate_lines(certificate: &CertificateInfo) -> Vec<String> {
    let source = match certificate.source {
        CertificateSource::Svolder => "svolder's own",
        CertificateSource::Files => "your own files",
        CertificateSource::Unknown => "unknown",
    };
    let mut lines = vec![
        format!("certificate: {source}"),
        format!("last day: {}", certificate.last_day),
        format!("names: {}", certificate.names.join(", ")),
        format!("SHA-256 normal: {}", certificate.fingerprints.normal),
    ];
    if let Some(print) = &certificate.fingerprints.quantum_proof {
        lines.push(format!("SHA-256 quantum-proof: {print}"));
    }
    lines
}

/// Ask on the terminal whether `file` may be written over: yes only for `y` or `yes`.
fn asked_at_the_terminal(file: &Path) -> bool {
    eprint!("svolder: {} exists. Write over it? [y/N] ", file.display());
    let mut answer = String::new();
    std::io::stdin().read_line(&mut answer).is_ok()
        && matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes")
}

/// That `file` cannot be written, and why.
fn not_written(file: &Path, why: std::io::Error) -> String {
    format!("{} could not be written: {why}", file.display())
}

/// `path` as a new file, never one that is there.
fn create(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}

/// The temporary file beside `file`.
fn temporary_beside(file: &Path) -> PathBuf {
    let mut name = std::ffi::OsString::from(".");
    name.push(file.file_name().unwrap_or_default());
    name.push(format!(".{}.tmp", std::process::id()));
    file.with_file_name(name)
}

/// Whether `file` can be saved to, before anything is asked of the daemon: a file that is there
/// is written over only when `ask` says so, and its folder has to take a new file. True when the
/// file is there and may be written over.
fn settle_file(file: &Path, ask: Option<&dyn Fn(&Path) -> bool>) -> Result<bool, String> {
    let there = match file.symlink_metadata() {
        Ok(found) if found.is_dir() => {
            return Err(format!("{} is a folder: name a file", file.display()));
        }
        Ok(_) => true,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(e) => return Err(not_written(file, e)),
    };
    if there {
        let Some(ask) = ask else {
            return Err(exists(file));
        };
        if !ask(file) {
            return Err(format!("{} is left as it was", file.display()));
        }
    }
    let temporary = temporary_beside(file);
    create(&temporary)
        .and_then(|_| std::fs::remove_file(&temporary))
        .map_err(|e| not_written(file, e))?;
    Ok(there)
}

/// That `file` is there and nobody agreed to write over it.
fn exists(file: &Path) -> String {
    format!(
        "{} exists and is left as it was: name another file, or remove it first",
        file.display()
    )
}

/// Write `pem` to `file`, over the one there only with `over`, then through a temporary file
/// beside it, so it is never left half written.
fn save_certificate(file: &Path, pem: &str, over: bool) -> Result<(), String> {
    if !over {
        return match create(file) {
            Ok(mut new) => new
                .write_all(pem.as_bytes())
                .map_err(|e| not_written(file, e)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(exists(file)),
            Err(e) => Err(not_written(file, e)),
        };
    }
    let temporary = temporary_beside(file);
    let written = create(&temporary)
        .and_then(|mut new| new.write_all(pem.as_bytes()))
        .and_then(|()| std::fs::rename(&temporary, file));
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written.map_err(|e| not_written(file, e))
}

#[cfg(test)]
mod tests;
