// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Making a set of svolder's own: an authority that signs two server certificates and is then
//! forgotten.
//!
//! A phone can be told to trust an authority and nothing less, so there is one. It may vouch for
//! this computer's addresses, and for its names and what is below them (name constraints), and its
//! key exists only while [`make`] runs: it is wiped from memory then, and nobody can sign anything
//! with it afterwards, this daemon included.

use std::net::IpAddr;

use rcgen::{
    BasicConstraints, CertificateParams, CidrSubnet, DistinguishedName, DnType, Error,
    ExtendedKeyUsagePurpose, GeneralSubtree, IsCa, Issuer, KeyPair, KeyUsagePurpose,
    NameConstraints, PKCS_ECDSA_P384_SHA384, PKCS_ML_DSA_65, SignatureAlgorithm,
};
use x509_parser::time::ASN1Time;
use zeroize::Zeroizing;

use super::facts::day;
use super::kept::Texts;
use super::{DAY, LIFE};

/// The most characters of this computer's name in the name a phone lists the authority under, so
/// that the whole of it stays within the 64 a certificate may have.
const COMPUTER_CHARS: usize = 36;

/// A new set for `names`, made at `now` (seconds since 1970) on the computer called `computer`: the
/// authority's certificate, and a P-384 and an ML-DSA-65 server certificate with their keys. All
/// three are good from a day before `now`, for a device whose clock is behind, and for [`LIFE`].
pub(super) fn make(names: &[String], computer: &str, now: i64) -> Result<Texts, String> {
    let from = now.saturating_sub(DAY);
    let life = Life {
        from,
        until: from.saturating_add(LIFE),
    };
    signed(names, computer, now, life).map_err(|e| format!("a certificate cannot be made: {e}"))
}

/// The first and the last second of a certificate.
#[derive(Clone, Copy)]
struct Life {
    from: i64,
    until: i64,
}

impl Life {
    /// Write this life into `params`.
    fn set(self, params: &mut CertificateParams) -> Result<(), Error> {
        let time = |seconds| {
            ASN1Time::from_timestamp(seconds)
                .map(|time| time.to_datetime())
                .map_err(|_| Error::Time)
        };
        params.not_before = time(self.from)?;
        params.not_after = time(self.until)?;
        Ok(())
    }
}

/// The set of [`make`], once its life is known.
fn signed(names: &[String], computer: &str, now: i64, life: Life) -> Result<Texts, Error> {
    let computer: String = computer.chars().take(COMPUTER_CHARS).collect();
    let owner = match computer.is_empty() {
        true => "svolder".to_string(),
        false => format!("svolder on {computer}"),
    };
    // Wiped where it goes out of scope, an error's way out included.
    let authority_key = Zeroizing::new(KeyPair::generate_for(&PKCS_ECDSA_P384_SHA384)?);
    let mut params = CertificateParams::default();
    life.set(&mut params)?;
    // The day tells this authority from an older one in a phone's list.
    params.distinguished_name = called(&format!("{owner}, made {}", day(now)));
    params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    params.key_usages = vec![KeyUsagePurpose::KeyCertSign];
    params.name_constraints = Some(NameConstraints {
        permitted_subtrees: names.iter().map(|name| only(name)).collect(),
        excluded_subtrees: Vec::new(),
    });
    let authority = params.self_signed(&*authority_key)?.pem();
    let issuer = Issuer::from_params(&params, &*authority_key);
    let (key, certificate) = server(names, &owner, &PKCS_ECDSA_P384_SHA384, &issuer, life)?;
    let (quantum_key, quantum_certificate) = server(names, &owner, &PKCS_ML_DSA_65, &issuer, life)?;
    Ok(Texts {
        authority: authority.into(),
        key: key.into(),
        certificate: certificate.into(),
        quantum_key: quantum_key.into(),
        quantum_certificate: quantum_certificate.into(),
    })
}

/// A new key of `algorithm` and its server certificate for `names`, signed by `issuer`, as PEM.
fn server(
    names: &[String],
    owner: &str,
    algorithm: &'static SignatureAlgorithm,
    issuer: &Issuer<'_, &KeyPair>,
    life: Life,
) -> Result<(String, String), Error> {
    let key = KeyPair::generate_for(algorithm)?;
    let mut params = CertificateParams::new(names.to_vec())?;
    life.set(&mut params)?;
    params.distinguished_name = called(owner);
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    params.use_authority_key_identifier_extension = true;
    let certificate = params.signed_by(&key, issuer)?;
    Ok((key.serialize_pem(), certificate.pem()))
}

/// What an authority may vouch for by `name`: that address alone, or that host name and every name
/// below it, which a constraint on names always takes in.
fn only(name: &str) -> GeneralSubtree {
    match name.parse::<IpAddr>() {
        Ok(ip) => {
            let whole = if ip.is_ipv4() { 32 } else { 128 };
            GeneralSubtree::IpAddress(CidrSubnet::from_addr_prefix(ip, whole))
        }
        Err(_) => GeneralSubtree::DnsName(name.to_string()),
    }
}

/// A subject of this common name.
fn called(name: &str) -> DistinguishedName {
    let mut subject = DistinguishedName::new();
    subject.push(DnType::CommonName, name);
    subject
}
