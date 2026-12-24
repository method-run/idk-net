---
id: identity
title: Identity
summary: >-
  Gives your node its own key pairs, its name on the network, and its node code. It also
  builds and signs the contact card that friends' nodes fetch.
parent: gateway
parents:
  concern: security.peer-auth
kind: module
code:
  - gateway/server/src/identity/
aliases: [node identity, key pair, nickname, public endpoint, node code, code text]
tags: [system/gateway/identity, concern/security/peer-auth/identity]
---

# Identity

Your node creates its identity the first time it starts. The identity is two key pairs: Ed25519 and the post-quantum ML-DSA-87. Each has a public key that everyone can see, and a private key that only your node knows. Your node signs every request to a friend with both private keys. Your friends check both signatures with your public keys.

The identity also has a nickname, which is a label for people, and a public endpoint, which is the address where friends reach your node. The node puts these values in your [contact card](../crypto/README.md "crypto"). The node code, a hash of the two public keys, goes with your address and nickname in the code text that you give to a friend. When your address changes, the node sends the new card to all of your trusted friends.

If you lose the identity, friends cannot recognize your node again. See [Backup and restore](../../../../docs/features/backup-restore.md "backup-restore") for how to keep a copy.

```mermaid
flowchart TD
  identity[Identity] --> backup_restore[Backup and restore]
  identity -->|signs requests for| proxy[Proxy]
  identity -->|sends card updates via| peer_rpc[Peer RPC]
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Backup and restore](../../../../docs/features/backup-restore.md "backup-restore") · [Proxy](../proxy/README.md "proxy") · [Peer RPC](../peer-rpc/README.md "peer-rpc")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Backup and restore](../../../../docs/features/backup-restore.md "backup-restore"): You will save an encrypted backup of your node's identity and friends list. You will restore it on a new device and keep your identity and friendships.
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

**First boot.** [`ensureIdentity`](service.ts) runs at every start. When no row exists in `node_identity`, it:

1. Generates an Ed25519 key pair (see [Crypto](../crypto/README.md "crypto") for the key format).
2. Computes the hash domain from the public key (see [Crypto](../crypto/README.md "crypto")).
3. Encrypts the private key at rest with AES-256-GCM, keyed from the encryption secret (see [Security](../../../../docs/concerns/security.md "security") for the secret roles).
4. Stores the row with the default nickname `my-node`.

It then makes the post-quantum half once, when the row has no ML-DSA-87 key: an ML-DSA-87 key pair, and the node CA with its leaf for `node.<hash>.idknet` ([node-ca.ts](../tls/node-ca.ts)). A node whose leaf holds another name gets a new leaf from the same node CA at boot. The three private keys are encrypted the same way, in this same row. A node made before this gets them at its next start, with the same Ed25519 key and hash domain.

It then backfills a self-signed TLS certificate (ECDSA P-256, 5-year validity, common name = hash domain) when none exists, and makes the personal CA (`ensureCustomCa`) when none exists. The TLS key is encrypted the same way, in this same row. The CA key is encrypted the same way, in the `node_cas` table. Which certificate the node serves, and how the CA signs it, is on the [TLS certificates](../tls/README.md "tls") page.

**Signing.** `signRequest(method, path, body)` decrypts both private keys on each call and returns the `X-IDK-Signature`, `X-IDK-PublicKey`, and `X-IDK-Signature-PQ` headers. `getSignedCard()` signs the current card with both keys, with the time of the call as `issued_at`. The signature format is on the [Crypto](../crypto/README.md "crypto") page. The [Proxy](../proxy/README.md "proxy"), [Trust store](../trust-store/README.md "trust-store") and the card broadcast use it.

**Public endpoint.** `getIdentity()` builds the contact card, the node code, and the code text. It picks the one endpoint in this order:

1. The endpoint that the admin saved in Settings (`nodeUrl`).
2. `https://<hostname>.duckdns.org:<https port>`, when Duck DNS is set up.
3. The `NODE_URL` environment variable (default `https://localhost:8443`).

