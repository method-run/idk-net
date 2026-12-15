---
id: net
title: Network helpers
summary: >-
  Helps friends reach your node from a home internet connection. It finds your public
  address, keeps a Duck DNS name current, and makes safe outbound requests.
parent: gateway
parents:
  concern: reachability
  feature: connect.network-connectivity
kind: module
code:
  - gateway/server/src/net/
aliases: [reachability helpers, Duck DNS, public IP detection, SSRF guard, Network helpers]
tags: [system/gateway/net, feature/connect/network-connectivity/net, concern/reachability/net]
---

# Network helpers

<!-- idk-plans:progress:start (generated) -->
◐ 56% (29/51) · 3 deferred · 10 dropped
<!-- idk-plans:progress:end -->

Most home internet connections change their public address from time to time. When the address changes, your friends cannot reach your node until they learn the new one. These helpers find your current public address and keep a Duck DNS name pointed at it. They also send an alert to your webhook when the address changes. A second Duck DNS name, the admin name, can point at the node's LAN address.

All of these helpers are optional. You can set a fixed public address yourself, and the node works with no outside service.

The helpers also make outbound requests safe. A request to a friend's node trusts only that friend's node CA, from that friend's contact card. A webhook address can never point at the node itself or at a cloud metadata service.

```mermaid
flowchart LR
  net[Network helpers] --> network_connectivity[Network connectivity]
  identity[Identity] -->|connectivity loop uses| net
  upnp_sidecar[UPnP sidecar] -.->|opens port 8443 for| net
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Network connectivity](../../../../docs/features/network-connectivity.md "network-connectivity") · [Identity](../identity/README.md "identity") · [UPnP sidecar](../../../../services/upnp/README.md "upnp-sidecar")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Network connectivity](../../../../docs/features/network-connectivity.md "network-connectivity"): Keeps your node reachable from the internet when your home IP address changes. It also tells your friends' nodes your new address. ◐ 59% (29/49) · 2 deferred · 10 dropped
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

The connectivity loop in [Identity](../identity/README.md "identity") calls these helpers at boot and then every five minutes. The admin can also run it with "Check now".

| File                                   | What it does                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [public-ip.ts](public-ip.ts)           | Asks ipify, icanhazip, and ifconfig.me in order. Returns the first IP that two providers agree on (`confirmed: true`), or the first valid answer if only one replies. Drops private and reserved addresses, so a lying provider cannot make the node advertise `127.0.0.1` or `169.254.169.254`. 5-second timeout for each provider. |
| [duckdns.ts](duckdns.ts)               | Updates the Duck DNS A record (`GET https://www.duckdns.org/update?domains=…&token=…`). The Duck DNS token is encrypted at rest.                                                                                                                                                                                                     |
| [duckdns-txt.ts](duckdns-txt.ts)       | Sets and clears `_acme-challenge` TXT records for the [Let's Encrypt](../tls/letsencrypt.md "letsencrypt") DNS-01 proof.                                                                                                                                                                                                             |
| [webhook-sender.ts](webhook-sender.ts) | Posts JSON to the admin's webhook. Each message has `v: 2` and an `event`. `address_changed` carries `{address, kind, changed_at, previous?, test?}`, when the effective address changes. `letsencrypt_renewal_failed` carries `{not_after, error, failed_at}`, when the renewal of a stored Let's Encrypt certificate starts to fail.                                                                                                                                                                                                                  |
| [url-safety.ts](url-safety.ts)         | Checks a webhook URL when it is saved and again when it fires. Blocks loopback, link-local, unspecified, and metadata hostnames. Allows RFC1918, because a webhook can target a LAN device.                                                                                                                                          |
| [ip-classify.ts](ip-classify.ts)       | IPv6-aware address predicates. Each call site composes its own policy from them.                                                                                                                                                                                                                                                     |
| [sidecar-lan-ip.ts](sidecar-lan-ip.ts) | Asks the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") for the host LAN IP (`GET /lan-ip`) at boot and at each connectivity check, so it can go in the served certificate and the admin name. Returns null on any error.                                                                                   |
| [pinned-fetch.ts](pinned-fetch.ts)     | HTTPS requests to a peer, pinned to the peer's node CA, with the `<hash>.idknet` name. The card fetch alone has no certificate check. One TLS handshake for each request, no pooling, 10-second timeout, 64 KB response cap. See [TLS certificates](../tls/README.md "tls").                                                                                               |

**Endpoint priority.** The node advertises one endpoint. It uses the address that the admin saved first, then the Duck DNS name, then the detected IP. When the saved endpoint is an IPv4 literal and the detected IP differs, the loop rewrites the endpoint, sends the new contact card to peers, and emails the admin (see [Notifications](../notification/README.md "notifications")).

**Port forwarding.** Peers need port 8443 open on the router. The [UPnP sidecar](../../../../services/upnp/README.md "upnp-sidecar") can ask the router to forward it. It forwards only 8443, never the admin port. Under Docker, UPnP needs host networking: run the host script, or the Linux `--profile upnp` sidecar.

</details>

## Tasks

- [ ] Confirm the public IP with more than one provider before the loop rewrites the saved endpoint
- [>] Support NAT-PMP and PCP port mapping, in addition to UPnP
- [ ] Pin the resolved IP for each webhook target, so that a hostname can not re-resolve to a private address between check and connect (DNS rebinding; see the note in [webhook-sender.ts](webhook-sender.ts))
