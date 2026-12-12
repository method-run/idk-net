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
◐ 80% (12/15) · 1 deferred
<!-- idk-plans:progress:end -->

Your node encrypts its traffic with HTTPS. On first start, the node makes its own certificate authority, a personal CA. The personal CA signs the certificate that the node serves. You install the personal CA one time on each of your devices. After that, your browser trusts your node with no warnings, also when your address changes.

Your friends' nodes do not install your personal CA. Each friend's node keeps a copy of it from your contact card and uses it only to check your node.

If you prefer a public certificate, you can use [Let's Encrypt](./letsencrypt.md "letsencrypt") instead. It needs Duck DNS. It is optional, and the node works fully without it.

<!-- idk-plans:children:start (generated) -->
- [Let's Encrypt](./letsencrypt.md "letsencrypt"): An optional public certificate for the admin door, for a node with a Duck DNS name. The node proves the name with a DNS record. ● 100% (6/6)
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

**Three kinds of certificate.** The node can serve:

1. A **self-signed certificate**. [Identity](../identity/README.md "identity") makes it at first boot ([service.ts](../identity/service.ts), [tls-cert.ts](../crypto/tls-cert.ts)): ECDSA P-256, 5-year validity, common name = hash domain, and no subject alternative names. It is the fallback when no CA-signed leaf exists.
2. A **CA-signed leaf**. `ensureCustomCa` mints the personal CA one time (ECDSA P-256, 10-year validity, [custom-ca.ts](custom-ca.ts)). The CA key is encrypted at rest with the encryption secret. The CA cert is public: devices download it from `GET /identity/ca-cert`. `ensureServingCert` then signs a leaf (fresh P-256 key, 397-day validity) and stores it as the served cert.
3. A **Let's Encrypt certificate**, from ACME DNS-01 through Duck DNS TXT records ([Let's Encrypt](./letsencrypt.md "letsencrypt")). DNS-01 is used because most home networks cannot accept inbound port 80.

The priority is Let's Encrypt, then CA leaf, then self-signed. The peer listener (8443) serves the CA leaf, or the self-signed fallback. The admin listener (8444) serves a stored, unexpired Let's Encrypt cert when there is one. Otherwise it serves the same cert as the peer listener.

**Leaf SANs.** `ensureServingCert` puts these names in the leaf:

- `localhost` and `127.0.0.1`
- the host of the saved `nodeUrl` and of the `NODE_URL` setting
- `<hostname>.duckdns.org`, when Duck DNS is set up
- the last detected public IP
- `IDK_CERT_EXTRA_SANS`, plus the host LAN IP that the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") reports (`IDK_SIDECAR_URL`)
- `<hash>.idknet` and `*.<hash>.idknet`, so a device that resolves `.idknet` reaches each service under the same trusted leaf. The wildcard covers only this node's hash, never `*.idknet`.

The leaf is re-signed at boot when it is not signed by the CA, has fewer than 30 days left, or is missing a SAN. Nothing re-signs it while the node runs.

**Peer pinning.** A contact card carries `tls_ca`, the node's CA cert (PEM). The field is additive, so the card version does not change. Peers store it in `trusted_peers.tls_ca_cert_pem`. [pinned-fetch.ts](../net/pinned-fetch.ts) then trusts only that peer's CA for that one connection, and skips the hostname check. A peer with no `tls_ca` falls back to the older `tls_fingerprint` pin of the exact leaf, which breaks when the leaf changes. See [Upgrade to HTTPS peering](../../../../docs/MIGRATING_TO_HTTPS.md "migrating-to-https") for older nodes.

**TLS rules.** [policy.ts](policy.ts) holds the TLS rules: TLS 1.3 only on every door and on calls to a friend's node. Your node's calls to a friend's node offer only the hybrid `SecP384r1MLKEM1024`. The doors answer calls from friends' nodes and browsers. They offer the hybrids first, and keep classical ones as a fallback for browsers. A certificate swap with `setSecureContext` passes the door rules again, because it replaces every TLS option. See [Security](../../../../docs/concerns/security.md "security").

Set `GATEWAY_HTTPS_ENABLED=false` to run with HTTP only. Use this only for local tests.

</details>

<details>
<summary>Why it works this way</summary>

**A personal CA first, Let's Encrypt as an option.** The CA works on bare LAN IPs and needs no third party, so the node works with no central service. A PWA does not install, and `crypto.subtle` does not run, without a trusted certificate. So the LAN needs a trusted certificate before a phone can become a [trusted device](../device-rpc/README.md "trusted-devices").

**Pin the CA, not the leaf.** The CA is stable for about ten years, so a new leaf (new IP, renewal) does not break any peer. Only a CA compromise needs a new card for every peer. Short leaves limit the damage of a leaked leaf key, which is the key that is always in use.

**Scoped pinning.** A peer checks a leaf against one specific peer's CA, and only when it connects to that peer. Peers never put each other's CAs into an OS trust store.

**CA-leak blast radius.** A leaked CA lets an attacker in a network-MITM position impersonate that one node to its peers. It cannot forge any other name or node. Peer requests are also signed with the node's Ed25519 key, so a CA leak alone cannot forge authenticated content as the node. On the owner's own devices, a leaked CA is the usual risk of any installed root, limited to MITM on those devices. To recover, mint a new CA and send the new card to peers. The CA key is encrypted with the encryption secret, so a database dump alone does not leak it.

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
- [x] Put the node's own `<hash>.idknet` and `*.<hash>.idknet` names in the leaf ([service.ts](../identity/service.ts))
- [ ] Re-sign the leaf while the node runs, not only at boot, so a phone keeps trusting it after an IP change
  - [ ] Check on a schedule whether the leaf misses an address or runs out soon, and sign a new one
  - [ ] Swap the new leaf into the running doors without a restart, as the Let's Encrypt renewal does
  - [ ] Keep leaves short (weeks, not 397 days) once the scheduled re-sign works
- [>] Pin the resolved address against DNS rebinding on the peer connection path
