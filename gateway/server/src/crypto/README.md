---
id: crypto
title: Crypto
summary: >-
  Holds the cryptographic building blocks of your node. It signs and checks requests,
  defines the contact card, and encrypts secrets at rest.
parent: gateway
parents:
  concern: security.peer-auth
kind: module
code:
  - gateway/server/src/crypto/
aliases: [contact card, hash domain, request signature, signing, replay guard, at-rest encryption]
tags: [system/gateway/crypto, concern/security/peer-auth/crypto]
---

# Crypto

<!-- idk-plans:progress:start (generated) -->
· no tasks · 2 deferred
<!-- idk-plans:progress:end -->

This module holds the small, tested functions that the rest of the gateway trusts. They make keys, sign requests, check signatures, and encrypt secrets. Other modules call these functions. They do not do their own cryptography.

Two ideas start here. The **hash domain** is your node's name on the network: a short code that comes from your public key, such as `a1b2c3d4.idknet`. The **contact card** is the small file that you give to a friend so that their node can find and trust yours.

<details>
<summary>How it works</summary>

### Keys

[keys.ts](keys.ts) makes Ed25519 key pairs with `@noble/ed25519`. A public key is written as `ed25519:<base64>` (32 bytes). The prefix names the algorithm, so other algorithms can come later. The private key is 64 bytes: the 32-byte seed followed by the public key. `parsePublicKey` rejects a missing prefix, bad base64, and a wrong length.

### Hash domain

[hash-domain.ts](hash-domain.ts): `hash_domain = first 8 hex chars of SHA-256(public key bytes)`. The node's name on the network is `<hash_domain>.idknet`, and a service on it is `<service>.<hash_domain>.idknet`. Eight hex chars give about 4 billion values, which is enough for a personal network. Nicknames (petnames) are only for the UI; routing and lookups use the hash domain and the public key.

### Contact card

[contact-card.ts](contact-card.ts). A contact card is JSON:

```json
{
  "version": 3,
  "nickname": "alice.home",
  "public_key": "ed25519:ABC123...",
  "hash_domain": "a1b2c3d4",
  "endpoints": ["https://203.0.113.45:8443"],
  "tls_fingerprint": "…64 hex chars…",
  "tls_ca": "-----BEGIN CERTIFICATE-----…"
}
```

| Field             | Purpose                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `version`         | 3 when the node has a TLS fingerprint, else 2. Versions 2 and 3 are accepted.                                                          |
| `nickname`        | Name shown in the UI.                                                                                                                  |
| `public_key`      | Ed25519 identity. Checks the peer's signatures.                                                                                        |
| `hash_domain`     | Must equal the value derived from `public_key`. Used for `.idknet` routing.                                                            |
| `endpoints`       | Where to reach the node. Every consumer uses `endpoints[0]` (`primaryEndpoint`).                                                       |
| `tls_fingerprint` | v3 only: SHA-256 of the node's served TLS leaf, 64 lowercase hex.                                                                      |
| `tls_ca`          | Optional, any version: the node's personal CA cert (PEM). Peers pin this when present. See [TLS certificates](../tls/README.md "tls"). |

`validateContactCard` collects all errors (it does not stop at the first one). It checks:

- The version is supported and the required fields have the right types and formats.
- `hash_domain` derives from `public_key`. Without this check, a hostile card could carry the hash domain of a trusted peer and take its place in routing and lookups.
- Each endpoint has no control characters (checked before URL parsing, because the URL parser silently strips them and would let log-injection text through).
- Each endpoint is `http:` or `https:` and is not `localhost`, `*.local`, `*.internal`, or a private or reserved IP (IPv4, IPv6, IPv4-mapped IPv6, CGNAT `100.64/10`). This stops SSRF. The IP rules are in `net/ip-classify.ts` (see [Network helpers](../net/README.md "net")).
- v3 cards have a well-formed `tls_fingerprint`; a present `tls_ca` is a PEM certificate.

The [Identity](../identity/README.md "identity") module builds your card. The [Trust store](../trust-store/README.md "trust-store") and [Peer RPC](../peer-rpc/README.md "peer-rpc") modules check cards that arrive.

### Request signatures

[signing.ts](signing.ts) and [hash.ts](hash.ts). The signed payload is:

```
<unix seconds>:<METHOD>:<path>:<sha256 hex of body>
```

An empty or missing body hashes as the empty string. The sender adds two headers:

```
X-IDK-Signature: <unix seconds>:<base64 signature>
X-IDK-PublicKey: ed25519:<base64 public key>
```

The body hash stops a man in the middle from changing the body while the signature stays valid. The method and path stop a signature from being reused on another endpoint.

### Verification

[verification.ts](verification.ts) `verifySignature` runs these checks in order. Each failure returns `valid: false` with a reason:

1. Both headers are present (`missing_header`), and the signature header has a colon (`invalid_format`).
2. The public key parses (`unknown_key_format`).
3. The timestamp is at most 5 minutes old (`timestamp_expired`) and at most 60 seconds in the future (`timestamp_future`).
4. The replay guard reserves the signature header. If it was seen before: `replayed`.
5. The signature is 64 bytes and verifies over the payload (`signature_invalid`). On any failure after step 4, the reservation is removed, so a bad signature does not stay in the cache.

`verifySignature` does not look at the trust store. The caller does that (see [Owner authentication](../auth/README.md "owner-auth"), [Proxy](../proxy/README.md "proxy") and [Peer RPC](../peer-rpc/README.md "peer-rpc")).

### Replay guard

[replay-guard.ts](replay-guard.ts) is an in-memory map of `timestamp:signature` keys. `reserve()` is synchronous, so the check and the record are one step. Without this, many copies of one captured signature sent at the same time could all pass a separate "seen?" check. Entries older than the 5-minute window are swept at most once a minute. The cache is per process and is empty after a restart; the timestamp window limits what a restart allows.

### At-rest encryption

[encryption.ts](encryption.ts): AES-256-GCM with a random 12-byte IV and a 16-byte tag. The key comes from the encryption secret with scrypt and a fixed salt (`idk-net-identity-v1`). Decryption fails if the secret is wrong or the data changed. The gateway uses it for the identity key, the TLS key, the personal CA key, the Duck DNS token, the webhook URL and the SMTP password.

### TLS certificates

[tls-cert.ts](tls-cert.ts) makes a self-signed ECDSA P-256 certificate and computes a certificate's SHA-256 fingerprint (lowercase hex, no colons). `verifyPinnedFingerprint` compares a TLS socket's leaf certificate with an expected fingerprint. How pinning is used, CA first and fingerprint as the fallback, is on the [TLS certificates](../tls/README.md "tls") page.

</details>

## Tasks

- [>] Bind each signature to its audience (the target node) in the signed payload (review A3). Needs a coordinated wire change; folded into the [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon") M4.1 nonce change.
- [>] Use a per-node salt for at-rest key derivation ([encryption.ts](encryption.ts) still uses a fixed salt)
