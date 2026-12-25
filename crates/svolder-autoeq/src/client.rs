// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The HTTP side: fetching the index into a cache directory and downloading one correction,
//! within byte and time limits.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ureq::Agent;
use ureq::http::Uri;
use ureq::tls::{Certificate, RootCerts, TlsConfig, TlsProvider};

use crate::index::{Entry, Index, Refresh, parse_index};

/// Where the index is fetched from unless `SVOLDER_AUTOEQ_URL` names another base.
const DEFAULT_BASE: &str = "https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/";

/// Where a client for the fake transport (`SVOLDER_TRANSPORT=fake`: demos, tests, checks) points
/// unless `SVOLDER_AUTOEQ_URL` says otherwise: this machine's discard port, where nothing listens,
/// so a fake daemon never reaches the internet.
const FAKE_BASE: &str = "http://127.0.0.1:9/results/";

/// The name the index is cached under.
const CACHE_FILE: &str = "INDEX.md";

/// How many redirects a request follows.
const MAX_REDIRECTS: u32 = 5;

/// The byte and time limits of a transfer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// How long a connection may take to open.
    pub connect: Duration,
    /// How long the whole transfer of the index may take.
    pub index_total: Duration,
    /// How long the whole transfer of one file may take.
    pub file_total: Duration,
    /// The most bytes the index may be.
    pub index_bytes: u64,
    /// The most bytes one file may be.
    pub file_bytes: u64,
}

impl Default for Limits {
    /// Connect in 10 s; the index in 60 s and 8 MiB; a file in 20 s and 64 KiB.
    fn default() -> Self {
        Limits {
            connect: Duration::from_secs(10),
            index_total: Duration::from_secs(60),
            file_total: Duration::from_secs(20),
            index_bytes: 8 * 1024 * 1024,
            file_bytes: 64 * 1024,
        }
    }
}

/// Why the index or a file could not be had.
#[derive(Debug, thiserror::Error)]
pub enum AutoEqError {
    /// The server could not be reached, or the transfer failed or ran out of time.
    #[error("could not fetch {url}: {reason}")]
    Fetch {
        /// What was asked for.
        url: String,
        /// What went wrong.
        reason: String,
    },
    /// The server answered with an error status; 404 for a file the index names.
    #[error("{url} answered {status}")]
    Status {
        /// What was asked for.
        url: String,
        /// The HTTP status.
        status: u16,
    },
    /// The body is larger than the limit.
    #[error("{url} is larger than {limit} bytes")]
    TooLarge {
        /// What was asked for.
        url: String,
        /// The limit it passed.
        limit: u64,
    },
    /// The body is not text.
    #[error("{url} is not text")]
    NotText {
        /// What was asked for.
        url: String,
    },
    /// The text fetched holds no entry.
    #[error("the AutoEq index at {url} lists no headphone")]
    EmptyIndex {
        /// Where it was fetched.
        url: String,
    },
    /// No cached copy, and the fetch failed.
    #[error("there is no cached AutoEq index and fetching one failed ({reason})")]
    NoIndex {
        /// Why the fetch failed.
        reason: String,
    },
    /// The base is the discard port, the address a fake daemon is given: nothing was asked.
    #[error("{}", off_words(*fake))]
    Off {
        /// Whether the transport is the fake one, whose default base this is.
        fake: bool,
    },
    /// The cache directory or file could not be written.
    #[error("could not write the AutoEq cache {}: {reason}", path.display())]
    Cache {
        /// The path.
        path: PathBuf,
        /// What went wrong.
        reason: String,
    },
}

impl AutoEqError {
    /// Whether the server answered 404: the index lists a file that is not there.
    pub fn is_missing_file(&self) -> bool {
        matches!(self, AutoEqError::Status { status: 404, .. })
    }
}

/// The words for AutoEq being off: under the fake transport the address is its default, anywhere
/// else it was given. Both start with [`crate::OFF_PREFIX`].
fn off_words(fake: bool) -> String {
    let prefix = crate::OFF_PREFIX;
    match fake {
        true => format!("{prefix} for the fake device; set SVOLDER_AUTOEQ_URL to turn it on"),
        false => format!(
            "{prefix}: SVOLDER_AUTOEQ_URL is the discard port; set it to AutoEq's results to turn it on"
        ),
    }
}

