// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The transport of a program that runs where Bluetooth cannot be reached.

use std::time::Duration;

use async_trait::async_trait;
use svolder_proto::UnitId;

use crate::error::BleError;
use crate::transport::{Advertisements, Link, Transport};

/// A stand-in for a [`Transport`] that could not be opened: whatever needs the radio is answered
/// at once with [`BleError::Adapter`] and the reason, it holds no device and names no adapter.
/// Wrapped in a [`crate::SwitchableTransport`], it is swapped for the real one once there is one.
pub struct AbsentTransport {
    why: String,
}

impl AbsentTransport {
    /// A stand-in that answers with `why`, the reason Bluetooth could not be opened.
    pub fn new(why: String) -> AbsentTransport {
        AbsentTransport { why }
    }

    fn refusal(&self) -> BleError {
        BleError::Adapter(self.why.clone())
    }
}

#[async_trait]
impl Transport for AbsentTransport {
    async fn scan(&self, _window: Duration) -> Result<Advertisements, BleError> {
        Err(self.refusal())
    }

    async fn connect(&self, _unit: UnitId) -> Result<Box<dyn Link>, BleError> {
        Err(self.refusal())
    }

    fn missing(&self) -> Option<String> {
        Some(self.why.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::advert::Advertisement;
    use crate::transport::Listening;
    use futures::StreamExt;

    /// A listen for every device, for as long as it may last.
    struct Everyone;

    impl Listening for Everyone {
        fn wants(&self, _unit: UnitId) -> bool {
            true
        }
        fn heard(&self, _advert: &Advertisement) {}
        fn done(&self) -> bool {
            false
        }
    }

    /// Everything that needs the radio is refused with the reason, and what does not is empty.
    #[tokio::test]
    async fn every_call_says_why() {
        let absent = AbsentTransport::new("no BlueZ".to_string());
        let unit: UnitId = "0102030405060708".parse().unwrap();
        let window = Duration::from_secs(5);
        let refusals = [
            absent.scan(window).await.err(),
            absent.connect(unit).await.err(),
            absent.listen(window, &Everyone).await.err(),
            absent.sight(unit, window).await.err(),
        ];
        for refused in refusals {
            assert!(
                matches!(&refused, Some(BleError::Adapter(why)) if why == "no BlueZ"),
                "{refused:?}"
            );
        }
        assert!(absent.held().await.unwrap().next().await.is_none());
        assert_eq!(absent.adapter(), None);
        assert_eq!(absent.missing().as_deref(), Some("no BlueZ"));
    }
}
