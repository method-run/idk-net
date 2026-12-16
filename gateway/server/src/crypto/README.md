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
aliases: [contact card, hash domain, node code, code text, request signature, signing, replay guard, at-rest encryption]
tags: [system/gateway/crypto, concern/security/peer-auth/crypto]
---

# Crypto

<!-- idk-plans:progress:start (generated) -->
◐ 92% (12/13) · 2 deferred · 1 dropped
<!-- idk-plans:progress:end -->

This module holds the small, tested functions that the rest of the gateway trusts. They make keys, sign requests, check signatures, and encrypt secrets. Other modules call these functions. They do not do their own cryptography.

Three ideas start here. The **hash domain** is your node's name on the network: a short code that comes from your Ed25519 public key, such as `a1b2c3d4.idknet`. The **node code** is a hash of your node's two public keys, which you give to a friend in a QR code or a message. The **contact card** is the signed file that a friend's node fetches with your node code, so that it can find and trust your node.

<details>
<summary>How it works</summary>

### Keys

A node has two key pairs, and it signs with both.

- **Ed25519.** [keys.ts](keys.ts) makes Ed25519 key pairs with `@noble/ed25519`. A public key is written as `ed25519:<base64>` (32 bytes). The private key is 64 bytes: the 32-byte seed followed by the public key. `parsePublicKey` rejects a missing prefix, bad base64, and a wrong length.
- **ML-DSA-87.** [node-code.ts](node-code.ts) makes ML-DSA-87 key pairs with Node's own `crypto`, which has ML-DSA from Node 24. A public key is written as `mldsa87:<base64 SubjectPublicKeyInfo>`. `parseMldsaPublicKey` rejects a missing prefix and a key of another type. The private key is PKCS#8, and [Identity](../identity/README.md "identity") keeps it encrypted at rest.

The prefix names the algorithm, so each key says what it is.

### Hash domain

[hash-domain.ts](hash-domain.ts): `hash_domain = first 8 hex chars of SHA-256(Ed25519 public key bytes)`. It does not come from the node code. The node's name on the network is `<hash_domain>.idknet`, and a service on it is `<service>.<hash_domain>.idknet`. Eight hex chars give about 4 billion values, which is enough for a personal network. Nicknames (petnames) are only for the UI; routing and lookups use the hash domain and the public key.

### Node code and code text

[node-code.ts](node-code.ts). The node code binds the node's two public keys:

```
node code = base64url(SHA-384("idk-net node code v1\0" || Ed25519 public key (32 bytes) || ML-DSA-87 SubjectPublicKeyInfo))
```

It is 48 bytes, written as 64 base64url characters. The label keeps it apart from any other hash of the same keys. The node code is public, and it does not expire.

The code text is what the QR code shows and what you send to a friend far away:

```
IDK4:<node code>;<address>;<URI-encoded nickname>
```

`formatCodeText` writes it. `parseCodeText` finds the `IDK4:` part inside a longer text, such as a whole pasted message, and returns null when there is none or when the address is not a URL. The share message is `Add me on idk-net: <code text>`.

### Contact card

[contact-card.ts](contact-card.ts). A contact card is version 4. Its fields:

