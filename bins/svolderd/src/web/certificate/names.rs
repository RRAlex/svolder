// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a certificate of svolder's own is for: every name and address a browser may open this
//! computer's page by.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use rustls::pki_types::DnsName;
use svolder_ipc::config::WebConfig;
use svolder_ipc::lan;

/// The names and addresses for a page `web` describes on this computer, as a certificate lists
/// them.
pub(super) fn here(web: &WebConfig) -> Vec<String> {
    names(&computer(), &lan::interfaces(), web)
}

/// This computer's name as the kernel has it, or nothing when it cannot be had.
pub(super) fn computer() -> String {
    let mut buffer = [0u8; 256];
    // SAFETY: `gethostname` writes at most the length it is given into the buffer we own; the last
    // byte is kept out of its reach, so the name ends in a NUL whatever it does.
    let failed = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len() - 1) } != 0;
    let end = buffer.iter().position(|byte| *byte == 0).unwrap_or(0);
    match failed {
        true => String::new(),
        false => String::from_utf8_lossy(&buffer[..end]).into_owned(),
    }
}

/// [`here`] with this computer's name and interfaces given: the name, its first part with `.local`
/// after it, `localhost`, both loopback addresses, each IPv4 address on a network, the address
/// https is told to listen on, the host of `[web] url` and the ones of `hosts`. Each stands once; a
/// name that no certificate can carry is left out, and so is a `url` or an entry with an `@`: what
/// stands before it may be a password, and everybody on the network can read a certificate.
pub(super) fn names(
    computer: &str,
    interfaces: &[(String, Ipv4Addr, bool, bool)],
    web: &WebConfig,
) -> Vec<String> {
    let mut names = Vec::new();
    let mut add = |name: Option<String>| {
        if let Some(name) = name
            && !names.contains(&name)
        {
            names.push(name);
        }
    };
    add(host(computer));
    let first = computer.split('.').next().unwrap_or_default();
    if !first.is_empty() {
        add(host(&format!("{first}.local")));
    }
    add(host("localhost"));
    add(address(Ipv4Addr::LOCALHOST.into()));
    add(address(Ipv6Addr::LOCALHOST.into()));
    for ip in lan::addresses(interfaces) {
        add(address(ip.into()));
    }
    add(address(web.https_listen.ip()));
    let of_url = web
        .url
        .as_deref()
        .filter(|url| !url.contains('@'))
        .and_then(|url| url.split_once("://"))
        .and_then(|(_, rest)| rest.split('/').next());
    for entry in of_url
        .into_iter()
        .chain(web.hosts.iter().map(String::as_str))
        .filter(|entry| !entry.contains('@'))
    {
        add(host(without_port(entry)));
    }
    names
}

/// `names`, then each address among `before`, the names of the certificate that is replaced, which
/// they lack: at the daemon's start the network may not be up yet, and the address it will have
/// again would be missing for as long as the new certificate lives. A host name is not kept: the
/// computer and the configuration give those at any time.
pub(super) fn keeping(mut names: Vec<String>, before: &[String]) -> Vec<String> {
    for name in before {
        let kept = name.parse().ok().and_then(address);
        names.extend(kept.filter(|kept| !names.contains(kept)));
    }
    names
}

/// `text` as a certificate carries it, in lower case and without a dot at its end; `None` for what
/// is neither a host name nor an address that names one computer.
fn host(text: &str) -> Option<String> {
    let text = text.trim().trim_end_matches('.').to_ascii_lowercase();
    match text.parse::<IpAddr>() {
        Ok(ip) => address(ip),
        Err(_) => DnsName::try_from(text.as_str()).is_ok().then_some(text),
    }
}

/// `ip` as text, unless it stands for every address.
fn address(ip: IpAddr) -> Option<String> {
    (!ip.is_unspecified()).then(|| ip.to_string())
}

/// The host of `host`, `host:port`, `[v6]` or `[v6]:port`; an IPv6 address with no brackets has no
/// port.
fn without_port(entry: &str) -> &str {
    if let Some(rest) = entry.strip_prefix('[') {
        return rest.split(']').next().unwrap_or_default();
    }
    match entry.split_once(':') {
        Some((host, port)) if !port.contains(':') => host,
        _ => entry,
    }
}
