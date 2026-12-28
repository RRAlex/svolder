// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! This computer's own addresses on its networks: what a phone can open the web UI by, and what
//! the certificate svolder makes for it is good for.

use std::net::Ipv4Addr;

/// Interface names whose addresses a phone does not reach this computer on: containers' and
/// virtual machines' bridges and their ends (Docker's `docker0` and `br-*`, `veth*`, Podman's
/// `podman*`, CNI's `cni*`, libvirt's `virbr*`).
const NOT_LAN: [&str; 6] = ["docker", "br-", "veth", "virbr", "podman", "cni"];

/// The up, non-loopback IPv4 addresses among `interfaces` (name, address, up, loopback) of the
/// interfaces not named for a container or a virtual bridge, in their order.
pub fn addresses(
    interfaces: &[(String, Ipv4Addr, bool, bool)],
) -> impl Iterator<Item = Ipv4Addr> + '_ {
    interfaces
        .iter()
        .filter(|(name, ip, up, loopback)| {
            *up && !*loopback
                && !ip.is_loopback()
                && !NOT_LAN.iter().any(|prefix| name.starts_with(prefix))
        })
        .map(|(_, ip, ..)| *ip)
}

/// This computer's interfaces that have an IPv4 address, as `getifaddrs` lists them.
pub fn interfaces() -> Vec<(String, Ipv4Addr, bool, bool)> {
    let mut out = Vec::new();
    let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
    // SAFETY: `getifaddrs` fills `list` with a list it allocated, read here and handed back to
    // `freeifaddrs` once; each entry's name is a NUL-terminated string, and its address, when not
    // null, is a `sockaddr` of the family it names, here `sockaddr_in`.
    unsafe {
        if libc::getifaddrs(&mut list) != 0 {
            return out;
        }
        let mut at = list;
        while !at.is_null() {
            let entry = &*at;
            if !entry.ifa_addr.is_null() && i32::from((*entry.ifa_addr).sa_family) == libc::AF_INET
            {
                let address = &*entry.ifa_addr.cast::<libc::sockaddr_in>();
                let ip = Ipv4Addr::from(u32::from_be(address.sin_addr.s_addr));
                let name = std::ffi::CStr::from_ptr(entry.ifa_name)
                    .to_string_lossy()
                    .into_owned();
                let flags = entry.ifa_flags;
                out.push((
                    name,
                    ip,
                    flags & libc::IFF_UP as u32 != 0,
                    flags & libc::IFF_LOOPBACK as u32 != 0,
                ));
            }
            at = entry.ifa_next;
        }
        libc::freeifaddrs(list);
    }
    out
}

#[cfg(test)]
mod tests;