**Contact-card broadcast.** [`broadcastContactCard`](broadcast-card.ts) signs the current card and posts `{signedCard}` to `/peer-rpc/contact-card-update` on every peer whose status is `trusted`. Each pass signs the card again. The digest that says whether a friend has the current card is over the unsigned card, so it changes only when the card changes. Other peers do not learn the new address. It runs after the admin saves a new endpoint, and from the connectivity loop when the detected IP changes. It sends only to peers who do not have the current card, and a loop tries again until each one confirms it. The same loop sends the invite again to a friend whose door did not answer it (`invite_failed`), and fetches the card of a friend whose node did not give it (`card_pending`), then invites them. The invite and the card updates share one retry schedule, and a status change clears it (see [Address updates and gossip](../../../../docs/features/gossip.md "gossip")). The receiving side is on the [Peer RPC](../peer-rpc/README.md "peer-rpc") page.

**Routes** ([routes.ts](routes.ts)). All `/identity/*` routes need an owner session, except two open GETs:

| Route                                                                                         | Purpose                                                                                                                              |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /identity` (open)                                                                        | Nickname, public key, endpoint, contact card, node code, and code text. They are public.                                             |
| `GET /identity/ca-cert` (open)                                                                | Download the personal CA's public certificate as `idk-net-<hash>-<nickname>-ca.crt`, to install on a device one time. The name tells apart CAs from different nodes in a Downloads folder.                                   |
| `PUT /identity/nickname`                                                                      | Change the nickname.                                                                                                                 |
| `PUT /identity/node-url`                                                                      | Save the public endpoint (http or https only), then broadcast the card. It refuses a home-network address, because friends refuse a card with one. |
| `/identity/duckdns`, `/identity/connectivity`, `/identity/webhook`, `/identity/notifications` | Reachability settings. See [Network helpers](../net/README.md "net") and [Notifications](../notification/README.md "notifications"). |

On the peer listener, `GET /internal/identity` gives only the nickname, to services on the Docker network. It has the same caller check as the trust store's internal routes. The guestbook shows the name with it, also on the road.

**Other files in this folder.** The connectivity loop ([connectivity-loop.ts](connectivity-loop.ts)), the effective address ([effective-address.ts](effective-address.ts)) and the webhook tick ([webhook-tick.ts](webhook-tick.ts)) belong to [Network connectivity](../../../../docs/features/network-connectivity.md "network-connectivity"). Device enrollment routes are planned in this folder; see [Trusted devices](../device-rpc/README.md "trusted-devices"). The identity service also stores the encrypted Duck DNS token, the webhook URL, and the [Let's Encrypt](../tls/letsencrypt.md "letsencrypt") keys, with the same at-rest encryption.

</details>

<details>
<summary>Why it works this way</summary>

- The public keys are the real identity. The nickname is only a label, so a nickname change does not break trust. Friends identify you by node code and public key.
- The private keys never leave the database in clear text. An owner session can use the keys to sign, but it cannot read them (see [Security](../../../../docs/concerns/security.md "security")).
- The broadcast goes only to trusted friends. Invited, blocked and failed friends have not added you, so they must not learn your current address.

</details>

## Tasks

- [x] Let the owner change the nickname after setup ([routes.ts](routes.ts), `PUT /identity/nickname`)
- [x] Refuse to save a home-network public address, which friends refuse, and say why in Settings ([routes.ts](routes.ts), `PUT /identity/node-url`)
- [ ] Send a nickname change to peers (today it changes only the local card; peers see it at the next card broadcast)
- [ ] Split [service.ts](service.ts) into smaller modules (405 lines; review B1)
- [ ] Rotate the identity key without losing peers
  - [ ] Support more than one active key per identity (primary and backup)
  - [ ] Send a rotation announcement that the old key signs and that carries the new key
  - [ ] Accept both keys during a transition period
  - [ ] Let the owner retire the old key after all peers update
  - [ ] Show peers an "Alice rotated keys — verify?" prompt, with an out-of-band check option for high-security peers

<details>
<summary>Key rotation: design notes</summary>

Today there is no rotation. If a key is compromised, the owner must create a new identity and add all peers again by hand:

1. The owner creates a new identity.
2. The owner shares the new code with all friends out of band (QR code or message).
3. Each peer removes the old entry and adds the new one.

Problems that the rotation design must solve:

- Peers keep the old public key in their trust store.
- A rotation announcement signed by the old key is open to a race: an attacker who has the compromised key can rotate first.
- A transition period is necessary, when both keys are valid.

</details>
