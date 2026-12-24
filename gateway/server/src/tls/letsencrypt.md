---
id: letsencrypt
title: Let's Encrypt
summary: The easy way to trust your node, for a node with a Duck DNS name. Both doors send a public certificate for that name, the admin name, and each app's name. The node proves each name with a DNS record.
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

If your node has a Duck DNS name, it can get a certificate from Let's Encrypt. Your browser trusts Let's Encrypt already, so a door you open by the Duck DNS name shows no warning and needs no install step. Both doors send it only to a caller that asks for the Duck DNS name. See [No-install path](../../../../docs/work/public-certificate.md "work-public-certificate"). The node proves that it owns the name by writing a DNS record through Duck DNS, because most home routers do not let the usual proof over port 80 in.

**The trust mode.** Settings has a choice, under "How your devices trust your node". Private is the default: each device installs your personal CA, and the doors never send Let's Encrypt. Easy needs a Duck DNS name: the node gets a Let's Encrypt certificate, with no email address, and the doors send it. When you also set a admin name, one certificate covers both names, and the node writes a proof record on each name. Disconnecting Duck DNS puts the node back in private. A change applies at once, with no restart. Leaving easy shows a warning first, with the CA download. When you use the page by its Duck DNS name, the warning links to the LAN address, and says if this browser does not trust your personal CA yet.

**The wildcard for your apps.** In the easy mode, each app gets a public name under the Duck DNS name, such as `social.alice.duckdns.org` (see D16 on [Owner access](../../../../docs/features/owner-access.md "owner-access")). So the node also gets a wildcard for `*.alice.duckdns.org`, with the same ACME account. Both doors send it to a caller that asks for an app's name, one label deep. Duck DNS keeps one TXT record for each name, and both certificates prove `alice.duckdns.org`. So the node gets them one after the other: each check gets the first certificate, then the wildcard, and checks run one at a time in a queue. Each order has a time limit of 10 minutes, so a stuck order does not hold the queue. The wildcard waits for the first certificate, because it needs that account, and the node skips it when the first order failed in the same check. A mode change reaches the doors at once, outside the queue: in the easy mode both doors send both stored certificates, and outside it neither. A stored wildcard that can not be read is logged and left off, and boot goes on.

**Renewal.** In the easy mode, the node checks at boot, once a day, and at once when you change the trust mode or the Duck DNS name ([renewal.ts](renewal.ts)). It gets a new certificate when the stored one is missing, runs out within 30 days, has an RSA key, or does not cover the Duck DNS name and the admin name. The wildcard follows the same rules for `*.<duck>.duckdns.org`. Settings shows the wildcard's name, when it runs out, and its last error, below the first certificate. The Settings page shows which names the certificate covers, when it runs out, when the node last tried, and what went wrong, so you can see why the door still warns. When the certificate covers the admin name, Settings tests that name in your browser and links to the admin page by it. When the test fails, Settings explains the router fix: some routers refuse a public name that leads to a home address. Next to the Duck DNS fields, Settings gives the steps on duckdns.org, and shows whether each name follows its address. A node in the private mode uses the personal certificate authority only; see [TLS certificates](./README.md "tls").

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
- [x] Send the Let's Encrypt certificate only when the caller asks for one of your Duck DNS names, and the personal-CA certificate for every other name
  - [x] Keep the personal-CA certificate as each door's default, and pick the Let's Encrypt one by name (`SNICallback`). A browser that visits an IP address sends no name, so it gets the default
  - [x] Renew by replacing the Let's Encrypt certificate that the name check uses, not the door's default
  - [x] Do this on the admin door first, then on the public door, after friends' nodes ask for `<hash>.idknet` (see [TLS certificates](./README.md "tls")), because an older node asks for the Duck DNS name and its pin then fails
  - [x] Decide whether to accept that the name a node asks for travels in clear text, so an observer on the path sees which node a friend calls. Accepted: the IP address already shows which node a friend calls. The name adds only a label that stays the same when the IP changes
  - [x] Test which certificate a caller gets on each door, in each mode, with no name, with each Duck DNS name, and with `<hash>.idknet` ([door-certs.test.ts](door-certs.test.ts)). The test also checks that only the public door sends the old CA's copy during the overlap, and never with Let's Encrypt
