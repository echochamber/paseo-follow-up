# Security policy

Follow-up is a Paseo plugin: it runs inside your Paseo daemon with your user's permissions, so a vulnerability in it
can matter. Thanks for reporting one privately.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting:
[Report a vulnerability](https://github.com/tomgrin10/paseo-follow-up/security/advisories/new). Please don't open a
public issue, pull request or discussion for it.

Include what you can: the Follow-up and Paseo versions, what an attacker could do, and steps to reproduce. You'll get a
reply within 7 days. A confirmed issue is fixed in a release, credited to you unless you'd rather not, and disclosed in
a GitHub security advisory once the fix is out.

## Supported versions

Fixes ship in the latest stable release (`npm` dist-tag `latest`) and the current beta (`beta`). Older versions don't
get fixes; update to the latest.

## How releases are made

Every version on npm since 0.1.2 is published by this repository's GitHub Actions workflow with provenance, now
through npm trusted publishing, with no npm token. `npm view paseo-follow-up dist.attestations` shows a version's
provenance; a version without it didn't come from this repository.
