// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the tests of the computer EQ's and its stages' commands share.

use svolder_host::eq::EqView;
use svolder_ipc::HostEqOp;
use svolder_ipc::host::HostView;

use crate::test_support::stub_daemon::{StubServer, stub_daemon};

/// A daemon that serves the computer EQ and shows `eq`; with none, one whose host audio is off.
pub(in crate::commands) async fn serving(eq: Option<EqView>) -> StubServer {
    let daemon = stub_daemon().await;
    daemon.hosts(HostView {
        available: eq.is_some(),
        eq,
        ..HostView::default()
    });
    daemon
}

/// The one request a verb sent to the computer EQ.
pub(in crate::commands) fn sent(daemon: &StubServer) -> HostEqOp {
    let mut ops = daemon.host_eq_ops();
    assert_eq!(ops.len(), 1, "{ops:?}");
    ops.remove(0)
}
