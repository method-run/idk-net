---
id: letsencrypt
title: Let's Encrypt
summary: An optional public certificate for the admin door, for a node with a Duck DNS name. The node proves the name with a DNS record.
parent: tls
parents:
  concern: security.transport
  work: work-public-certificate
kind: module
code:
  - gateway/server/src/tls/letsencrypt.ts
  - gateway/server/src/net/duckdns-txt.ts
  - gateway/server/src/tls/renewal.ts
aliases: ["Let's Encrypt"]
tags: [system/gateway/tls/letsencrypt, concern/security/transport/letsencrypt, work/work-public-certificate/letsencrypt]
---
# Let's Encrypt

<!-- idk-plans:progress:start (generated) -->
◐ 58% (10/17)
<!-- idk-plans:progress:end -->

If your node has a Duck DNS name, it can get a certificate from Let's Encrypt. Your browser trusts Let's Encrypt already, so a door you open by the Duck DNS name shows no warning and needs no install step. Both doors send it only to a caller that asks for the Duck DNS name. The plan is to use it on both doors, so that no device needs the personal CA; see [No-install path](../../../../docs/work/public-certificate.md "work-public-certificate"). The node proves that it owns the name by writing a DNS record through Duck DNS, because most home routers do not let the usual proof over port 80 in.

This is optional. Set an email address to turn it on. The node renews the certificate by itself and swaps it in without a restart. The Settings page shows when the certificate runs out, when the node last tried, and what went wrong, so you can see why the door still warns. A node without Duck DNS uses the personal certificate authority instead; see [TLS certificates](./README.md "tls").

## Tasks

- [x] Prove a Duck DNS name to Let's Encrypt with a DNS record
  - [x] Set and clear the `_acme-challenge` record through Duck DNS ([duckdns-txt.ts](../net/duckdns-txt.ts))
  - [x] Drive the ACME order with a pluggable client, so tests need no network ([letsencrypt.ts](letsencrypt.ts))
- [x] Get the certificate, keep it, serve it on the admin door, and renew it before it ends
  - [x] Keep the certificate, its key, and the account key encrypted at rest ([service.ts](../identity/service.ts))
  - [x] Check at boot and once a day, renew under 30 days, and swap the certificate in place ([renewal.ts](renewal.ts))
  - [x] Show the last error on the dashboard
    - [x] The node reports its Let's Encrypt status to the dashboard ([routes.ts](../identity/routes.ts) `GET /identity/letsencrypt`)
    - [x] The Settings page shows the status and the last error ([Settings.tsx](../../../client/src/pages/Settings.tsx))
- [/] Send the Let's Encrypt certificate only when the caller asks for one of your Duck DNS names, and the personal-CA certificate for every other name
  - [x] Keep the personal-CA certificate as each door's default, and pick the Let's Encrypt one by name (`SNICallback`). A browser that visits an IP address sends no name, so it gets the default
  - [x] Renew by replacing the Let's Encrypt certificate that the name check uses, not the door's default
  - [x] Do this on the admin door first, then on the public door, after friends' nodes ask for `<hash>.idknet` (see [TLS certificates](./README.md "tls")), because an older node asks for the Duck DNS name and its pin then fails
  - [x] Decide whether to accept that the name a node asks for travels in clear text, so an observer on the path sees which node a friend calls. Accepted: the IP address already shows which node a friend calls. The name adds only a label that stays the same when the IP changes
  - [ ] Test which certificate a caller gets on each door, in each mode, with no name, with each Duck DNS name, and with `<hash>.idknet`
- [ ] Turn on the easy way from Settings, with no email address
  - [ ] Store a trust mode, easy or private, with private as the default. The doors send Let's Encrypt only in the easy mode
  - [ ] Make the Let's Encrypt account without an email address, and drop `IDK_LETSENCRYPT_EMAIL`. Run renewal in the easy mode
  - [ ] Get the certificate as soon as you save a Duck DNS name or turn on the easy way, with no restart
  - [ ] Get one certificate for both Duck DNS names, with a DNS proof record for each name
  - [ ] Switch from easy to private in Settings: warn that each device must install the CA, offer the download, then stop sending Let's Encrypt
  - [ ] When you disconnect Duck DNS or switch to private while you use the page by a Duck DNS name, say that this address stops working, and link to the LAN address. If this browser does not trust the personal CA yet, offer its download first