/// The words for a listed measurement whose file is not there: `<subject> is listed but its file
/// is not there`. The caller adds its own next step.
pub fn missing_file_words(subject: &str) -> String {
    format!("{subject} is listed but its file is not there")
}

/// A blocking AutoEq client: a base URL, a cache directory and limits.
#[derive(Debug, Clone)]
pub struct Client {
    base: String,
    cache_dir: PathBuf,
    limits: Limits,
    /// Whether the transport is the fake one: only the words of [`AutoEqError::Off`] differ.
    fake: bool,
}

impl Client {
    /// A client for the `results/` directory at `base`, caching the index in `cache_dir`.
    pub fn new(base: String, cache_dir: PathBuf, limits: Limits) -> Client {
        let mut base = base;
        if !base.ends_with('/') {
            base.push('/');
        }
        Client {
            base,
            cache_dir,
            limits,
            fake: false,
        }
    }

    /// A client for a daemon whose transport is `transport` (`fake` or not), however the daemon
    /// was told it: the base is `configured` (the value of `SVOLDER_AUTOEQ_URL`), else AutoEq's
    /// own repository, or the address nothing listens on under `fake`.
    pub fn for_transport(
        transport: &str,
        configured: Option<String>,
        cache_dir: PathBuf,
    ) -> Client {
        let fake = transport.trim() == "fake";
        Client {
            fake,
            ..Client::new(base_from(configured, fake), cache_dir, Limits::default())
        }
    }

    /// A client for the base URL in the environment variable `var` (unset or blank means AutoEq's
    /// own repository, or an address nothing listens on under `SVOLDER_TRANSPORT=fake`), with the
    /// default limits.
    pub fn from_var(var: &str, cache_dir: PathBuf) -> Client {
        let fake = std::env::var("SVOLDER_TRANSPORT").is_ok_and(|kind| kind.trim() == "fake");
        let base = base_from(std::env::var(var).ok(), fake);
        Client {
            fake,
            ..Client::new(base, cache_dir, Limits::default())
        }
    }

    /// Whether the base is this machine's discard port, where nothing listens: AutoEq is off, and
    /// the index and files are refused without a request.
    pub fn is_off(&self) -> bool {
        let rest = self
            .base
            .split_once("://")
            .map_or(&*self.base, |(_, rest)| rest);
        let host = rest.split('/').next().unwrap_or_default();
        matches!(host, "127.0.0.1:9" | "localhost:9" | "[::1]:9")
    }

    /// The base URL entries' files are under.
    pub fn base(&self) -> &str {
        &self.base
    }

    /// The index, from the cache or the network as `refresh` and the cached copy's age say.
    ///
    /// A fetched index replaces the cached one atomically, and only when it holds at least one
    /// entry; one that cannot be cached is returned with a note saying so. A failed fetch with a
    /// cached copy in hand returns that copy with a note saying so; a failed fetch with none is
    /// [`AutoEqError::NoIndex`], or [`AutoEqError::Off`] when the client is [off](Client::is_off).
    pub fn index(&self, refresh: Refresh) -> Result<Index, AutoEqError> {
        let cached = self.read_cache();
        let stale = match &cached {
            None => true,
            Some(copy) => refresh.is_stale(copy.fetched, SystemTime::now()),
        };
        if !stale {
            return Ok(cached.expect("a fresh copy is a cached one"));
        }
        match self.fetch_index() {
            Ok(index) => Ok(index),
            Err(off @ AutoEqError::Off { .. }) if cached.is_none() => Err(off),
            Err(error) => match cached {
                Some(mut copy) => {
                    copy.note = Some(format!(
                        "using the index from {} (refresh failed: {error})",
                        date(copy.fetched)
                    ));
                    Ok(copy)
                }
                None => Err(AutoEqError::NoIndex {
                    reason: error.to_string(),
                }),
            },
        }
    }

    /// The text of `entry`'s `ParametricEQ.txt`.
    pub fn download(&self, entry: &Entry) -> Result<String, AutoEqError> {
        if self.is_off() {
            return Err(AutoEqError::Off { fake: self.fake });
        }
        let url = entry.peq_url(&self.base);
        self.get_text(&url, self.limits.file_total, self.limits.file_bytes)
    }

