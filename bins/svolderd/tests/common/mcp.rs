// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A client of the daemon's MCP server, for the test binaries that speak to it over HTTP.

use std::net::SocketAddr;

use serde_json::{Value, json};
use svolder_ipc::{Client, McpStatus, Request, Response, VersionInfo};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use super::{ChildGuard, POLL, POLLS, STEP_BUDGET};

/// The newer version of the protocol a client may speak.
pub const NEWER: &str = "2026-07-28";

/// Wait for the server to be listening, and say where: it starts beside the socket, not before
/// it.
pub async fn wait_listening(client: &mut Client, child: &ChildGuard) -> SocketAddr {
    for _ in 0..POLLS {
        if let Ok(Response::Version(VersionInfo {
            mcp: Some(McpStatus::Listening { listen, .. }),
            ..
        })) = client.request(Request::Version).await
        {
            return listen;
        }
        tokio::time::sleep(POLL).await;
    }
    panic!(
        "the server never listened within {STEP_BUDGET:?}; the daemon said: {:?}",
        child.said()
    );
}

/// The token the daemon wrote into its state home, which is its own directory.
pub fn token_in(child: &ChildGuard) -> String {
    let file = child
        .config_path()
        .with_file_name("svolder")
        .join("mcp-token");
    std::fs::read_to_string(file)
        .expect("the generated token file")
        .trim()
        .to_string()
}

/// The whole answer to one JSON-RPC call at `addr`, with `token` as the bearer when given, from a
/// client that speaks `version` of the protocol and declares `capabilities`.
pub async fn post(
    addr: SocketAddr,
    token: Option<&str>,
    (version, capabilities): (&str, Value),
    method: &str,
    mut params: Value,
) -> std::io::Result<String> {
    params["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": capabilities
    });
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).to_string();
    let auth = token
        .map(|t| format!("Authorization: Bearer {t}\r\n"))
        .unwrap_or_default();
    let name = params["name"]
        .as_str()
        .map(|n| format!("Mcp-Name: {n}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: {addr}\r\n{auth}Content-Type: application/json\r\n\
         Accept: application/json, text/event-stream\r\nMCP-Protocol-Version: {version}\r\n\
         Mcp-Method: {method}\r\n{name}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(addr).await?;
    stream.write_all(request.as_bytes()).await?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await?;
    Ok(String::from_utf8_lossy(&raw).into_owned())
}

/// The head of `answer` and its JSON body.
pub fn parted(answer: &str) -> (&str, Value) {
    let (head, rest) = answer.split_once("\r\n\r\n").expect("a response");
    let rest = if head.to_ascii_lowercase().contains("chunked") {
        dechunk(rest)
    } else {
        rest.to_string()
    };
    let body =
        serde_json::from_str(&rest).unwrap_or_else(|e| panic!("not JSON ({e}): {head}\n{rest}"));
    (head, body)
}

fn dechunk(mut rest: &str) -> String {
    let mut out = String::new();
    while let Some((size, after)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 {
            break;
        }
        out.push_str(&after[..n]);
        rest = &after[n + 2..];
    }
    out
}
