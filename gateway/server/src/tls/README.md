---
id: tls
title: TLS certificates
summary: >-
  Encrypts the traffic between your node, your friends' nodes, and your devices. The plan is
  for your node to run its own small certificate authority, so it needs no outside service.
parent: gateway
parents:
  concern: security.transport
  work: work-personal-ca
kind: module
aliases: [personal CA, certificate authority, Let's Encrypt, HTTPS, TLS certificates]
tags: [system/gateway/tls, concern/security/transport/tls, work/work-personal-ca/tls]
---

# TLS certificates

<!-- idk-plans:progress:start (generated) -->
◐ 88% (48/54) · 1 deferred
<!-- idk-plans:progress:end -->

Your node encrypts its traffic with HTTPS. On first start, the node makes its own certificate authority, a personal CA. The personal CA signs the certificate that the node serves. You install the personal CA one time on each of your devices. After that, your browser trusts your node with no warnings, also when your address changes.

Your friends' nodes do not install your personal CA. Each friend's node keeps a copy of it from your contact card and uses it only to check your node.

If you prefer a public certificate, you can use [Let's Encrypt](./letsencrypt.md "letsencrypt") instead. It needs Duck DNS. It is optional, and the node works fully without it.

<!-- idk-plans:children:start (generated) -->
- [Let's Encrypt](./letsencrypt.md "letsencrypt"): The easy way to trust your node, for a node with a Duck DNS name. Both doors send a public certificate for that name and the admin name. The node proves each name with a DNS record. ◐ 80% (21/26)
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

**Three kinds of certificate.** The node can serve:

1. A **self-signed certificate**. [Identity](../identity/README.md "identity") makes it at first boot ([service.ts](../identity/service.ts), [tls-cert.ts](../crypto/tls-cert.ts)): ECDSA P-256, 5-year validity, common name = hash domain, and no subject alternative names. It is the fallback when no CA-signed leaf exists.
2. A **CA-signed leaf**. `ensureCustomCa` makes the personal CA when the node has none (ECDSA P-384, 10-year validity, [custom-ca.ts](custom-ca.ts)). The node keeps it in the `node_cas` table with the role "current". The CA key is encrypted at rest with the encryption secret. The CA cert is public: devices download it from `GET /identity/ca-cert`. `ensureServingCert` then signs a leaf (fresh key, 397-day validity) and stores it as the served cert. The leaf uses the CA's own key type and hash, so a node made before P-384 keeps its P-256 CA and P-256 leaves until you replace the CA.
3. A **Let's Encrypt certificate**, from ACME DNS-01 through Duck DNS TXT records ([Let's Encrypt](./letsencrypt.md "letsencrypt")). DNS-01 is used because most home networks cannot accept inbound port 80.

**Which certificate a door sends.** Both doors send the CA leaf, or the self-signed fallback, by default. In the easy trust mode, a caller that asks for a name on the stored Let's Encrypt certificate, such as `alice.duckdns.org`, gets that certificate instead, while it has not run out ([door-certs.ts](door-certs.ts)). A browser on an IP address asks for no name, and a friend's node asks for `<hash>.idknet`, so both get the CA leaf. A renewed Let's Encrypt certificate reaches both running doors with no restart. The node asks Let's Encrypt for a P-384 key, because Node sends a certificate picked by name only when its key type matches the default's, and the CA leaf is always EC. An older certificate with an RSA key is renewed at the next check.

**Leaf SANs.** `ensureServingCert` puts these names in the leaf:

- `localhost` and `127.0.0.1`
- the host of the saved `nodeUrl` and of the `NODE_URL` setting
- `<hostname>.duckdns.org`, when Duck DNS is set up, and the admin name, when one is set
- the last detected public IP
- `IDK_CERT_EXTRA_SANS`, plus the host LAN IP that the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") reports (`IDK_SIDECAR_URL`). When an answer from the sidecar fails, the node keeps the last LAN IP it had
- `<hash>.idknet` and `*.<hash>.idknet`, so a device that resolves `.idknet` reaches each service under the same trusted leaf. The wildcard covers only this node's hash, never `*.idknet`.

**Re-signing while the node runs.** The node signs a new leaf when the current one is not signed by the CA, has fewer than 30 days left, misses a SAN, or has one the node no longer has, such as a Duck DNS name after you disconnect Duck DNS. It checks at boot, after each connectivity check (every 5 minutes), and as soon as you save an address or disconnect Duck DNS in Settings ([serving-cert-refresh.ts](serving-cert-refresh.ts)). Both running doors get the new leaf at once, with no restart. The doors close their idle connections, and the reply to a save closes its own, so a browser meets the new leaf on its next call. A browser that clicked past the warning accepted only the old leaf, so its calls then fail. Settings checks this after each save, and asks you to reload and accept the warning again ([Settings.tsx](../../../client/src/pages/Settings.tsx)). The name check that picks Let's Encrypt stays. The contact card carries the leaf's fingerprint for older friends' nodes, so the node then sends its card to friends. Friends' nodes that pin the CA see no change.

**Peer pinning.** A contact card carries `tls_ca`, the node's CA cert (PEM). The field is additive, so the card version does not change. Peers store it in `trusted_peers.tls_ca_cert_pem`. [pinned-fetch.ts](../net/pinned-fetch.ts) then trusts only that peer's CA for that one connection, and skips the hostname check. Each call asks for the peer's `<hash>.idknet` by name (TLS SNI), at the address in the card. Every leaf has that name, so this changes nothing today. It lets a door that also has a Let's Encrypt certificate send its personal-CA one to friends' nodes (see [No-install path](../../../../docs/work/public-certificate.md "work-public-certificate")). A peer with no `tls_ca` falls back to the older `tls_fingerprint` pin of the exact leaf, which breaks when the leaf changes. See [Upgrade to HTTPS peering](../../../../docs/MIGRATING_TO_HTTPS.md "migrating-to-https") for older nodes.

**TLS rules.** [policy.ts](policy.ts) holds the TLS rules: TLS 1.3 only on every door and on calls to a friend's node. Your node's calls to a friend's node offer only the hybrid `SecP384r1MLKEM1024`. The doors answer calls from friends' nodes and browsers. They accept only the two hybrids: `SecP384r1MLKEM1024` for friends' nodes and `X25519MLKEM768` for browsers. A certificate picked by name gets the door rules too. See [Security](../../../../docs/concerns/security.md "security").

**CA names.** Each new CA's name has the year and a short random code, such as "alice personal CA 2026 a1b2". It has a subject key ID, and each leaf it signs carries that ID as its authority key ID. Two CAs with the same name break the cross-signed path during a CA replacement. A CA never has a path length limit, for the same reason.

**The CA panel.** Settings shows the CA's key type, the date it was made, the date it runs out, and a download link (`GET /identity/ca`). A line warns when the key type is older than P-384, or when the CA runs out within a year. Home shows a small notice for the same warnings, with a link to Settings.

Set `GATEWAY_HTTPS_ENABLED=false` to run with HTTP only. Use this only for local tests.

</details>

<details>
<summary>Replacing the CA (planned)</summary>

You replace the personal CA in Settings, in two steps. You can replace it when its key type is old, when it runs out soon, or when its key leaked.

**Three roles.** The node keeps its CAs in the `node_cas` table, each with a role. At most one of each:

| Role     | What it does                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------- |
| current  | Signs the certificates of both doors. Your contact card carries it.                                      |
| next     | Made by "Prepare a new CA". You can download and install it, but nothing uses it yet. You can cancel it. |
| previous | The old CA, during the overlap. It signs only a cross-signed copy of the current CA.                     |

**The steps.**

1. **Prepare.** The node makes a P-384 CA with the role "next". You install it on your computers and phones. A device can trust both CAs at once, so this breaks nothing. Install the new CA on each browser you use before you switch. If you forget one, click past the warning once, sign in, and download it from Settings → Personal CA.
2. **Switch.** The current CA becomes "previous", and "next" becomes current. The node signs new door certificates with the new CA, swaps them into the running doors, and sends your new card to every friend (see [Address updates and gossip](../../../../docs/features/gossip.md "gossip")).
3. **Overlap.** The old CA signs a copy of the new CA, which runs out when the overlap ends. The public door sends its certificate with this cross-signed copy. A caller that trusts only the old CA follows the chain to the old CA. A caller that trusts the new CA stops at the new CA. The admin door sends the new chain only, so a browser or phone at home that misses the new CA shows it at once, while you are at home to fix it.
4. **End.** The node deletes the old CA key and the cross-signed copy. The public door then sends the new chain only.

The two CAs must have different names, or the chain checks fail. Each new CA has the year in its name.

The overlap lasts 30 days. You can end it early or extend it. An extension signs a new cross-signed copy, and it can not go past the old CA's own end date. The panel lists your friends and trusted devices, each with "has the new CA" or "not yet". A friend has it when they confirm your new card. A phone has it when it passes the test on the admin door. A phone whose app and road screen get Let's Encrypt shows "not needed" (see [Trusted devices](../device-rpc/README.md "trusted-devices")). When everyone has it, the panel and the dashboard offer to end the overlap. If you set up email, the node emails you 3 days before the end when anyone is still on "not yet".

A friend's node that is offline past the end can not reach your public door. But your node's sends go to the friend's own door, under the friend's CA, so your new card still reaches them when they come back.

</details>

<details>
<summary>Why it works this way</summary>

**A personal CA first, Let's Encrypt as an option.** The CA works on bare LAN IPs and needs no third party, so the node works with no central service. A PWA does not install, and `crypto.subtle` does not run, without a trusted certificate. So the LAN needs a trusted certificate before a phone can become a [trusted device](../device-rpc/README.md "trusted-devices").

**Pin the CA, not the leaf.** The CA is stable for about ten years, so a new leaf (new IP, renewal) does not break any peer. Only a CA compromise needs a new card for every peer. Short leaves limit the damage of a leaked leaf key, which is the key that is always in use.

**Scoped pinning.** A peer checks a leaf against one specific peer's CA, and only when it connects to that peer. Peers never put each other's CAs into an OS trust store.

**CA-leak blast radius.** A leaked CA lets an attacker in a network-MITM position impersonate that one node to its peers. It cannot forge any other name or node. Peer requests are also signed with the node's Ed25519 key, so a CA leak alone cannot forge authenticated content as the node. On the owner's own devices, a leaked CA is the usual risk of any installed root, limited to MITM on those devices. To recover, replace the CA and end the overlap at once. The CA key is encrypted with the encryption secret, so a database dump alone does not leak it.

**A cross-signed overlap, not a hard switch.** Friends' nodes and phones on the road learn about a new CA at different times. The cross-signed copy lets both CAs work on the public door at once, so nobody is cut off while the new card and the new CA reach them. Let's Encrypt moved browsers to its own root the same way. The owner sets the end, because only the owner knows when every computer and phone has the new CA.

**Transport encryption, not app-layer encryption.** Encryption at the application layer was rejected, because it breaks ActivityPub interop for services such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon").

</details>

## Tasks

- [x] Make a personal CA at first boot, and let devices download its certificate
  - [x] Make and sign with the CA, and sign a leaf for a set of names and addresses ([custom-ca.ts](custom-ca.ts))
  - [x] Make the CA once at boot, keep its key encrypted at rest, and serve it at `GET /identity/ca-cert` ([service.ts](../identity/service.ts))
- [x] Serve a leaf signed by the personal CA, with the node's addresses in it
  - [x] Sign the leaf at boot, and sign it again when it is not from the CA, runs out soon, or misses a name ([service.ts](../identity/service.ts))
  - [x] Put the host's LAN address in the leaf, from the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") ([sidecar-lan-ip.ts](../net/sidecar-lan-ip.ts))
- [x] Pin each peer's personal CA from the contact card, with a fallback to the leaf fingerprint ([pinned-fetch.ts](../net/pinned-fetch.ts))
- [x] Ask for the friend's `<hash>.idknet` by name (TLS `servername`) on each call to a friend's node, at the same address, so the friend's door can send its personal-CA certificate when it also has a Let's Encrypt one (see [No-install path](../../../../docs/work/public-certificate.md "work-public-certificate"))
- [x] Put the node's own `<hash>.idknet` and `*.<hash>.idknet` names in the leaf ([service.ts](../identity/service.ts))
- [/] Re-sign the leaf while the node runs, not only at boot, so a phone keeps trusting it after an IP change
  - [x] Check on a schedule whether the leaf misses an address or runs out soon, and sign a new one ([serving-cert-refresh.ts](serving-cert-refresh.ts), after each connectivity check)
  - [x] Re-sign the leaf as soon as you save a new address in Settings, not only on the schedule
  - [x] Drop names the node no longer has, such as the Duck DNS names after you disconnect Duck DNS. Today the node re-signs only when the leaf misses a name, so an old name stays in it
  - [x] Swap the new leaf into the running doors without a restart, and keep the name check that picks Let's Encrypt ([door-certs.ts](door-certs.ts))
  - [ ] Keep leaves short (weeks, not 397 days) once the scheduled re-sign works
- [x] Show the CA in Settings, and make new CAs with P-384
  - [x] Keep the node's CAs in a table with a role, and move the `custom_ca_*` columns into it, so an existing node keeps its CA
  - [x] Make new CAs and the leaves they sign with P-384, and sign with the curve and hash of the issuer's key, not a fixed P-256 and SHA-256
  - [x] Give each new CA its own name, with the year in it, and a subject key ID, and put the authority key ID in each leaf. Two CAs with the same name break the cross-signed path. Never give a CA a path length limit, because it breaks the cross-signed path too
  - [x] Show the CA's key type, start date, and end date in Settings
  - [x] Warn in Settings and on the dashboard when the key type is older than P-384, or the CA runs out within a year
  - [x] In the easy mode, show a device as "not needed" only when its app and its road screen get Let's Encrypt, because a door sends the CA leaf to an IP address in every mode
- [x] Replace the CA in two steps, with an overlap for the old one
  - [x] Prepare a next CA, offer its download, and let the owner cancel it ([CaPanel.tsx](../../../client/src/pages/CaPanel.tsx))
  - [x] Switch: sign new leaves with the new CA, swap them into the running doors, and send the new card to every friend ([routes.ts](../identity/routes.ts))
  - [x] Sign a cross-signed copy of the new CA with the old one, and send it on the public door only ([custom-ca.ts](custom-ca.ts), [door-certs.ts](door-certs.ts))
  - [x] End the overlap on its date, or at once from Settings: delete the old key and the cross-signed copy ([ca-overlap.ts](ca-overlap.ts))
  - [x] Extend the overlap with a new cross-signed copy, no later than the old CA's own end date
  - [x] Offer the new CA on the road screen, to trusted devices only, so a phone that does not trust the admin door's new certificate yet can install it ([DeviceView.tsx](../../../client/src/pages/DeviceView.tsx))
  - [x] Test the road-screen download on an iPhone or iPad, which installs a CA only as a profile, and change the steps if needed (tested on iPadOS 26.5: iOS offers the file as a profile)
  - [x] List friends and trusted devices with "has the new CA" or "not yet", and offer to end the overlap when everyone has it ([ca-status.ts](../identity/ca-status.ts))
  - [x] Email the owner 3 days before the end when anyone is still on "not yet", once for each end date ([ca-reminder.ts](../identity/ca-reminder.ts))
  - [x] Test over real TLS ([ca-overlap.test.ts](ca-overlap.test.ts)): during the overlap a caller with either CA, or both, connects to the public door, after the end only the new CA works, and the admin door never accepts the old CA. Check only that the call connects or fails, because the client does not report the path it checked
- [>] Pin the resolved address against DNS rebinding on the peer connection path
