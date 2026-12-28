// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The `https` request on the wire: each op, the authority's file, and its feature.

use super::*;

/// Every op crosses the wire and back, and a part that is not given is not on the line.
#[test]
fn each_https_op_has_its_wire_shape() {
    for (op, wire) in [
        (
            HttpsOp::On {
                listen: None,
                network: false,
            },
            r#"{"cmd":"https","op":{"op":"on"}}"#,
        ),
        (
            HttpsOp::On {
                listen: Some("0.0.0.0:8739".parse().unwrap()),
                network: false,
            },
            r#"{"cmd":"https","op":{"op":"on","listen":"0.0.0.0:8739"}}"#,
        ),
        (
            HttpsOp::On {
                listen: None,
                network: true,
            },
            r#"{"cmd":"https","op":{"op":"on","network":true}}"#,
        ),
        (
            HttpsOp::Off { forget: false },
            r#"{"cmd":"https","op":{"op":"off"}}"#,
        ),
        (
            HttpsOp::Off { forget: true },
            r#"{"cmd":"https","op":{"op":"off","forget":true}}"#,
        ),
        (HttpsOp::Renew, r#"{"cmd":"https","op":{"op":"renew"}}"#),
        (
            HttpsOp::Authority,
            r#"{"cmd":"https","op":{"op":"authority"}}"#,
        ),
    ] {
        let request = Request::Https { op };
        assert_eq!(serde_json::to_string(&request).unwrap(), wire);
        assert_eq!(serde_json::from_str::<Request>(wire).unwrap(), request);
        assert!(!request.is_stream(), "{wire}");
    }
}

/// An op this build does not know, no op, or an address that is none is refused as a bad request:
/// it never reads as turning https on or off.
#[test]
fn an_https_op_that_is_none_does_not_parse() {
    for wire in [
        r#"{"cmd":"https"}"#,
        r#"{"cmd":"https","op":{"op":"redirect"}}"#,
        r#"{"cmd":"https","op":{"op":"on","listen":"8739"}}"#,
        r#"{"cmd":"https","op":{"op":"off","forget":"yes"}}"#,
    ] {
        assert!(serde_json::from_str::<Request>(wire).is_err(), "{wire}");
    }
}

/// The authority's file crosses the wire whole, its line ends included.
#[test]
fn the_authoritys_file_round_trips() {
    let answer = Response::HttpsAuthority {
        certificate: "-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n".into(),
    };
    let wire = r#"{"result":"https_authority","certificate":"-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n"}"#;
    assert_eq!(serde_json::to_string(&answer).unwrap(), wire);
    assert_eq!(serde_json::from_str::<Response>(wire).unwrap(), answer);
}

/// The request is a feature a front end asks about before it offers https.
#[test]
fn https_is_a_listed_feature() {
    assert_eq!(FEATURE_HTTPS, "https");
    assert!(FEATURES.contains(&FEATURE_HTTPS));
    assert!(REQUEST_CMDS.contains(&"https"));
}