    /// The cached copy, when there is one with an entry in it.
    fn read_cache(&self) -> Option<Index> {
        let path = self.cache_dir.join(CACHE_FILE);
        let text = std::fs::read_to_string(&path).ok()?;
        let fetched = std::fs::metadata(&path).ok()?.modified().ok()?;
        let entries = parse_index(&text);
        (!entries.is_empty()).then_some(Index {
            entries,
            fetched,
            note: None,
        })
    }

    fn fetch_index(&self) -> Result<Index, AutoEqError> {
        if self.is_off() {
            return Err(AutoEqError::Off { fake: self.fake });
        }
        let url = format!("{}{CACHE_FILE}", self.base);
        let text = self.get_text(&url, self.limits.index_total, self.limits.index_bytes)?;
        let entries = parse_index(&text);
        if entries.is_empty() {
            return Err(AutoEqError::EmptyIndex { url });
        }
        // A cache that cannot be written does not lose the index just fetched: it is returned
        // with a note saying so.
        let note = self
            .write_cache(&text)
            .err()
            .map(|error| format!("not cached: {error}"));
        Ok(Index {
            entries,
            fetched: SystemTime::now(),
            note,
        })
    }

    fn get_text(&self, url: &str, total: Duration, cap: u64) -> Result<String, AutoEqError> {
        let fetch = |reason: String| AutoEqError::Fetch {
            url: url.to_string(),
            reason,
        };
        let agent = self.agent(total);
        let ends = Instant::now() + total;
        let mut target = url.to_string();
        let mut hops = 0;
        // Redirects are followed by hand, each one checked before anything is asked of its host,
        // and all of them within the one time limit.
        let mut response = loop {
            let left = ends.saturating_duration_since(Instant::now());
            let response = agent
                .get(&target)
                .config()
                .timeout_global(Some(left.max(Duration::from_millis(1))))
                .build()
                .call()
                .map_err(|error| match error {
                    ureq::Error::StatusCode(status) => AutoEqError::Status {
                        url: url.to_string(),
                        status,
                    },
                    other => fetch(other.to_string()),
                })?;
            if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                break response;
            }
            hops += 1;
            if hops > MAX_REDIRECTS {
                return Err(fetch("too many redirects".into()));
            }
            let next = response
                .headers()
                .get("location")
                .and_then(|value| value.to_str().ok())
                .and_then(|location| redirected(&target, location))
                .ok_or_else(|| fetch("a redirect to no address".into()))?;
            if !self.may_go_to(&next) {
                let named = match place(&next) {
                    Some((scheme, host, port)) => format!("{scheme}://{host}:{port}"),
                    None => "not a web address".to_string(),
                };
                return Err(fetch(format!("redirected to another address ({named})")));
            }
            target = next.to_string();
        };
        let bytes = response
            .body_mut()
            .with_config()
            .limit(cap)
            .read_to_vec()
            .map_err(|error| match error {
                ureq::Error::BodyExceedsLimit(limit) => AutoEqError::TooLarge {
                    url: url.to_string(),
                    limit,
                },
                other => fetch(other.to_string()),
            })?;
        String::from_utf8(bytes).map_err(|_| AutoEqError::NotText {
            url: url.to_string(),
        })
    }

    /// Whether a redirect may go to `target`: the base's own host, or AutoEq's own.
    fn may_go_to(&self, target: &Uri) -> bool {
        [self.base.as_str(), DEFAULT_BASE]
            .iter()
            .filter_map(|base| place(&base.parse().ok()?))
            .any(|base| place(target).is_some_and(|target| target == base))
    }

    fn agent(&self, total: Duration) -> Agent {
        // Only an HTTPS base needs the system's roots read.
        let roots = match self.base.starts_with("https://") {
            true => system_roots(),
            false => Arc::new(Vec::new()),
        };
        let provider = tls_provider();
        let tls = TlsConfig::builder()
            .provider(TlsProvider::Rustls)
            .root_certs(RootCerts::Specific(roots))
            .unversioned_rustls_crypto_provider(Arc::new(provider))
            .build();
        let mut config = Agent::config_builder()
            .tls_config(tls)
            // `get_text` follows them, and says where they may go.
            .max_redirects(0)
            .max_redirects_will_error(false)
            .user_agent(concat!("svolder/", env!("CARGO_PKG_VERSION")))
            .timeout_connect(Some(self.limits.connect))
            .timeout_global(Some(total));
        if self.base.starts_with("https://") {
            // A redirect from an https base to plain http is refused.
            config = config.https_only(true);
        }
        if is_loopback(&self.base) {
            config = config.proxy(None);
        }
        config.build().new_agent()
    }

    /// Put `text` in the cache through a temporary file beside it, renamed into place.
    fn write_cache(&self, text: &str) -> Result<(), AutoEqError> {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let path = self.cache_dir.join(CACHE_FILE);
        let fail = |error: std::io::Error| AutoEqError::Cache {
            path: path.clone(),
            reason: error.to_string(),
        };
        std::fs::create_dir_all(&self.cache_dir).map_err(fail)?;
        let tmp = self.cache_dir.join(format!(
            "{CACHE_FILE}.{}.{}.tmp",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let written = std::fs::File::create_new(&tmp).and_then(|mut file| {
            file.write_all(text.as_bytes())?;
            file.sync_all()
        });
        match written.and_then(|()| std::fs::rename(&tmp, &path)) {
            Ok(()) => Ok(()),
            Err(error) => {
                let _ = std::fs::remove_file(&tmp);
                Err(fail(error))
            }
        }
    }
}

/// The scheme, the host and the port a request for `url` goes to, or `None` for a URL without them.
fn place(url: &Uri) -> Option<(String, String, u16)> {
    let scheme = url.scheme_str()?.to_ascii_lowercase();
    let port = url.port_u16().or(match scheme.as_str() {
        "https" => Some(443),
        "http" => Some(80),
        _ => None,
    })?;
    Some((scheme, url.host()?.to_ascii_lowercase(), port))
}

/// The address `location` names in an answer for `url`: a whole URL, one without a scheme, a path
/// on the same host or one beside the file asked for. `None` when it is none of them.
fn redirected(url: &str, location: &str) -> Option<Uri> {
    let from: Uri = url.parse().ok()?;
    let (scheme, authority) = (from.scheme_str()?, from.authority()?);
    // The start decides, since a path's query may hold a whole address of its own.
    let whole = if location.starts_with("//") {
        format!("{scheme}:{location}")
    } else if location.starts_with('/') {
        format!("{scheme}://{authority}{location}")
    } else if location
        .split_once("://")
        .is_some_and(|(before, _)| is_scheme(before))
    {
        location.to_string()
    } else {
        let beside = from.path().rsplit_once('/').map_or("", |(dir, _)| dir);
        format!("{scheme}://{authority}{beside}/{location}")
    };
    whole.parse().ok()
}

/// Whether `text` is written as the scheme of an address is: a letter, then letters, digits, `+`,
/// `-` and `.`.
fn is_scheme(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_alphabetic())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

/// The base URL `configured` names, or the default one when it is unset or blank.
fn base_from(configured: Option<String>, fake: bool) -> String {
    configured
        .filter(|url| !url.trim().is_empty())
        .unwrap_or_else(|| default_base(fake).to_string())
}

/// The base URL used when none is given: AutoEq's own, or [`FAKE_BASE`] under the fake transport.
fn default_base(fake: bool) -> &'static str {
    match fake {
        true => FAKE_BASE,
        false => DEFAULT_BASE,
    }
}

/// The operating system's trusted root certificates, read once. A store that cannot be read
/// leaves the list empty, and every HTTPS request then fails verification.
fn system_roots() -> Arc<Vec<Certificate<'static>>> {
    static ROOTS: OnceLock<Arc<Vec<Certificate<'static>>>> = OnceLock::new();
    ROOTS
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
fn is_loopback(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let host = rest.split(['/', ':']).next().unwrap_or_default();
    host == "localhost" || host.starts_with("127.") || rest.starts_with("[::1]")
}

/// `time` as `YYYY-MM-DD` in UTC.
fn date(time: SystemTime) -> String {
    let days = time
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() / 86400) as i64;
    // Days since 1970-01-01 as a proleptic Gregorian date.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// The TLS crypto provider of the download: aws-lc-rs, which prefers the hybrid post-quantum
/// key exchange (X25519MLKEM768).
fn tls_provider() -> rustls::crypto::CryptoProvider {
    rustls::crypto::aws_lc_rs::default_provider()
}

#[cfg(test)]
mod tests;
