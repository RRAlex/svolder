<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Security policy

## Supported versions

Only the latest release is supported. A report is checked against it; a flaw found only in an older
release is fixed by upgrading.

## Reporting a vulnerability

Report it privately through GitHub's private vulnerability reporting: open the repository's
Security tab and choose "Report a vulnerability", or go straight to
<https://github.com/RRAlex/svolder/security/advisories/new>. Only the maintainer reads the report.

Please do not open a public issue, pull request or discussion for a security problem, and do not
post details elsewhere before a fix is out. No email address is published for reports.

A useful report says which release it concerns, how the problem is reached, and the smallest steps
that show it.

## What is in scope

- the daemon's web UI and its sign-in tokens;
- the MCP server;
- the daemon's local socket;
- the configuration file and the device passphrase svolder stores on disk;
- the release builds and the container image.

## Known limit, not a reportable flaw

By default the web page, and anything typed in it (a device's passphrase, a sign-in), travels over
plain HTTP on the local network, and anyone who can watch that network can read it. To protect it,
turn https on (`svolder web https on`, see [the web UI guide](docs/usage/web-ui.md#over-https)) or
serve the page behind HTTPS yourself, for example through a reverse proxy. Reports that only say the
plain page is not encrypted are therefore closed as known. The MCP server has no TLS either.

## What https protects, and what it does not

- svolder's own certificate is vouched for by nobody, so a browser warns. Accepting the warning
  without comparing the fingerprint with `svolder web certificate` keeps out somebody who listens,
  not somebody who sits in the middle.
- A device told to trust svolder's file is protected only if the file reached it by a way you trust,
  such as the file `svolder web certificate --save FILE` writes, carried by hand. The `svolder.crt`
  link in the page is only as good as the warning you passed to reach it.
- That file is the certificate of an authority whose key is wiped once it has signed svolder's two
  certificates. It can vouch only for this computer's names and addresses, the hosts of `[web] url`
  and `hosts`, and every name below those names.
- A copy of the certificate's key (a backup, a synced home) lets its holder pose as this svolder on
  your network. `svolder web certificate --renew` and `svolder web token --rotate` end that.
- The plain page stays as it is beside https: a sign-in typed on it can be read, and the same token
  opens both. Keep the plain page on this computer and rotate the token once.
- None of this helps against a program that runs as you: it can read the token.

## Out of scope

A Bluetooth device's own protocol weaknesses belong to the device's manufacturer, not to svolder:
svolder speaks the protocol the device offers.

## What to expect

- The aim is a first answer within 30 days. There is no promise of a date for a fix.
- Disclosure is coordinated: the details are made public together with the fix, or when the
  reporter and the maintainer agree.
- The reporter is credited in the release notes if they want to be.
- There is no bounty.
