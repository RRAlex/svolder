<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# The web UI over https

`[web] https = true` puts the page behind a second listener that speaks TLS, beside the plain one,
which goes on as before. What a person sees is in the [web UI guide](../usage/web-ui.md#over-https);
the plain page and its sign-in are in [web-ui.md](web-ui.md). Off, none of this exists: no file, no
port, no task and no log line.

## Two doors, one server

`WebServer` keeps one `Web` (the token, the codes, the files) and gives each listener an `Entrance`
(its `Door`, its `Host` list, its certificates). One router and the same handlers answer on both, so
a write over https meets the same guard and the same volume rule as one over http. `Door { bound,
tls }` goes into each request's extensions, and whatever depends on the way in reads it from there.
https never serves without http: it starts once the plain page is where the daemon finds it, and
what keeps it from opening (a port taken, a file that does not load, a clock behind the build) is a
state of its own, `HttpsStatus::Failed`, which leaves the plain page serving and is said in the log,
`daemon status` and `doctor`. A failed https tries again every minute and at each reload.

## The encrypted loop

`http/tls.rs` sits between the stall limit on the TCP stream and hyper, so a handshake counts among
the 64 connections and ends with the header time: a silent client costs what it costs on the plain
port. TLS 1.3 alone; X25519MLKEM768 first, then P-384 and X25519; ALPN `http/1.1`; no early data
and no client certificates. A plain request on the port gets one line with the https link: no
redirect, no `Strict-Transport-Security` (it would bind every port of the address, the plain page
with them). Connections share one `ServerConfig` for as long as the same pair is shown, and a
swapped pair gets a config of its own, since a resumed session is not shown a certificate and would
go on under the old one. A swap closes nothing and ends no event stream.

## Certificates

`web/certificate.rs` holds what is shown (`Pair`) and is the only one to replace it; the loop reads
the other end of a `watch` (`Shown`). The person's `https_certificate` and `https_key` are used when
named: read only, checked against each other, refused where others can read the key, noted where its
group can, looked at once an hour and at each reload; a changed pair is said in the log with its
last day, and one that does not load leaves the one before serving, with a note. There is no falling
back to a certificate of svolder's.

svolder's own set is an authority (P-384) that signs a P-384 server certificate and an ML-DSA-65
one, shown to a browser whose hello offers ML-DSA-65. The authority's key is wiped from memory once
both are signed and never written, and the authority carries name constraints, so the file a phone
is told to trust can vouch only for this computer's names and addresses, the hosts of `[web] url`
and `hosts`, and every name below those names. The set is five files in `$XDG_STATE_HOME/svolder/` (`web-authority.pem`,
`web-certificate.pem`, `web-key.pem` and the pair with `-quantum`), each 0600, written by a
temporary file and a rename. It lasts 730 days from a day early and the next is made 30 days before
its end; the person's own is warned of 14 days before. No certificate is made while the clock reads
earlier than the build day (`build.rs`), which `SOURCE_DATE_EPOCH` gives to a packaged build.

- **One at a time.** Making, reading, swapping and deleting the set happens under one lock of the
  process, and work whose https has closed by the time its turn comes writes nothing, so no key
  comes back after `forget`.
- **A damaged set is made anew.** A missing, unreadable or mismatched file, or a certificate the
  authority beside it did not sign, is no set; a note says that browsers ask once more. A crash
  between two renames never keeps https from opening.
- **Names** are the computer's, `NAME.local`, `localhost`, the loopback addresses, each network
  IPv4 address and the hosts of `[web] url` and `hosts`. A set that replaces one keeps its addresses;
  an address added later is reported, not renewed for, since a new certificate asks every browser
  again.

A private key never appears in a log, an error, a status, a `Debug` print, MQTT, MCP or a report.

## Sign-in per door

The https cookie is `__Host-svolder_web_<port>`, `Secure; Path=/`, and its MAC covers another text
than http's, so a cookie copied from one door opens nothing on the other. A POST over https needs an
`https` `Origin`, and `X-Forwarded-Proto` is not read there. On the plain door a proxy's header
still makes the cookie `Secure`; with https on, an `https://` `[web] url` alone does not, since a
browser would drop that cookie on plain http. `svolder.crt` (the authority's certificate) is served
on the https door only, without a sign-in, and never for the person's own certificate.

## The request

`Request::Https` (feature `https`; `on`, `off`, `renew`, `authority`) is a socket client's alone:
the web UI, MCP and MQTT are refused before an op is looked at. `on` and `off` write `[web] https`
and reload, as the [server switch](server-switch.md) does; `renew` swaps the pair without a reload.
`on` from the command line asks for the network's address, which `Config::https_on` gives only where
neither the file nor the environment names one; an address chosen in the terminal app is written even
where it is the default, so that it is named.
`off` with `forget` deletes the set only once the status has no https, under the reload lock, and
says that it kept the files otherwise. The status is `WebStatus::Listening.https`: `listening` with
`CertificateInfo` (source, names, last day, fingerprints, notes) or `failed` with why. `svolder`
links no TLS (`make network-check`), so it shows what this status says and opens no certificate.

## Where the code and tests live

- `bins/svolderd/src/web.rs`, `web/https.rs` (the second door), `web/auth.rs`, `web/certificate.rs`
  and `web/certificate/`, `http/tls.rs`, `handler/https.rs`; tests beside each.
- `bins/svolderd/tests/https.rs` (nothing on disk while off, against a real daemon).
- `crates/svolder-ipc`: the keys (`config/parse/net.rs`), the request
  (`socket/protocol/https.rs`), the status, the computer's addresses (`lan.rs`).
- `bins/svolder/src/commands/web/https.rs` (the verbs) and the terminal app's Web UI box.
- `scripts/web-checks/https_door.py`: the two doors in Chromium and Firefox.

[Back to the map](../architecture.md).
