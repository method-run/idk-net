---
id: upnp-sidecar
title: UPnP sidecar
summary: >-
  An optional helper that asks your home router to open the peer port. Then your friends'
  nodes can reach yours with no manual router setup.
parent: services
parents:
  concern: reachability
  feature: connect.network-connectivity
kind: module
status: done
code:
  - services/upnp/
  - scripts/upnp-keepalive.mjs
aliases: [UPnP, port forwarding, UPnP sidecar]
tags: [system/services/upnp-sidecar, feature/connect/network-connectivity/upnp-sidecar, concern/reachability/upnp-sidecar]
---

# UPnP sidecar

Friends' nodes reach yours on port 8443. Your devices reach the [Owner tunnel](../../gateway/server/src/owner-tunnel/README.md "owner-tunnel") on UDP port 51820. Most home routers block both ports until you forward them. If your router supports UPnP, this helper forwards both for you and keeps the forwards active. It never forwards the admin door's ports, 8444 and 443. This holds in the private mode. In the easy mode, the planned public apps door needs port 443 forwarded to its own internal port, never to the admin door (D16 on [Owner access](../../docs/features/owner-access.md "owner-access")).

The helper is optional. You can also forward the port by hand in your router settings.

<details>
<summary>How it works</summary>

[scripts/upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs) uses `nat-upnp` to find the router (SSDP multicast) and map two external ports to this machine's LAN address: the peer port (TCP) and the tunnel port (UDP). It asks for a 1-hour lease and renews the mapping every 25 minutes. On exit it tries to remove the mapping.

| Variable | Default | Meaning |
|---|---|---|
| `IDK_HTTPS_PORT` | 8443 | Peer port to forward (TCP) |
| `IDK_WG_PORT` | 51820 | Tunnel port to forward (UDP) |
| `IDK_UPNP_REFRESH_MS` | 25 minutes | Renew interval |
| `IDK_UPNP_DESCRIPTION` | `idk-net` (compose uses the project name) | Name in the router's admin page; each forward adds "peer port" or "owner tunnel" |

The script also reads these values from a `.env` file when they are not in the environment.

Two ways to run it:

- **Linux Docker:** `docker compose --profile upnp up -d`. The container ([Dockerfile](Dockerfile)) runs the same script with `network_mode: host`.
- **Mac or Windows, or no Docker:** `npm run upnp` on the host. Docker Desktop's host network is a VM network, so SSDP from the container does not reach your router.

[scripts/upnp-spike.mjs](../../scripts/upnp-spike.mjs) is the test that showed that SSDP does not cross a Docker bridge network.

</details>
