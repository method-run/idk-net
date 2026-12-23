---
id: services
title: Services
summary: >-
  The apps and helpers that run next to the gateway. Apps are what you and your friends
  use. Helpers make your node easier to reach.
parent: idk-net
kind: module
order: 3
code:
  - services/
aliases: [hosted services, apps, sidecars]
tags: [system/services]
---

# Services

A service is an app that your node offers to you and to your friends, such as the [Guestbook](./guestbook/README.md "guestbook") and the [Messenger](./messenger/README.md "messenger"). Each service runs in its own container, with its own database. The service is not open to the internet. All traffic to it goes through the [Gateway](../gateway/README.md "gateway"), which checks who is calling before it lets the request in.

This folder also has a helper, called a sidecar. It is not an app. It runs on your host network, which the gateway cannot see from inside Docker. The [UPnP sidecar](./upnp/README.md "upnp-sidecar") asks your router to open the peer port. It is optional.

The `wireguard` container is not an app either. It runs the [Owner tunnel](../gateway/server/src/owner-tunnel/README.md "owner-tunnel") in the gateway's network namespace, and its page is with the gateway's code.

Two more children are planned, not built. The [LAN sidecar](./lan-sidecar/README.md "lan-sidecar") will tell the gateway your home network address. [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon") will add a social app next to the guestbook and the messenger.

```mermaid
flowchart LR
  services[Services] --> guestbook[Guestbook]
  services --> messenger[Messenger]
  services --> upnp_sidecar[UPnP sidecar]
  services -.->|planned| mastodon[Mastodon]
  services -.->|planned| lan_sidecar[LAN sidecar]
  gateway[Gateway] -->|routes requests to| guestbook
  gateway -->|routes requests to| messenger
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Guestbook](./guestbook/README.md "guestbook") · [Messenger](./messenger/README.md "messenger") · [UPnP sidecar](./upnp/README.md "upnp-sidecar") · [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon") · [LAN sidecar](./lan-sidecar/README.md "lan-sidecar") · [Gateway](../gateway/README.md "gateway")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon"): Planned: host a federated social app, such as GoToSocial, on your node. Your app will federate only with your trusted peers, never with the open fediverse.
- [Guestbook](./guestbook/README.md "guestbook"): A shared guestbook. You and your trusted friends can read it and write in it, and you can write in your friends' guestbooks.
- [LAN sidecar](./lan-sidecar/README.md "lan-sidecar"): A small optional helper that tells the gateway your home network address. With it, your devices trust your node's certificate on the home network.
- [Messenger](./messenger/README.md "messenger"): Send messages to your friends, and read theirs. Each friend has one conversation. Your node and your friend's node each keep a copy.
- [UPnP sidecar](./upnp/README.md "upnp-sidecar"): An optional helper that asks your home router to open the peer port. Then your friends' nodes can reach yours with no manual router setup.
<!-- idk-plans:children:end -->

<details>
<summary>How a service plugs into the gateway</summary>

1. **Register it.** The gateway keeps its services in the [Service registry](../gateway/server/src/services/README.md "service-registry") table and builds its routes from the enabled rows at boot. The guestbook row is added on the first boot, with the upstream URL from the `GUESTBOOK_URL` env var. Compose sets `http://guestbook:3001`. The messenger row is added the same way, from `MESSENGER_URL` (`http://messenger:3002`).
2. **Browser traffic.** A request to `/<name>/…` on either listener goes to the upstream with the prefix removed (`/guestbook/entries` → `http://guestbook:3001/entries`). The gateway accepts only your own session cookie there, on both listeners. A call with a friend's signature gets 403: a friend's node uses the peer traffic route below. It removes any `x-peer-*` headers from the caller, then adds verified ones. See [Proxy](../gateway/server/src/proxy/README.md "proxy").
3. **Peer traffic.** A friend's gateway sends a signed request with `Host: <name>.<your-hash>.idknet`. Your gateway checks the signature and the [Trust store](../gateway/server/src/trust-store/README.md "trust-store"), adds `x-peer-publickey` and `x-peer-nickname`, and forwards it.
4. **Calling a friend's service.** A service calls `http://<name>.<peer-hash>.idknet:8080`. [DNS](../dns/README.md "dns") resolves every `.idknet` name to the gateway, which signs the request and sends it to the friend over pinned HTTPS.
5. **Trust-store lookups.** A service on the Docker network can call `/internal/*` to look up a peer by public key, with no auth. Only callers inside `INTERNAL_CIDRS` can use it. Compose sets it to the node's Docker network, `10.10.0.0/24` by default.

**Docker networking** ([docker-compose.yml](../docker-compose.yml)):

| Container | Address | Notes |
|---|---|---|
| `dns` (CoreDNS) | 10.10.0.2 | `.idknet` resolution |
| `gateway` | 10.10.0.10 | Only container with host ports: 8080, 8443, 8444 |
| `gateway-db` | own `gateway-db` network, shared only with the gateway | Postgres. No port on the host: use `docker compose exec gateway-db psql -U idk idk_gateway` |
| `guestbook` | assigned by Docker | Listens on 3001. Also on its own `guestbook-db` network |
| `guestbook-db` | own `guestbook-db` network, shared only with the guestbook | The guestbook's own Postgres |
| `messenger` | assigned by Docker | Listens on 3002. Also on its own `messenger-db` network |
| `messenger-db` | own `messenger-db` network, shared only with the messenger | The messenger's own Postgres |
| `upnp` | host network | Opt-in compose profile |

These are the default addresses. `IDK_SUBNET_BASE` in `.env` moves them all to another private network. See [.env.example](../.env.example).

Each database is on its own `internal` network with the one container that uses it, so an app on `idknet` can not reach another app's database, or the gateway's, even with the password. A database has no port on the host, because Docker accepts a published port from every Docker network on the machine, not only from the host. `npm run test:isolation` checks this on a running node ([check-db-isolation.sh](../scripts/check-db-isolation.sh)), and [compose.test.ts](../gateway/server/src/compose.test.ts) checks the compose file in CI.

Services reach each other by Docker DNS names (`http://guestbook:3001`). Nothing outside the Docker network can reach a service directly.

**Adding a service.** Today this needs a code change. Run the container on the `idknet` network, add its name and upstream URL to the service map in `gateway/server/src/index.ts`, and rebuild the gateway. Every mapped service gets the same trust as the guestbook. A dashboard page for adding services, with trust tiers for third-party apps, is planned in [Service registry](../gateway/server/src/services/README.md "service-registry").

</details>
