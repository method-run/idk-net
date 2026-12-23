---
id: dns
title: DNS
summary: >-
  Resolves the private .idknet names inside your node. Every .idknet name points to the
  gateway, so a service can call a friend's service by name.
parent: idk-net
parents:
  concern: reachability
kind: module
order: 4
code:
  - dns/
aliases: [CoreDNS, .idknet, idknet DNS]
tags: [system/dns, concern/reachability/dns]
---

# DNS

Each node has a name on the network: `<hash>.idknet`, made from its public key. Each service has a name under it, such as `guestbook.<hash>.idknet`. These names work only inside your node's Docker network. They are not public internet names.

The DNS server sends every `.idknet` name to the [Gateway](../gateway/README.md "gateway"). The gateway then decides what to do: it sends a request for your own name to your local service, and it signs and forwards a request for a friend's name to the friend's node. So a service can call a friend's service by name, with no knowledge of where the friend is.

<details>
<summary>How it works</summary>

CoreDNS 1.12 runs as the `dns` container at 10.10.0.2 on the `idknet` bridge (10.10.0.0/24). The databases are not on `idknet`; each has its own network (see [Services](../services/README.md "services")), where Docker's own resolver finds it by name. The gateway and the guestbook use it through `dns:` in [docker-compose.yml](../docker-compose.yml). To use another private network, set `IDK_SUBNET_BASE` in `.env`, for example `10.10.1`. Compose then builds every fixed address from it, and the gateway's `INTERNAL_CIDRS` with them.

[Corefile](Corefile) answers `idknet` and every `*.idknet` name with the gateway's fixed address, 10.10.0.10. Compose passes that address in as `IDK_GATEWAY_IP`. An IPv6 lookup gets "no record". A name with one label, such as `app-social`, gets "no such name" at once. Such a name is a container name. Docker answers a running container's name before it asks this server. So the name gets here only when no such container runs, and then it must not go out to public DNS. The cost: a one-label name on your home network, such as `homeassistant`, does not resolve inside the node. Nothing on the node uses one. All other names go to Docker's resolver (127.0.0.11), then 8.8.8.8 and 8.8.4.4.

A second CoreDNS container, `apps-dns`, serves the apps you add on the Services page. It sits on the apps network only, at `<apps base>.2` (10.10.100.2 by default). [Corefile.apps](Corefile.apps) answers every `.idknet` name with the gateway's apps address (`IDK_APPS_GATEWAY_IP`, 10.10.100.10). It refuses every other name, and it has no forward. The apps network has no route out. So an app's lookups lead only to the gateway. The gateway's door for apps is described on [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon").

A third server answers your own devices on the [Owner tunnel](../gateway/server/src/owner-tunnel/README.md "owner-tunnel"). It is dnsmasq in the `wireguard` container, on the node's tunnel address only (`10.77.0.1`). It answers your node's `.idknet` names with that address, and another node's `.idknet` name and `resolver.arpa` with "no such name". It sends every other name to the gateway's own resolver, which ends at this page's CoreDNS, or to the servers in `IDK_WG_DNS_UPSTREAM`.

The two servers are separate containers on purpose. A container on two networks answers on both of its addresses, so an app could reach a forwarding server through the other address.

The DNS server has no state and no API. It does not need to know which peers exist. The gateway reads the `Host` header:

| Host | Direction | Gateway action |
|---|---|---|
| `<service>.<own-hash>.idknet` | Inbound | Route to the local service (see [Proxy](../gateway/server/src/proxy/README.md "proxy")) |
| `<own-hash>.idknet` | Inbound | Gateway routes |
| `<service>.<peer-hash>.idknet` | Outbound | Sign and forward to the peer |
| `<peer-hash>.idknet` | Outbound | Sign and forward to the peer's gateway |

A `.idknet` name is never put in a contact card's endpoints. It is a local overlay, not a routable address. The served certificate covers `<hash>.idknet` and `*.<hash>.idknet`, for devices that resolve these names (see [TLS certificates](../gateway/server/src/tls/README.md "tls")).

</details>

<details>
<summary>Why it works this way</summary>

A wildcard to one address keeps the DNS server static: one config file, no updates when peers change. Third-party federated apps, such as [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon"), can then use `.idknet` names with no code changes, while the gateway handles signing and proxying below them.

</details>

## Tasks

- [x] Let an environment variable override the compose subnet (10.10.0.x) and the fixed addresses that DNS answers with ([docker-compose.yml](../docker-compose.yml), [Corefile](Corefile)) Resolving `.idknet` from the home LAN is on the [Owner access](../docs/features/owner-access.md "owner-access") page.
- [ ] Forward other names to the host's resolver or to one the owner sets, not to Google's servers ([Corefile](Corefile)); a phone on the tunnel sends every lookup through the node, unless the owner sets `IDK_WG_DNS_UPSTREAM`
- [x] Answer `.idknet` on a locked app network with the gateway's address there, and answer no other name (see [Federated apps (Mastodon-style social)](../docs/features/mastodon.md "mastodon"))
- [x] Answer a one-label name with "no such name", so a stopped container's name never goes out to public DNS ([Corefile](Corefile))
