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
◐ 54% (6/11)
<!-- idk-plans:progress:end -->

If your node has a Duck DNS name, it can get a certificate from Let's Encrypt. Your browser trusts Let's Encrypt already, so the admin door opens with no warning and no install step. The node proves that it owns the name by writing a DNS record through Duck DNS, because most home routers do not let the usual proof over port 80 in.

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
- [ ] On the admin door, send the Let's Encrypt certificate only when the browser asks for the Duck DNS name, and the personal-CA certificate for every other name, such as the LAN IP
  - [ ] Keep the personal-CA certificate as the door's default, and pick the Let's Encrypt one by name (`SNICallback`). A browser that visits an IP address sends no name, so it gets the default
  - [ ] Renew by replacing the Let's Encrypt certificate that the name check uses, not the door's default
- [ ] Maybe: send the Let's Encrypt certificate on the public door too, for the Duck DNS name, so a phone on the road needs no personal CA
  - [ ] First release: friends' nodes ask for `<hash>.idknet` by name when they call, and still connect to the Duck DNS address
  - [ ] A later release: turn on Let's Encrypt on the public door, after older nodes have moved, because an older node asks for the Duck DNS name and its pin then fails
  - [ ] Decide whether to accept that the name a node asks for travels in clear text, so an observer on the path sees which node a friend calls
