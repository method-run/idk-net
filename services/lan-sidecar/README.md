---
id: lan-sidecar
title: LAN sidecar
summary: >-
  A small optional helper that tells the gateway your home network address. With it, your
  devices trust your node's certificate on the home network.
parent: services
parents:
  concern: reachability
  work: work-personal-ca
kind: module
code:
  - services/lan-sidecar/
aliases: [sidecar, LAN sidecar]
tags: [system/services/lan-sidecar, concern/reachability/lan-sidecar, work/work-personal-ca/lan-sidecar]
---

# LAN sidecar

<!-- idk-plans:progress:start (generated) -->
◐ 33% (1/3) · 1 dropped
<!-- idk-plans:progress:end -->

The gateway runs inside Docker, so it cannot see the address of your computer on your home network. The LAN sidecar runs on the host network and can see it. At startup, the gateway asks the sidecar for this address and puts it in its certificate (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")). Then a phone on your home network trusts the node, and you can install the app and enroll the phone.

The sidecar is optional. You can instead list the address yourself, run the gateway outside Docker, or use Duck DNS with Let's Encrypt (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).

<details>
<summary>How it works</summary>

A plain Node HTTP server ([server.mjs](src/server.mjs), [handler.mjs](src/handler.mjs), [lib.mjs](src/lib.mjs)) on port 8445 (`IDK_LAN_SIDECAR_PORT`). It answers only callers whose source IP is in `IDK_LAN_CIDRS` (default: loopback and RFC1918). It returns a bare 404 to everyone else, so a scanner cannot tell that it exists.

| Route | Response |
|---|---|
| `GET /lan-ip` | `{ip}`: the host's first private IPv4 address (loopback excluded), or `null` when there is none. The gateway reads it at boot through `IDK_SIDECAR_URL` and puts it in the names of its served certificate ([sidecar-lan-ip.ts](../../gateway/server/src/net/sidecar-lan-ip.ts)). It reads it again at each connectivity check, to keep the admin name at the LAN address. |

**Running it.**

- Linux Docker: `docker compose --profile lan-sidecar up -d`. It uses `network_mode: host`.
- Mac or Windows, or no Docker: `npm start --workspace=@idk-net/lan-sidecar`. On Docker Desktop, host networking shows the VM's network, not your real LAN.

</details>

<details>
<summary>Why it works this way</summary>

Docker NAT rewrites every source IP to the bridge gateway, so the gateway cannot find the host's LAN address or tell a LAN caller from a public one. An earlier design had the sidecar vouch that a caller was on the LAN, as proof for enrolling a device. Admin-issued enrollment codes do that job instead, so the sidecar never shipped that route. Its one job is to make the home network a trusted secure context: a browser installs an app and runs `crypto.subtle` only over a trusted certificate.

</details>

## Tasks

- [ ] Rewrite the sidecar as a small Go binary for Linux, macOS, and Windows, signed and notarized for macOS and Windows
- [x] Report the host's home-network address to the gateway at `GET /lan-ip`, and answer only callers on the home network ([handler.mjs](src/handler.mjs))
- [-] Provision the gateway and sidecar shared secret at install (the secret was for LAN attestation, which does not land)
- [ ] Advertise `<nodename>.local` over mDNS, so a phone finds the node without an IP and the certificate name stays stable
