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

To become friends with someone, you swap **contact cards**<sup>[?](./glossary.md#contact-card "glossary")</sup>. A card is a small block of text with your name, your public key, and your address on the internet. You can hand it over as a QR code in a pub. That swap is the entire friend request. There is no server that knows both of you, because there is no server.

After that, your computers talk to each other **directly**. Every message your computer sends is signed with its secret key. The friend's computer checks the signature against its list of accepted friends before it lets the message anywhere near an app. Someone who is not on the list cannot fake the signature. More important, they cannot even find your computer to try, because `.idknet` names do not exist in the public internet's address book.

That is the whole idea. Everything else is the machinery that makes it survive real home internet connections: routers that hide you, addresses that change, and phones that do not trust homemade certificates.

## Three pictures

These three drawings are for explaining idk-net to someone who will never read the code. The first shows who can reach what. The second shows why a person would want one. The third shows where a friend's post comes from, and what happens when it links to someone who is not your friend.

### Who can reach what

Every request, from anyone, arrives at the same front door: the gateway. The door decides what the caller may reach by *how they proved who they are*, not by where they are.

```mermaid
flowchart LR
  laptop[Your laptop, on your home wifi]
  phone[Your phone, anywhere]
  friend[A friend's node]
  stranger[Anyone else on the internet]
  subgraph node[Your node, at home]
    door[The gateway: the one front door]
    list[(Your friends list)]
    admin[Admin panel]
    apps[Your apps: guestbook, social, photos]
  end
  laptop -- "home-only door, then your password" --> door
  phone -- "a private tunnel only your phone holds the key to" --> door
  friend -- "request signed with the friend's key" --> door
  stranger -- "cannot find the name, cannot fake a signature" --x door
  door -- "is this key on the list?" --> list
  door -- "you, at home" --> admin
  door -- "you, from any device" --> apps
  door -- "a friend, only what the app shares" --> apps
```

There are three ways in, and three kinds of caller: you, a friend's node, and everyone else. At home you prove yourself with your password. Away from home, your phone first opens a private tunnel to your node, with a key only that phone holds, and then you see the same login page. Nobody without the tunnel key can reach your admin panel or your apps from outside. A friend's node proves itself by signing every request with its key, which the door checks against your friends list. Everyone else gets nothing, because they cannot sign as a friend and cannot even look up your name.

The pieces in this picture, and how far each one has come, are on [Owner access](./features/owner-access.md "owner-access").

### Why you would want one

Each house runs its own node. Friendship is between nodes, one pair at a time, and apps only talk along those friendships.

```mermaid
flowchart TB
  subgraph fh[Friend's house]
    fnode[Friend's node]
    fsocial[Friend's social app]
  end
  subgraph mh[My house]
    mnode[My node]
    msocial[My social app]
    mphotos[My photo app]
  end
  subgraph gh[Grandma's house]
    gnode[Grandma's node]
    gphotos[Grandma's photo app]
  end
  fsocial --- fnode
  msocial --- mnode
  mphotos --- mnode
  gphotos --- gnode
  fnode <-- "friends: swapped cards, every message signed" --> mnode
  mnode <-- "friends: swapped cards, every message signed" --> gnode
  fnode x-- "not friends: neither can see the other" --x gnode
```

Nothing sits in the middle. There is no company that holds the accounts, sees the traffic, or can close the service. My social app follows my friend's social app because our two nodes are friends, and the nodes carry every message. Grandma and my friend are not friends, so their nodes cannot see each other at all, and nothing I do changes that.

Social apps on two nodes following each other is [Federated apps (Mastodon-style social)](./features/mastodon.md "mastodon"). Backups spread across friends' houses are not part of the plan. The plan is one encrypted file that you keep yourself; see [Backup and restore](./features/backup-restore.md "backup-restore").

### Where a friend's post comes from

Your phone talks to one node, your own. Everything you read from friends arrives through it.

```mermaid
flowchart LR
  phone[Your phone]
  subgraph me[Your node]
    mapp[Your social app]
  end
  subgraph bob[Bob's node]
    bapp[Bob's social app]
  end
  subgraph carol[Carol's node]
    cpic[Carol's picture]
  end
  phone -- "1. the only node your phone proves itself to" --> me
  me <-- "friends: cards swapped, every message signed" --> bob
  bob <-- "friends" --> carol
  me x-- "not friends" --x carol
  bapp -- "2. Bob's post and its picture are copied in" --> mapp
  phone -- "3. a link in the post goes to your node first" --> me
  me -- "4. your node asks as itself: refused, not friends" --x carol
```

1. **Your phone proves itself to your node, and to nothing else.** It holds one key, and only your node knows it. A friend's node never meets your phone. It meets your node, which signs on your behalf.
2. **Social apps copy posts in.** When Bob's app sends a post to yours, your app stores the text and downloads the picture, node to node, under the two nodes' friendship. You read them from your own node. This is how most federated apps work: text is always copied, and pictures are copied for a while or fetched through your own server on demand. The storage cost is the app's retention setting, not idk-net's.
3. **A link goes to your node first.** Every `.idknet` name<sup>[?](./glossary.md#idknet-name "glossary")</sup> points at your own node, at home and on the road. Your node finds the friend who owns the name, signs the request, and fetches the page for you. Video and large pictures that an app does not copy take the same path.
4. **A node that is not your friend refuses your node.** Carol is Bob's friend, not yours, so her node turns your node away. Today that is a bare error. The plan is a clear "not your friend" message that names the node and, when Carol allows it, lets you ask her through Bob. How far a person can be found is a setting on their own card; see [Address updates and gossip](./features/gossip.md "gossip").

## The big rocks

Each row is one idea. The link goes to the page that owns it, with the mechanism and the reasons.

| Rock | One line | Page |
|---|---|---|
| **Identity** | An Ed25519 key pair, made at first boot. Your public key *is* your name. There is no account and no reset. | [Identity](../gateway/server/src/identity/README.md "identity") |
| **Contact cards** | Signed text that you hand out. The entire discovery mechanism. | [Crypto](../gateway/server/src/crypto/README.md "crypto") |
| **Trust store** | The list of people you have accepted, and the state of each friendship. The gateway consults it on every request. | [Trust store](../gateway/server/src/trust-store/README.md "trust-store") |
| **The gateway** | The single front door, with a door for friends' nodes on 8443 and a door for you on 8444, which you never forward. In the easy mode, D16, D18, and D19 on Owner access add a public apps door for your apps and the road screen, for your trusted devices only. | [Gateway](../gateway/README.md "gateway") |
| **The two proxies** | Outbound signs your requests and pins the friend's certificate. Inbound checks the friend's signature and stamps the request with who sent it. | [Proxy](../gateway/server/src/proxy/README.md "proxy") |
| **TLS certificates** | Your node makes its own certificate at first boot, and friends pin its fingerprint from your contact card. A personal certificate authority that your devices trust once is planned. | [TLS certificates](../gateway/server/src/tls/README.md "tls") |
| **Trusted devices** | Planned: your phone gets its own key and limited powers, so your owner password never travels with it. | [Trusted devices](../gateway/server/src/device-rpc/README.md "trusted-devices") |
| **Service registry** | Planned: apps become rows in a table, not routes in the code. Today the gateway has a fixed map with one app, the guestbook. | [Service registry](../gateway/server/src/services/README.md "service-registry") |
| **Reachability helpers** | Public IP detection, Duck DNS, UPnP, tunnels. Every one is optional, by principle. | [Network connectivity](./features/network-connectivity.md "network-connectivity") |
| **Owner access** | The current bet: make `.idknet` resolve on your own devices, at home and on the road, so every hosted app works at its real name. | [Owner access](./features/owner-access.md "owner-access") |

## Where the sharp edges are

**Your identity is not recoverable.** Delete the node's data and you are a different person to every friend you had. Encrypted backup is designed and not built; see [Backup and restore](./features/backup-restore.md "backup-restore").

**Three ports, three audiences.** Port 8443 is for friends' nodes and is the only one you forward on your router. Port 8444 is the admin dashboard, for you on your home network, and you never forward it. That holds in both modes; in the easy mode, D16 and D18 on [Owner access](./features/owner-access.md "owner-access") add a public apps door on port 443 for your apps and the road screen, for your trusted devices only. The admin page stays on the home network. Port 8080 is plain HTTP for the home network and old peers. Mixing these up is the most common confusion; see [Admin door](./features/admin-door.md "admin-door") and [Security](./concerns/security.md "security").

**Getting a home server reachable is most of the work.** Routers hide you, home addresses change, and some providers put you behind a shared address that no port forward can cross. The helpers exist for this, and [Cross-network setup](./CROSS_NETWORK_SETUP.md "cross-network-setup") walks two people through it.

<details>
<summary>Follow one request</summary>

Alice's guestbook wants to show Bob's entries.

1. Alice's guestbook container asks for `http://guestbook.<bob>.idknet/entries`. It knows nothing about keys or the internet.
2. Inside Alice's Docker network, [DNS](../dns/README.md "dns") answers every `.idknet` name with Alice's gateway, so the request lands on her [Proxy](../gateway/server/src/proxy/README.md "proxy").
3. The outbound proxy reads Bob's hash from the host name and looks him up in Alice's [Trust store](../gateway/server/src/trust-store/README.md "trust-store"). If Bob is not `trusted`, it stops here.
4. It signs the method, path, and body with Alice's key ([Crypto](../gateway/server/src/crypto/README.md "crypto")) and sends the request to Bob's address from his contact card, pinning the certificate authority from that same card ([TLS certificates](../gateway/server/src/tls/README.md "tls")).
5. Bob's gateway receives it on port 8443. The inbound proxy checks the timestamp, the replay guard, and the signature, then looks the key up in Bob's trust store. Unknown or not trusted gets a 403.
6. It builds a fresh set of headers that name Alice as the caller, and forwards the request to Bob's guestbook on his internal network. The guestbook trusts those headers because only the gateway can set them.
7. The reply comes back the same way, byte for byte.

Nothing in that path touched a third party. See [Security](./concerns/security.md "security") for the three kinds of caller and what each may reach.

</details>

## What is being built now

The pieces above let friends' nodes use each other's apps. The next step is letting *you* use your own hosted apps at their real `.idknet` name from your laptop and phone, which is [Owner access](./features/owner-access.md "owner-access"). A phone app with its own device key is planned alongside it; see [Mobile app (PWA)](./features/mobile-pwa.md "mobile-pwa"). After that comes hosting a real federated social app and letting two friends' instances follow each other, which is [Federated apps (Mastodon-style social)](./features/mastodon.md "mastodon"). Run `npm run docs:tree` at the repo root to see progress.
