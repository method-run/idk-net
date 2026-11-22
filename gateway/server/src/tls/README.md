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
○ 0% (0/12) · 1 deferred
<!-- idk-plans:progress:end -->

**Partly built.** On this branch the node serves a self-signed certificate and peers pin its fingerprint. The personal certificate authority, Let's Encrypt, and the `.idknet` names are built on the `feature/mastodon` branch and are planned here.

Your node encrypts its traffic with HTTPS. On this branch, the node makes one self-signed certificate at first boot and serves it on the peer listener (8443). Your friends' nodes learn its fingerprint from your contact card and accept only that exact certificate. Your own browser shows a warning for a self-signed certificate.

The plan adds a personal certificate authority (a personal CA). On first start, the node makes its own CA, and the CA signs the certificate that the node serves. You install the personal CA one time on each of your devices. After that, your browser trusts your node with no warnings, also when your address changes.

Your friends' nodes will not install your personal CA. Each friend's node will keep a copy of it from your contact card and use it only to check your node.

If you prefer a public certificate, you can use [Let's Encrypt](./letsencrypt.md "letsencrypt") instead. It needs Duck DNS. It is optional, and the node works fully without it.

<!-- idk-plans:children:start (generated) -->
- [Let's Encrypt](./letsencrypt.md "letsencrypt"): An optional public certificate for the admin door, for a node with a Duck DNS name. The node proves the name with a DNS record. ○ 0% (0/5)
<!-- idk-plans:children:end -->

<details>
<summary>How it will work</summary>

**Three kinds of certificate.** The node can serve:

1. A **self-signed certificate** (built). [Identity](../identity/README.md "identity") makes it at first boot ([service.ts](../identity/service.ts), [tls-cert.ts](../crypto/tls-cert.ts)): ECDSA P-256, 5-year validity, common name = hash domain, and no subject alternative names. The private key is encrypted at rest with the encryption secret. On this branch it is the only certificate. In the plan it is the fallback only.
2. A **CA-signed leaf** (planned). `ensureCustomCa` mints the personal CA one time (ECDSA P-256, 10-year validity, `tls/custom-ca.ts`). The CA key is encrypted at rest with the encryption secret. The CA cert is public: devices download it from `GET /identity/ca-cert`. `ensureServingCert` then signs a leaf (fresh P-256 key, 397-day validity) and stores it as the served cert.
3. A **Let's Encrypt certificate** (planned), from ACME DNS-01 through Duck DNS TXT records (`tls/letsencrypt.ts`, `net/duckdns-txt.ts`). DNS-01 is used because most home networks cannot accept inbound port 80.

The intended priority is Let's Encrypt, then CA leaf, then self-signed. On this branch, [index.ts](../index.ts) serves the self-signed certificate on 8443 and plain HTTP on 8080. On the feature branch:

- The peer listener (8443) serves the CA leaf, or the self-signed fallback.
- The admin listener (8444) serves a stored, unexpired Let's Encrypt cert when there is one. Otherwise it serves the same cert as the peer listener.

**Leaf SANs** (planned). `ensureServingCert` puts these names in the leaf:

- `localhost` and `127.0.0.1`
- the host of the saved `nodeUrl` and of the `NODE_URL` setting
- `<hostname>.duckdns.org`, when Duck DNS is set up
- the last detected public IP
- `IDK_CERT_EXTRA_SANS`, plus the host LAN IP that the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") reports (`IDK_SIDECAR_URL`)
- `<hash>.idknet` and `*.<hash>.idknet`, so a device that resolves `.idknet` reaches each service under the same trusted leaf. The wildcard covers only this node's hash, never `*.idknet`.

The leaf is re-signed at boot when it is not signed by the CA, has fewer than 30 days left, or is missing a SAN. Nothing re-signs it while the node runs.

**Let's Encrypt renewal** (planned). `tls/renewal.ts` runs when `IDK_LETSENCRYPT_EMAIL` is set and Duck DNS is set up. It checks at boot and then each day. It renews when fewer than 30 days are left, and it swaps the admin listener's cert in place with `setSecureContext` (no restart). It records the last error for the dashboard. The ACME account key is kept, encrypted, so renewals reuse one account.

**Peer pinning.** On this branch, a v3 contact card carries `tls_fingerprint`, the SHA-256 hash of the node's self-signed certificate ([contact-card.ts](../crypto/contact-card.ts)). Peers store it in `trusted_peers.tls_fingerprint`. [pinned-fetch.ts](../net/pinned-fetch.ts) then accepts only that exact leaf for that one connection, and skips the hostname check. This pin breaks when the leaf changes, so a new certificate needs a new card. The plan adds `tls_ca`, the node's CA cert (PEM), to the card. This field is additive, so the card version does not change. Peers will store it in `trusted_peers.tls_ca_cert_pem` and trust only that peer's CA for that one connection. A peer with no `tls_ca` falls back to the `tls_fingerprint` pin. See [Upgrade to HTTPS peering](../../../../docs/MIGRATING_TO_HTTPS.md "migrating-to-https") for older nodes.

Set `GATEWAY_HTTPS_ENABLED=false` to run with HTTP only. Use this only for local tests.

</details>

<details>
<summary>Why it works this way</summary>

**A personal CA first, Let's Encrypt as an option.** The CA works on bare LAN IPs and needs no third party, so the node works with no central service. A PWA does not install, and `crypto.subtle` does not run, without a trusted certificate. So the LAN needs a trusted certificate before a phone can become a [trusted device](../device-rpc/README.md "trusted-devices").

**Pin the CA, not the leaf.** The CA is stable for about ten years, so a new leaf (new IP, renewal) does not break any peer. Only a CA compromise needs a new card for every peer. Short leaves limit the damage of a leaked leaf key, which is the key that is always in use. The leaf-fingerprint pin on this branch is the first step: it already removes the need for a public CA between peers.

**Scoped pinning.** A peer checks a leaf against one specific peer's CA, and only when it connects to that peer. Peers never put each other's CAs into an OS trust store.

**CA-leak blast radius.** A leaked CA lets an attacker in a network-MITM position impersonate that one node to its peers. It cannot forge any other name or node. Peer requests are also signed with the node's Ed25519 key, so a CA leak alone cannot forge authenticated content as the node. On the owner's own devices, a leaked CA is the usual risk of any installed root, limited to MITM on those devices. To recover, mint a new CA and send the new card to peers. The CA key is encrypted with the encryption secret, so a database dump alone does not leak it.

**Transport encryption, not app-layer encryption.** Encryption at the application layer was rejected, because it breaks ActivityPub interop for services such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon").

</details>

## Tasks

- [ ] Make a personal CA at first boot, and let devices download its certificate
  - [ ] Make and sign with the CA, and sign a leaf for a set of names and addresses
  - [ ] Make the CA once at boot, keep its key encrypted at rest, and serve it at `GET /identity/ca-cert`
- [ ] Serve a leaf signed by the personal CA, with the node's addresses in it
  - [ ] Sign the leaf at boot, and sign it again when it is not from the CA, runs out soon, or misses a name
  - [ ] Put the host's LAN address in the leaf, from the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar")
- [ ] Pin each peer's personal CA from the contact card, with a fallback to the leaf fingerprint ([pinned-fetch.ts](../net/pinned-fetch.ts))
- [ ] Put the node's own `<hash>.idknet` and `*.<hash>.idknet` names in the leaf ([service.ts](../identity/service.ts))
- [ ] Keep leaves short (weeks, not 397 days) and re-sign the leaf when the IP changes, not only at boot
- [>] Pin the resolved address against DNS rebinding on the peer connection path
