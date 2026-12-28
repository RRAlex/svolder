// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's https as a request: `Request::Https`.
//!
//! **Who may send it:** a client of the socket, which is the person who runs the daemon. The web
//! UI (a guest and a signed-in browser alike), the MCP server and the MQTT client may not: the
//! daemon refuses each op that comes from them before it reads or writes anything.
//!
//! [`HttpsOp::On`] and [`HttpsOp::Off`] write `[web] https` (and `https_listen`) in the file the
//! daemon reads and reload it, as `server_switch` does for `enabled`. These two and
//! [`HttpsOp::Renew`] are answered with [`Response::ServerSwitch`](super::Response::ServerSwitch),
//! whose web state carries where https then stands, or with an error whose
//! [`Reason`](super::Reason) is one of the server switch's. An address that cannot be bound, or a
//! certificate that cannot be had, is no refusal: the key is written and the state says `failed`.
//! [`HttpsOp::Authority`] is answered with
//! [`Response::HttpsAuthority`](super::Response::HttpsAuthority).
//!
//! https never serves without http, so a web state of `off` or `failed` has no place for it. An
//! [`HttpsOp::On`] answered with one of these has written its key all the same, as `guest_switch`
//! has: a front end says that https is written and opens with the web UI, after `svolder web on`
//! while that is off. No certificate is made before then.
//!
//! No op carries a key, and no answer does. A daemon that has the request lists the feature
//! [`FEATURE_HTTPS`](super::FEATURE_HTTPS).

use serde::{Deserialize, Serialize};

/// What an `https` request asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum HttpsOp {
    /// Serve the page over https too. It is what makes a certificate, where the configuration
    /// names none and none is kept from before.
    On {
        /// the address to listen on from now on; absent leaves the one the file has
        #[serde(default, skip_serializing_if = "Option::is_none")]
        listen: Option<std::net::SocketAddr>,
        /// with no `listen`: the network's address, on the same port, where nothing names one.
        /// The daemon judges that, by the file it reads and its own environment: an
        /// `https_listen` either of them gives is left, and so is this computer's own with
        /// `auth = "none"`
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        network: bool,
    },
    /// Close https at once; http goes on.
    Off {
        /// whether svolder's own certificate and key are deleted too, so turning https on again
        /// makes every browser ask anew; without it they stay for the next time. They are deleted
        /// once https is closed: where the reload that closes it failed or is not done yet, the
        /// answer is an error that says they were kept, though `https = false` is written. The
        /// person's own files are never touched
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        forget: bool,
    },
    /// Make a new certificate now and show it from the next connection on; every browser asks
    /// once more. Refused while https is off, while the person's own certificate is in use, and
    /// while https is on but not serving, with the reason its state gives: what is wrong then is
    /// not the certificate's age, and a damaged one is made anew without being asked.
    Renew,
    /// The file a phone can be told to trust: the certificate of the authority that signed
    /// svolder's own. Refused while there is none (https never on, or the person's own
    /// certificate).
    Authority,
}
