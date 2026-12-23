---
id: guestbook
title: Guestbook
summary: >-
  A shared guestbook. You and your trusted friends can read it and write in it, and you
  can write in your friends' guestbooks.
parent: services
parents:
  feature: apps
kind: module
code:
  - services/guestbook/
aliases: [first-party service]
tags: [system/services/guestbook, feature/apps/guestbook]
---

# Guestbook

The guestbook is the first app on idk-net. Open it at `/guestbook/` on your node. You can read the entries, write a new one, and open a trusted friend's guestbook to read and write there too. Each entry shows who wrote it and whether it came from your node or from a friend.

When a friend's node is slow, their guestbook page says "Trying to reach <friend>…" after 2 seconds. When their node is off, the page says so within about 5 seconds, with a "Try again" button.

The guestbook also proves the main idea of idk-net: only people that you trust can use your services. Strangers get no access.

<details>
<summary>How it works</summary>

Two parts, built into one image ([Dockerfile](Dockerfile)):

- **Server** ([server/src](server/src/)): Fastify on port 3001, with its own Postgres (`guestbook-db`). It never touches the gateway's database. One table, `guestbook_entries`: `author`, `body`, `source` (`local` or `peer`), `peer_public_key`, `created_at` ([schema.ts](server/src/db/schema.ts)).
- **Client** ([client/src](client/src/)): React with TanStack Router, base path `/guestbook`. Routes: `/` (your guestbook) and `/peers/$hashDomain` (a friend's).

**Auth** (`authHook` in [routes.ts](server/src/routes.ts)). The guestbook accepts either:

- `x-peer-publickey` and `x-peer-nickname` headers (the name is percent-encoded, and the guestbook decodes it), which only the gateway sets after it checks a peer signature (see [Proxy](../../gateway/server/src/proxy/README.md "proxy")), or
- the owner's `idk_session` cookie. The guestbook checks it with the same `JWT_SECRET` as the gateway, set in [docker-compose.yml](../../docker-compose.yml).

**API.**

| Route | What it does |
|---|---|
| `GET /entries` | All entries |
| `POST /entries {body}` | Writes an entry, as the peer (source `peer`) or the owner (source `local`). At most one post every 2 seconds for each author. |
| `GET /entries/peer/:hashDomain` | Owner only. Reads a friend's guestbook through `http://guestbook.<hash>.idknet:8080/entries` |
| `POST /entries {body, targetDomain}` | Owner only. Writes in a friend's guestbook through the same path |
| `GET /friends` | Owner only. Nickname and hash domain of each friend, from the gateway's `GET /internal/peers` |
| `GET /node` | Owner only. Your node's name, from the gateway's `GET /internal/identity` |

"Owner only" means an owner session, from a password or a trusted device. A friend's request gets 403, so a friend cannot see your friends list or use your node to reach another friend. The page reads the friends list and the name from the guestbook, not from the admin door, so it works the same at home and on the road.

Calls to a friend go to the gateway (CoreDNS resolves `.idknet` to it, see [DNS](../../dns/README.md "dns")). The gateway signs them as your node and sends them over pinned HTTPS.

</details>

<details>
<summary>Why it works this way</summary>

The guestbook and the [Messenger](../messenger/README.md "messenger") are the only services in the gateway's service map today (see [Services](../README.md "services")). They have privileges that a third-party service must never get: the shared session secret (which can also mint admin sessions), blind trust in `x-peer-*` headers, the use of the outbound proxy to sign as the node, and a flat network shared with the gateway. The planned [Service registry](../../gateway/server/src/services/README.md "service-registry") will mark it `first-party` and give other services less trust.

The cookie name `idk_session` is defined in three places: the gateway, the guestbook, and the [Messenger](../messenger/README.md "messenger"). A shared package for one constant would cost more than the copies. Grep for `idk_session` to find them all.

</details>

## Tasks

- [x] Add a messenger next to the guestbook, so you and a friend can send each other messages (see [Messenger](../messenger/README.md "messenger"))
