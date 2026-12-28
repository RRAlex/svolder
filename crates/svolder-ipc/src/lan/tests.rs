// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

/// The network addresses are the up, non-loopback IPv4 addresses of the interfaces that are not a
/// container's or a virtual bridge's, the first one first.
#[test]
fn the_network_addresses_skip_loopback_down_and_bridge_interfaces() {
    let ip = |d| Ipv4Addr::new(10, 0, 0, d);
    let interfaces = [
        ("lo".to_string(), Ipv4Addr::LOCALHOST, true, true),
        ("docker0".to_string(), ip(1), true, false),
        ("br-5f2a".to_string(), ip(2), true, false),
        ("veth12".to_string(), ip(3), true, false),
        ("virbr0".to_string(), ip(4), true, false),
        ("wlan0".to_string(), ip(5), false, false),
        ("eth0".to_string(), ip(6), true, false),
        ("eth1".to_string(), ip(7), true, false),
    ];
    let of = |interfaces| addresses(interfaces).collect::<Vec<_>>();
    assert_eq!(of(&interfaces), [ip(6), ip(7)]);
    assert_eq!(of(&interfaces[..6]), [] as [Ipv4Addr; 0]);
}

/// No container's or virtual machine's bridge is a network, whichever kind it is, though they come
/// before the real one in the list; a bridge a person made (`br0`) is.
#[test]
fn every_kind_of_virtual_interface_is_skipped() {
    let nic = |name: &str, ip: [u8; 4]| (name.to_string(), Ipv4Addr::from(ip), true, false);
    let all = [
        nic("docker0", [172, 17, 0, 1]),
        nic("br-1213b93b2ef6", [172, 18, 0, 1]),
        nic("veth1a2b", [169, 254, 1, 1]),
        nic("podman0", [10, 88, 0, 1]),
        nic("cni-podman1", [10, 89, 0, 1]),
        nic("cni0", [10, 244, 0, 1]),
        nic("virbr0", [192, 168, 122, 1]),
        nic("br0", [10, 0, 66, 52]),
    ];
    let mut networks = addresses(&all);
    assert_eq!(networks.next(), Some(Ipv4Addr::new(10, 0, 66, 52)));
    assert_eq!(networks.next(), None);
}
