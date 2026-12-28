// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder web certificate` and `web https` as the program runs them, over a stand-in daemon.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use svolder_ipc::{
    FEATURE_HTTPS, HttpsOp, McpStatus, Reply, Request, RequestLine, Response, VersionInfo,
    WebStatus,
};

mod common;

/// A daemon on `socket` that has the https request: the ops it was sent, in order.
fn daemon(socket: &Path) -> Arc<Mutex<Vec<HttpsOp>>> {
    let listener = UnixListener::bind(socket).expect("bind the stub socket");
    let ops = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&ops);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut write = stream.try_clone().expect("the stream");
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                let asked: RequestLine = serde_json::from_str(&line).expect("a request");
                let response = match asked.request {
                    Request::Version => Response::Version(VersionInfo {
                        version: env!("CARGO_PKG_VERSION").to_string(),
                        features: vec![FEATURE_HTTPS.to_string()],
                        ..VersionInfo::default()
                    }),
                    Request::Https { op } => {
                        seen.lock().expect("the record").push(op.clone());
                        match op {
                            HttpsOp::Authority => Response::HttpsAuthority {
                                certificate: "AUTHORITY\n".to_string(),
                            },
                            _ => Response::ServerSwitch {
                                web: WebStatus::Off,
                                mcp: McpStatus::Off,
                            },
                        }
                    }
                    other => panic!("not asked of this daemon: {other:?}"),
                };
                let reply = Reply::Response {
                    id: asked.id,
                    response,
                };
                let line = svolder_ipc::to_line(&reply).expect("a reply");
                if write.write_all(line.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    ops
}

/// `svolder` with `args` against the daemon on `socket`, with no terminal to ask on.
fn run(home: &Path, socket: &Path, args: &[&std::ffi::OsStr]) -> (i32, String, String) {
    let mut command: Command = common::sealed(home);
    let out = command
        .env("SVOLDER_SOCKET", socket)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .expect("the binary runs");
    common::ran_code(out)
}

/// With no terminal nobody can say yes, so a file that is there stays as it was.
#[test]
fn save_without_a_terminal_leaves_a_file_that_is_there() {
    let home = common::TempDir::short("web-https-save");
    let socket = home.join("sv.sock");
    let ops = daemon(&socket);
    let file = home.join("svolder.crt");
    std::fs::write(&file, "mine").expect("the file is written");
    let args = ["web", "certificate", "--save"].map(std::ffi::OsStr::new);
    let args = [args[0], args[1], args[2], file.as_os_str()];

    let (code, _, err) = run(home.path(), &socket, &args);
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("left as it was"), "{err}");
    assert_eq!(std::fs::read_to_string(&file).expect("the file"), "mine");
    assert_eq!(*ops.lock().expect("the record"), []);
}

/// `web https off --forget` asks the daemon to forget.
#[test]
fn off_forget_reaches_the_daemon() {
    let home = common::TempDir::short("web-https-forget");
    let socket = home.join("sv.sock");
    let ops = daemon(&socket);
    let args = ["web", "https", "off", "--forget"].map(std::ffi::OsStr::new);

    let (code, out, err) = run(home.path(), &socket, &args);
    assert_eq!(code, 0, "{err}");
    assert_eq!(out, "https: off\n");
    assert_eq!(
        *ops.lock().expect("the record"),
        [HttpsOp::Off { forget: true }]
    );
}