| Field              | Purpose                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`          | Always 4. Versions 2 and 3 are refused.                                                                                                      |
| `nickname`         | Name shown in the UI.                                                                                                                        |
| `public_key`       | The Ed25519 key (`ed25519:`).                                                                                                                |
| `mldsa_public_key` | The ML-DSA-87 key (`mldsa87:`).                                                                                                              |
| `hash_domain`      | Must equal the value derived from `public_key`. Used for `.idknet` routing.                                                                  |
| `endpoints`        | Where to reach the node. Every consumer uses `endpoints[0]` (`primaryEndpoint`).                                                             |
| `tls_ca`           | The personal CA (P-384, PEM). The browsers on your own devices trust it. Friends' nodes do not use it.                                       |
| `node_ca`          | The node CA (ML-DSA-87, PEM). Friends' nodes pin it for every call to your door. See [TLS certificates](../tls/README.md "tls").             |

A card travels between nodes as a signed card:

```json
{
  "version": 4,
  "payload": "<JSON text of the card fields plus issued_at>",
  "sig_ed25519": "<base64>",
  "sig_mldsa87": "<base64>"
}
```

`payload` is the exact JSON text that the node signed, so the receiver checks the same bytes. Both signatures are over `"idk-net card v4\n" + payload`. The label keeps card signatures apart from request signatures made with the same keys. `issued_at` lets a node refuse an older card. A card with an ML-DSA-87 key and signature is about 21 KB, so it does not fit in a QR code.

`signCard` signs a card with both keys. `openSignedCard` checks a signed card that arrives:

- The version is 4, and the three fields are present. A payload over 64 KB is refused before parsing.
- The payload is JSON, the fields pass `validateContactCard`, and `issued_at` is a date.
- When the caller gives the node code that the owner scanned, the hash of the card's two keys equals it.
- Both signatures are valid.

`validateContactCard` collects all errors (it does not stop at the first one). It checks:

- The version is 4, and the required fields have the right types and formats. Both public keys parse.
- `hash_domain` derives from `public_key`. Without this check, a hostile card could carry the hash domain of a friend and take its place in routing and lookups.
- Each endpoint has no control characters (checked before URL parsing, because the URL parser silently strips them and would let log-injection text through).
- Each endpoint is `http:` or `https:` and is not `localhost`, `*.local`, `*.internal`, or a private or reserved IP (IPv4, IPv6, IPv4-mapped IPv6, CGNAT `100.64/10`). This stops SSRF. The IP rules are in `net/ip-classify.ts` (see [Network helpers](../net/README.md "net")).
- `tls_ca` and `node_ca` are PEM certificates.

The [Identity](../identity/README.md "identity") module builds and signs your card. The [Trust store](../trust-store/README.md "trust-store") and [Peer RPC](../peer-rpc/README.md "peer-rpc") modules check cards that arrive.

### Request signatures

[signing.ts](signing.ts) and [hash.ts](hash.ts). The signed payload is:

```
<unix seconds>:<METHOD>:<path>:<sha256 hex of body>
```

An empty or missing body hashes as the empty string. The node signs the payload with both keys, and adds three headers:

```
X-IDK-Signature: <unix seconds>:<base64 Ed25519 signature>
X-IDK-PublicKey: ed25519:<base64 public key>
X-IDK-Signature-PQ: <unix seconds>:<base64 ML-DSA-87 signature>
```

Both signatures are over the same string, with the same timestamp. The ML-DSA-87 signature is about 6.2 KB in base64, which fits Node's 16 KB limit for headers.

The body hash stops a man in the middle from changing the body while the signature stays valid. The method and path stop a signature from being reused on another endpoint.

### Verification

[verification.ts](verification.ts) `verifyNodeRequest` checks a request from a node. Every door route that a friend's node calls uses it. It runs these checks in order. Each failure returns `valid: false` with a reason:

1. `X-IDK-Signature-PQ` is present, and there is an ML-DSA-87 key to check it with (`missing_header`). The header is `<timestamp>:<base64>`, and the timestamp is digits only (`invalid_format`).
2. The replay guard reserves the ML-DSA-87 signature. If it was seen before: `replayed`.
3. `verifySignature` checks the Ed25519 signature: both headers are present (`missing_header`), the header is `<timestamp>:<base64>` with a digits-only timestamp (`invalid_format`), the public key parses (`unknown_key_format`), the timestamp is at most 5 minutes old (`timestamp_expired`) and at most 60 seconds in the future (`timestamp_future`), and the signature is 64 bytes and verifies over the payload (`signature_invalid`).
4. Both headers have the same timestamp (`invalid_format`).
5. The ML-DSA-87 signature verifies over the same payload (`signature_invalid`).

On any failure after step 2, the reservation is removed, so a bad request does not block a good one.

Neither function looks at the trust store. The caller gives the keys. For a friend, the ML-DSA-87 key comes from the stored card, so a key that the trust store does not have fails as unsigned (401). For an invite or a card update, the keys come from the card in the body. See [Owner authentication](../auth/README.md "owner-auth"), [Proxy](../proxy/README.md "proxy") and [Peer RPC](../peer-rpc/README.md "peer-rpc").

### Replay guard

[replay-guard.ts](replay-guard.ts) is an in-memory map. Each key is the timestamp and the SHA-256 of the decoded ML-DSA-87 signature bytes. Node signs ML-DSA-87 with fresh randomness, so two identical requests in the same second get two keys; the Ed25519 signature is deterministic, and would give one key and drop the second request. ML-DSA-87 is strongly unforgeable, so nobody can make a second valid signature from one they saw. The key uses the decoded bytes, not the header text, so the same signature written another way (for example, without base64 padding) is the same key. A unit test fails if Node starts to sign ML-DSA-87 the same way twice. `reserve()` is synchronous, so the check and the record are one step. Without this, many copies of one captured signature sent at the same time could all pass a separate "seen?" check. Entries older than the 5-minute window are swept at most once a minute. The cache is per process and is empty after a restart; the timestamp window limits what a restart allows.

### At-rest encryption

[encryption.ts](encryption.ts): AES-256-GCM with a random 12-byte IV and a 16-byte tag. The key comes from the encryption secret with scrypt and a fixed salt (`idk-net-identity-v1`). Decryption fails if the secret is wrong or the data changed. The gateway uses it for the identity key, the TLS key, the personal CA key, the Duck DNS token, the webhook URL and the SMTP password.

### TLS certificates

[tls-cert.ts](tls-cert.ts) makes a self-signed ECDSA P-256 certificate and computes a certificate's SHA-256 fingerprint (lowercase hex, no colons). Calls to a friend's node pin the friend's node CA, not a fingerprint. See the [TLS certificates](../tls/README.md "tls") page.

</details>

## Tasks

- [>] Bind each signature to its audience (the target node) in the signed payload (review A3). Needs a coordinated wire change; folded into the [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon") M4.1 nonce change.
- [>] Use a per-node salt for at-rest key derivation ([encryption.ts](encryption.ts) still uses a fixed salt)
- [x] Sign as a node with Ed25519 and ML-DSA-87 together (the design is on [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend") and [Security](../../../../docs/concerns/security.md "security"))
  - [x] Make an ML-DSA-87 node key beside the Ed25519 key, with its own key prefix, and keep its private key encrypted at rest ([node-code.ts](node-code.ts), [Identity](../identity/README.md "identity"))
  - [x] Make the node code: SHA-384 over a fixed label, the Ed25519 public key, and the ML-DSA-87 public key, written as 64 base64url characters ([node-code.ts](node-code.ts))
  - [x] Write and read the code text `IDK4:<node code>;<address>;<nickname>`, and find it inside a longer message
    - [x] Write the code text, and find and read it inside a longer message ([node-code.ts](node-code.ts))
    - [x] Apply the endpoint rules to the address in the code text, before the node fetches the card from it
  - [x] Contact card version 4: `{payload, sig_ed25519, sig_mldsa87}`, where `payload` is the exact JSON text that the node signed ([contact-card.ts](contact-card.ts))
    - [x] Put the nickname, both public keys, the addresses, `tls_ca`, `node_ca`, and `issued_at` in the payload
    - [x] Check both signatures over the payload text, and check that the two public keys hash to the expected node code
    - [x] Refuse a card update that does not have a higher `issued_at` than the stored card
    - [-] Make `hash_domain` the first 8 hex characters of the node code (`hash_domain` stays tied to the Ed25519 key; the node code binds both keys)
    - [x] Remove versions 2 and 3
  - [x] Add the `X-IDK-Signature-PQ` header: the ML-DSA-87 signature over the same string as `X-IDK-Signature`. It is about 6.2 KB in base64, which fits Node's 16 KB limit for headers ([signing.ts](signing.ts))
  - [x] Need both signatures on every door route that a friend's node calls, and refuse a request that has only one (`verifyNodeRequest` in [verification.ts](verification.ts))
  - [x] Remove `verifyPinnedFingerprint` from [tls-cert.ts](tls-cert.ts), which nothing calls now
- [x] Key the replay guard on the ML-DSA-87 signature bytes, so two identical requests in one second both pass, and a re-encoded header does not ([verification.ts](verification.ts))
- [ ] Decide whether to make `hash_domain` longer than 8 hex characters