- [x] Turn on the easy way from Settings, with no email address
  - [x] Store a trust mode, easy or private, with private as the default. The doors send Let's Encrypt only in the easy mode
  - [x] Make the Let's Encrypt account without an email address, and drop `IDK_LETSENCRYPT_EMAIL`. Run renewal in the easy mode
  - [x] Get the certificate as soon as you save a Duck DNS name or turn on the easy way, with no restart
  - [x] Get one certificate for both Duck DNS names, with a DNS proof record for each name ([renewal.ts](renewal.ts), [letsencrypt.ts](letsencrypt.ts))
  - [x] Switch from easy to private in Settings: warn that each device must install the CA, offer the download, then stop sending Let's Encrypt
  - [x] When you disconnect Duck DNS or switch to private while you use the page by a Duck DNS name, say that this address stops working, and link to the LAN address. If this browser does not trust the personal CA yet, offer its download first
- [x] Get a wildcard for your apps' public names in the easy mode
  - [x] Store the wildcard and its encrypted key in new columns, and use the first certificate's ACME account (migration `0036_letsencrypt_wildcard.sql`)
  - [x] Get the first certificate and the wildcard one after the other in each check, and run checks one at a time, because Duck DNS keeps one TXT record for each name; give each order a time limit, and apply the mode to the doors outside the queue ([renewal.ts](renewal.ts))
  - [x] Send the wildcard to a caller that asks for `<app>.<duck>.duckdns.org`, one label deep, and stop it outside the easy mode ([door-certs.ts](door-certs.ts))
  - [x] Show the wildcard's name, end date, and last error in Settings ([TrustMode.tsx](../../../client/src/pages/TrustMode.tsx))
  - [x] Say in the failure email and the webhook call which certificate failed: the first one or the wildcard, which affects only your apps' public names ([renewal.ts](renewal.ts), [webhook-sender.ts](../net/webhook-sender.ts) `certificate`)
- [/] Leave the easy way at once, or after a grace period, as you choose
  - [ ] "Stop now": clear the address of both Duck DNS names (`clear=true`) before the node forgets the token. The names stay yours on duckdns.org, but lead nowhere, so no device reaches the node through them
  - [ ] "Keep the names for a while": keep the Duck DNS names, the Let's Encrypt certificate, and the leaf for a number of days that you set, then stop as above. Show which trusted devices still use the names, like the overlap when you replace the CA
  - [x] Before you disconnect Duck DNS, in either mode, name the trusted devices whose road screen last signed in at a Duck DNS name. After the disconnect, those devices can not sign in to learn the new address, so you paste it on each road screen (see the alerts on [Network connectivity](../../../../docs/features/network-connectivity.md "network-connectivity")). A switch to private keeps the names working, so it does not list them
  - [-] During the grace period, keep the Duck DNS names in the leaf until each of those phones has signed in once and saved the new home address (the personal CA's name limit keeps Duck DNS names off its leaf; only Let's Encrypt serves them)
- [/] Stop a click-through to a stranger's server on the admin name (HSTS)
  - [ ] In the easy mode, send `Strict-Transport-Security` on the admin name only, with a short time at first. A browser that opened the admin name with a valid certificate then shows no "Proceed" button when another server answers at that LAN address, such as in a coffee shop. The public name gets no HSTS, so on the road a broken certificate never locks you out. At home, the LAN IP is always the way back, because HSTS never applies to an IP address
  - [ ] Before the node leaves the easy mode, send `max-age=0` on the admin name while its certificate is still valid, so browsers forget the note
  - [x] In the leave-easy warning, list the trusted devices that have not shown that they trust the personal CA (see the CA test in [Trusted devices](../device-rpc/README.md "trusted-devices")). A device whose app opens only at a Duck DNS name can not show it while the node is in the easy mode, so it stays on the list
  - [x] Email you when the renewal of a stored certificate starts to fail, about 30 days before it runs out, once for each run of failures ([renewal.ts](renewal.ts))
  - [x] Call your webhook when the renewal of a stored certificate starts to fail, at the same time as the email, with a new kind of message (`event: letsencrypt_renewal_failed`; see [Network helpers](../net/README.md "net"))
