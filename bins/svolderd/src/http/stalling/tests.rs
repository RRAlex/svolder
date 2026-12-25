// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

/// The two ends of a connection over loopback: the server's and the client's.
async fn connected() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = TcpStream::connect(listener.local_addr().unwrap());
    let (accepted, client) = tokio::join!(listener.accept(), client);
    (accepted.unwrap().0, client.unwrap())
}

/// The system lets a writer go on only once about a third of its send buffer is free, which a slow
/// client takes longer than the limit to do. As long as it reads it is kept: the test ends with a
/// write that waited for longer than the limit and went through.
#[tokio::test]
async fn a_client_that_reads_slowly_over_tcp_is_kept() {
    const LIMIT: Duration = Duration::from_millis(1500);
    let (server, mut client) = connected().await;
    let reader = tokio::spawn(async move {
        // About 200 kB a second.
        let mut chunk = [0u8; 10_000];
        loop {
            tokio::time::sleep(Duration::from_millis(50)).await;
            client.read_exact(&mut chunk).await.unwrap();
        }
    });
    let mut server = Stalling::new(server, LIMIT);
    let part = vec![0u8; 64 * 1024];
    let waited = async {
        loop {
            let started = Instant::now();
            server.write_all(&part).await.expect("a client that reads");
            if started.elapsed() > LIMIT {
                break;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(60), waited)
        .await
        .expect("a write that has to wait for longer than the limit");
    reader.abort();
}

/// A client that never reads is let go over a real connection too, whose buffers take the first
/// megabytes.
#[tokio::test]
async fn a_client_that_never_reads_over_tcp_is_let_go() {
    const LIMIT: Duration = Duration::from_millis(500);
    let (server, _client) = connected().await;
    let mut server = Stalling::new(server, LIMIT);
    let part = vec![0u8; 64 * 1024];
    let ended = async {
        loop {
            if let Err(e) = server.write_all(&part).await {
                break e;
            }
        }
    };
    let ended = tokio::time::timeout(LIMIT * 20, ended)
        .await
        .expect("the write gives up");
    assert_eq!(ended.kind(), io::ErrorKind::TimedOut);
}

/// A stream whose writes never go through, over a peer that has as much left to take as the
/// number says.
struct Full(Arc<AtomicUsize>);

impl Untaken for Full {
    fn untaken(&self) -> usize {
        self.0.load(Ordering::SeqCst)
    }
}

impl AsyncWrite for Full {
    fn poll_write(self: Pin<&mut Self>, _: &mut Context<'_>, _: &[u8]) -> Poll<io::Result<usize>> {
        Poll::Pending
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

/// The limit runs from the last time the client took something, a single byte included.
#[tokio::test(start_paused = true)]
async fn the_limit_runs_from_the_last_byte_taken() {
    const LIMIT: Duration = Duration::from_secs(30);
    let left = Arc::new(AtomicUsize::new(1000));
    let started = Instant::now();
    let mut server = Stalling::new(Full(Arc::clone(&left)), LIMIT);
    let written = tokio::spawn(async move { server.write(b"more").await });
    for _ in 0..4 {
        tokio::time::sleep(Duration::from_secs(25)).await;
        left.fetch_sub(1, Ordering::SeqCst);
    }
    let ended = written.await.unwrap().unwrap_err();
    assert_eq!(ended.kind(), io::ErrorKind::TimedOut);
    let waited = started.elapsed().as_secs();
    assert!((130..=131).contains(&waited), "{waited} s");
}
