// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What svolder's download clients (the one here and the virtual speakers' sets) ask with: the
//! agent, its TLS and its limits, and the address that turns a client off.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use ureq::Agent;
use ureq::tls::{Certificate, RootCerts, TlsConfig, TlsProvider};

/// The operating system's trusted root certificates as one client read them. Each client keeps
/// its own, read at its own first HTTPS request.
pub type Roots = OnceLock<Arc<Vec<Certificate<'static>>>>;

/// An agent for a client whose addresses start with `base`: a connection may take `connect` to
/// open and a request `total` in all. It follows no redirect (its caller does, and says where one
/// may go), asks an HTTPS base for nothing but HTTPS, and asks this machine without a proxy.
/// `roots` is the client's own.
pub fn agent(base: &str, connect: Duration, total: Duration, roots: &Roots) -> Agent {
    let https = base.starts_with("https://");
    // Only an HTTPS base needs the system's roots read.
    let roots = match https {
        true => system_roots(roots),
        false => Arc::new(Vec::new()),
    };
    let tls = TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .root_certs(RootCerts::Specific(roots))
        .unversioned_rustls_crypto_provider(Arc::new(tls_provider()))
        .build();
    let mut config = Agent::config_builder()
        .tls_config(tls)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .user_agent(concat!("svolder/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(connect))
        .timeout_global(Some(total));
    if https {
        // A redirect from an HTTPS base to plain HTTP is refused.
        config = config.https_only(true);
    }
    if is_loopback(base) {
        config = config.proxy(None);
    }
    config.build().new_agent()
}

/// Whether `base` is this machine's discard port, where nothing listens: a client given it is off.
pub fn is_off(base: &str) -> bool {
    let rest = base.split_once("://").map_or(base, |(_, rest)| rest);
    let host = rest.split('/').next().unwrap_or_default();
    matches!(host, "127.0.0.1:9" | "localhost:9" | "[::1]:9")
}

/// The certificates in `roots`, read from the system the first time. A store that cannot be read
/// leaves the list empty, and every HTTPS request then fails verification.
fn system_roots(roots: &Roots) -> Arc<Vec<Certificate<'static>>> {
    roots
        .get_or_init(|| {
            let loaded = rustls_native_certs::load_native_certs();
            let certs = loaded
                .certs
                .iter()
                .map(|der| Certificate::from_der(der.as_ref()).to_owned())
                .collect();
            Arc::new(certs)
        })
        .clone()
}

/// Whether `url` names this machine, which a proxy is never asked to reach.
pub(crate) fn is_loopback(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let host = rest.split(['/', ':']).next().unwrap_or_default();
    host == "localhost" || host.starts_with("127.") || rest.starts_with("[::1]")
}

/// The TLS crypto provider of a download: aws-lc-rs, which prefers the hybrid post-quantum
/// key exchange (X25519MLKEM768).
pub fn tls_provider() -> rustls::crypto::CryptoProvider {
    rustls::crypto::aws_lc_rs::default_provider()
}
