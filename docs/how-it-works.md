---
id: how-it-works
title: How it works
summary: The story of how the pieces fit together, for a person who will run a node, not change the code.
parent: idk-net
kind: reference
order: 1
aliases: [in plain language, the big picture, architecture overview, how the pieces fit, How it works]
tags: [system/how-it-works]
---
# How it works

You own a small computer that sits at home, plugged into your router. It is yours. Not rented, not shared, not somebody's cloud.

That computer has a **name that nobody assigned to it**. When it first started, it made a pair of mathematical keys. One key is secret and never leaves the machine. The other key is public, and a short fingerprint of it becomes the computer's name, something like `a3f9c012.idknet`. Nobody registered that name, nobody can take it away, and nobody else can pretend to have it, because proving you own the name means proving you hold the secret key.

To become friends with someone, you swap **contact cards**. A card is a small block of text with your name, your public key, and your address on the internet. You can hand it over as a QR code in a pub. That swap is the entire friend request. There is no server that knows both of you, because there is no server.

After that, your computers talk to each other **directly**. Every message your computer sends is signed with its secret key. The friend's computer checks the signature against its list of accepted friends before it lets the message anywhere near an app. Someone who is not on the list cannot fake the signature. More important, they cannot even find your computer to try, because `.idknet` names do not exist in the public internet's address book.

That is the whole idea. Everything else is the machinery that makes it survive real home internet connections: routers that hide you and addresses that change.

## The big rocks

Each row is one idea. The link goes to the page that owns it, with the mechanism and the reasons.

| Rock | One line | Page |
|---|---|---|
| **Identity** | An Ed25519 key pair, made at first boot. Your public key *is* your name. There is no account and no reset. | [Identity](../gateway/server/src/identity/README.md "identity") |
| **Contact cards** | Signed text that you hand out. The entire discovery mechanism. | [Crypto](../gateway/server/src/crypto/README.md "crypto") |
| **Trust store** | The list of people you have accepted, and the state of each friendship. The gateway consults it on every request. | [Trust store](../gateway/server/src/trust-store/README.md "trust-store") |
| **The gateway** | The single front door, with two listeners: HTTPS on 8443 for friends' nodes, and plain HTTP on 8080 for you on the LAN. Both serve the admin dashboard. | [Gateway](../gateway/README.md "gateway") |
| **The two proxies** | Outbound signs your requests and pins the friend's certificate. Inbound checks the friend's signature and stamps the request with who sent it. | [Proxy](../gateway/server/src/proxy/README.md "proxy") |
| **TLS certificates** | Your node makes its own certificate at first boot, and friends pin its fingerprint from your contact card. A personal certificate authority that your devices trust once is planned. | [TLS certificates](../gateway/server/src/tls/README.md "tls") |
| **Trusted devices** | Planned: your phone gets its own key and limited powers, so your owner password never travels with it. | [Trusted devices](../gateway/server/src/device-rpc/README.md "trusted-devices") |
| **Service registry** | Planned: apps become rows in a table, not routes in the code. Today the gateway has a fixed map with one app, the guestbook. | [Service registry](../gateway/server/src/services/README.md "service-registry") |
| **Reachability helpers** | Public IP detection, Duck DNS, UPnP, tunnels. Every one is optional, by principle. | [Network connectivity](./features/network-connectivity.md "network-connectivity") |
| **Owner access** | The current bet: make `.idknet` resolve on your own devices, at home and on the road, so every hosted app works at its real name. | [Owner access](./features/owner-access.md "owner-access") |

## Where the sharp edges are

**Your identity is not recoverable.** Delete the node's data and you are a different person to every friend you had. Encrypted backup is designed and not built; see [Backup and restore](./features/backup-restore.md "backup-restore").

**Two ports, two audiences.** Port 8443 is HTTPS for friends' nodes and is the only one you forward on your router. Port 8080 is plain HTTP for you on the LAN and for old peers. Both ports serve the admin dashboard, so forwarding 8443 also exposes the login page to the internet. A separate LAN-only admin port is planned. Mixing these up is the most common confusion; see [Gateway](../gateway/README.md "gateway") and [Security](./concerns/security.md "security").

**Getting a home server reachable is most of the work.** Routers hide you, home addresses change, and some providers put you behind a shared address that no port forward can cross. The helpers exist for this, and [Cross-network setup](./CROSS_NETWORK_SETUP.md "cross-network-setup") walks two people through it.

<details>
<summary>Follow one request</summary>

Alice's guestbook wants to show Bob's entries.

1. Alice's guestbook container asks for `http://guestbook.<bob>.idknet/entries`. It knows nothing about keys or the internet.
2. Inside Alice's Docker network, [DNS](../dns/README.md "dns") answers every `.idknet` name with Alice's gateway, so the request lands on her [Proxy](../gateway/server/src/proxy/README.md "proxy").
3. The outbound proxy reads Bob's hash from the host name and looks him up in Alice's [Trust store](../gateway/server/src/trust-store/README.md "trust-store"). If Bob is not `trusted`, it stops here.
4. It signs the method, path, and body with Alice's key ([Crypto](../gateway/server/src/crypto/README.md "crypto")) and sends the request to Bob's address from his contact card, pinning the certificate fingerprint from that same card ([TLS certificates](../gateway/server/src/tls/README.md "tls")).
5. Bob's gateway receives it on port 8443. The inbound proxy checks the timestamp, the replay guard, and the signature, then looks the key up in Bob's trust store. Unknown or not trusted gets a 403.
6. It builds a fresh set of headers that name Alice as the caller, and forwards the request to Bob's guestbook on his internal network. The guestbook trusts those headers because only the gateway can set them.
7. The reply comes back the same way, byte for byte.

Nothing in that path touched a third party. See [Security](./concerns/security.md "security") for the three kinds of caller and what each may reach.

</details>

## What is being built now

The pieces above let friends' nodes use each other's apps. The next step is letting *you* use your own hosted apps at their real `.idknet` name from your laptop and phone, which is [Owner access](./features/owner-access.md "owner-access"). A phone app with its own device key is planned alongside it; see [Mobile app (PWA)](./features/mobile-pwa.md "mobile-pwa"). After that comes hosting a real federated social app and letting two friends' instances follow each other, which is [Federated apps (Mastodon-style social)](./features/mastodon.md "mastodon"). Run `npm run docs:tree` at the repo root to see progress.
