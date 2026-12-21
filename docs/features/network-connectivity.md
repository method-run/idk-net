---
id: network-connectivity
title: Network connectivity
summary: >-
  Keeps your node reachable from the internet when your home IP address changes. It also tells your friends' nodes your new address.
parent: net
parents:
  feature: connect
  concern: reachability
kind: feature
code:
  - gateway/server/src/identity/connectivity-loop.ts
  - gateway/server/src/net/public-ip.ts
  - gateway/server/src/net/duckdns.ts
  - scripts/upnp-keepalive.mjs
  - services/upnp/
aliases: [Network connectivity]
tags: [system/gateway/net/network-connectivity, feature/connect/network-connectivity, concern/reachability/network-connectivity]
---

# Network connectivity

Friends' nodes reach your node at an address on the internet. Most home internet connections change that address from time to time. Your node checks its public address every five minutes. When the address changes, your node updates its contact card and sends the new card to every trusted friend.

You can also use a free Duck DNS name. Then your address is a name that does not change, and your node keeps the name pointed at your current IP address. Your node can send you an email or call a webhook when its address changes.

Your router must let friends' connections in. You can set up port forwarding on the router yourself, or let the UPnP helper ask the router to do it. The Home page shows your public address and when your node last checked it.

<details>
<summary>How it works</summary>

**The connectivity loop.** [connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts) runs one tick at boot (without blocking boot) and then every 5 minutes ([connectivity-loop-constants.ts](../../gateway/server/src/identity/connectivity-loop-constants.ts)). The five-minute cadence is polite to Duck DNS and the public-IP providers, which rate-limit aggressive callers. Each tick:

1. **Detect the public IP.** [public-ip.ts](../../gateway/server/src/net/public-ip.ts) asks ipify, icanhazip, and ifconfig.me in order, 5 s timeout each. It returns the first IP that two providers agree on, or the one answer it got (marked unconfirmed). It rejects private or reserved addresses ([ip-classify.ts](../../gateway/server/src/net/ip-classify.ts)), so a lying provider cannot make the node advertise `127.0.0.1` or `169.254.169.254`. Failure is non-fatal: the tick logs it and goes on. The result and time are stored (`connectivity_last_detected_ip`, `connectivity_last_checked_at`).
2. **Update Duck DNS** if the owner configured it ([duckdns.ts](../../gateway/server/src/net/duckdns.ts)). The token is encrypted at rest. Success and errors are recorded for the UI. When the owner also set a admin name, the tick asks the [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar") for the LAN address and points the admin name at it. Without a sidecar, it uses the first private IPv4 address in `IDK_CERT_EXTRA_SANS`. So the admin name follows the LAN address when the router gives a new one. Settings shows where the admin name points, or the last error.
3. **Auto-update an IP-literal endpoint.** Only when Duck DNS is off and the contact-card endpoint is an IPv4 literal that differs from the detected IP. The tick rewrites the host (keeps scheme, port, path), saves it, sends the signed card to every trusted peer ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts), `POST /peer-rpc/contact-card-update`, 8 s per peer, with retries until each peer confirms), and emails the owner the old and new endpoint through the [Notifications](../../gateway/server/src/notification/README.md "notifications") service. A hostname endpoint is never rewritten.
4. **Fire the admin webhook** when the *effective address* changes ([effective-address.ts](../../gateway/server/src/identity/effective-address.ts), [webhook-tick.ts](../../gateway/server/src/identity/webhook-tick.ts)). The effective address is the Duck DNS name while Duck DNS succeeded within two ticks, else the detected IP. The two-tick window stops one failed Duck DNS call from flapping the address. The webhook is not awaited, so a slow receiver cannot stall the "Check now" button.

`POST /identity/connectivity/check` and the Duck DNS save/check routes run a tick on demand ([routes.ts](../../gateway/server/src/identity/routes.ts)). Saving a new endpoint by hand in Settings also broadcasts the card.

**Detect button.** The Settings "Detect" button calls `POST /identity/public-ip/detect`, which runs the same detection as step 1 and changes nothing ([routes.ts](../../gateway/server/src/identity/routes.ts)). It fills in the Public IP or name field, and the owner saves it. The node asks, not the browser, because the browser's address can differ: a phone may go out through iCloud Private Relay or a VPN.

**UPnP.** The [UPnP sidecar](../../services/upnp/README.md "upnp-sidecar") runs [upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs) with `nat-upnp` (UPnP IGD only). It asks the router to forward `IDK_HTTPS_PORT` (default 8443) with a 1-hour lease, refreshes every 25 minutes, and removes the mapping on SIGINT/SIGTERM. It needs real LAN multicast, so it runs either as the Linux sidecar with `network_mode: host` (`docker compose --profile upnp up -d`) or as `npm run upnp` on the host. Docker Desktop on Mac and Windows runs containers in a VM, so host networking there does not see the real router. The script reports results only in its own log; the gateway does not know the UPnP state.

**Failure modes**

| Failure | Detection | User action |
|---|---|---|
| No public IP | All providers fail | Check the internet connection |
| CGNAT | Router WAN IP differs from public IP, or is in 100.64.0.0/10 | Ask the ISP for a public IP, or use a tunnel ([Tunnel options](../TUNNEL_OPTIONS.md "tunnel-options")) |
| UPnP disabled | UPnP request fails (logged with common causes) | Enable UPnP on the router, or forward the port by hand ([Cross-network setup](../CROSS_NETWORK_SETUP.md "cross-network-setup")) |
| Port blocked | Peers cannot connect | Try a different port, check the firewall |

**Testing.** Unit tests mock the network. Real proof needs real hardware: consumer routers, ISP routers (UPnP often off), and mesh systems.

</details>

<details>
<summary>Why it works this way</summary>

- **Duck DNS instead of mDNS.** The epic planned `idk-net.local` over mDNS for LAN discovery and left dynamic DNS for later. The build went the other way: Duck DNS gives a stable name that works from anywhere, and the LAN reaches the node by IP, with a certificate that includes the LAN IP (see [TLS certificates](../../gateway/server/src/tls/README.md "tls") and [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar")).
- **Signed card broadcasts instead of an event bus.** An IP change is handled in the same tick that sees it. There is no `ip_changed` event and no `connectivity_state` table; the identity row holds the last check.
- **UPnP as a separate process.** UPnP discovery from inside the Docker bridge network cannot reach the home router, so the helper runs with host networking or on the host.
- **`setInterval`, not cron.** One periodic job does not justify a scheduler. Every tick catches its own errors so the interval cannot crash the gateway.

</details>

<details>
<summary>Open questions</summary>

1. **Several network interfaces?** Proposal: use the first non-loopback interface and let the owner override it.
2. **IPv6?** Out of scope for now; IPv4 only.
3. **VPN detection?** Warn when traffic might not work. Low priority.

</details>

## Tasks

- [x] Detect the node's public IP
  - [x] Detect the public IP at startup ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [x] Fall back to another provider when one fails, and cross-check two providers ([public-ip.ts](../../gateway/server/src/net/public-ip.ts))
  - [x] Store the detected IP with a timestamp ([schema.ts](../../gateway/server/src/db/schema.ts))
  - [x] Report an error, without stopping the loop, when all providers fail ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [x] Work behind standard NAT by asking external providers ([public-ip.ts](../../gateway/server/src/net/public-ip.ts))
  - [x] Reject private and reserved addresses from providers ([ip-classify.ts](../../gateway/server/src/net/ip-classify.ts))
  - [x] Detect the public IP from Settings, with the node's own check ([Settings.tsx](../../gateway/client/src/pages/Settings.tsx))
- [/] Act when the public IP changes
  - [-] Emit an `ip_changed` event (replaced: the loop acts in the same tick)
  - [x] Report the old and the new address ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [ ] Keep the last 10 address changes for debugging
  - [x] Avoid flapping: check at most every 5 minutes and keep Duck DNS for two ticks after one failure ([effective-address.ts](../../gateway/server/src/identity/effective-address.ts))
  - [x] Call the owner's webhook when the effective address changes ([webhook-tick.ts](../../gateway/server/src/identity/webhook-tick.ts))
- [x] Keep the contact card's endpoint current
  - [x] Put the detected public IP in an IP-literal endpoint ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [-] Put `idk-net.local` in the contact card (mDNS dropped)
  - [x] Keep the gateway port in the endpoint ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [x] Show a QR code built from the current card on Home ([Home.tsx](../../gateway/client/src/pages/Home.tsx))
  - [x] Send the signed card to every trusted peer when the endpoint changes ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [x] Keep a Duck DNS name pointed at the current IP ([duckdns.ts](../../gateway/server/src/net/duckdns.ts))
  - [x] Keep a second Duck DNS name, the admin name, at the node's LAN address from the [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar"), and update it when that address changes (see [No-install path](../work/public-certificate.md "work-public-certificate")) ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
- [-] Announce the node on the LAN with mDNS (replaced by Duck DNS and LAN-IP certificates)
  - [-] Resolve `idk-net.local` to the node's LAN IP
  - [-] Work with the macOS and Linux mDNS stacks
  - [-] Survive a network reconnection
  - [-] Avoid conflicts with other `.local` names
- [-] Let the owner choose the mDNS hostname
  - [-] Use `idk-net.local` as the default hostname
  - [-] Change the hostname in Settings
  - [-] Reject invalid hostnames
  - [-] Apply a new hostname without a restart
- [/] Forward the peer port with UPnP
  - [x] Try UPnP at startup of the helper ([upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs))
  - [x] Forward the port when the router supports UPnP IGD ([upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs))
  - [ ] Save the forwarding status where the gateway can show it
  - [x] Log a clear failure message with common causes ([upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs))
  - [x] Renew the lease before it expires: 25-minute refresh, 1-hour lease ([upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs))
  - [x] Remove the mapping when the helper stops ([upnp-keepalive.mjs](../../scripts/upnp-keepalive.mjs))
  - [x] Run as a Linux sidecar or as a host script ([docker-compose.yml](../../docker-compose.yml))
  - [ ] Confirm UPnP works with common consumer routers
  - [>] Support NAT-PMP and PCP routers
- [/] Show the port-forwarding status
  - [x] Show the public address on Home ([Home.tsx](../../gateway/client/src/pages/Home.tsx))
  - [ ] Show "Port forwarding: UPnP active" or "Manual required"
  - [ ] Link to manual forwarding instructions from the status
  - [x] Show the last check time and a "Check now" button ([Home.tsx](../../gateway/client/src/pages/Home.tsx))
  - [x] Show whether Duck DNS works, with a link to Settings ([Home.tsx](../../gateway/client/src/pages/Home.tsx))
  - [>] Give router-specific port-forwarding instructions in the app
- [ ] Let the owner set the port that friends use
  - [ ] Let the owner choose the port with a Duck DNS name. The node puts the port that it listens on in that address, so Settings shows no Port field for it.
  - [ ] Tell the dashboard which port the node listens on, and which ports are for the home network only. Then Settings can show the real numbers, not the defaults of the Docker setup.
- [ ] Test reachability from the internet
  - [ ] Add a "Test connectivity" button
  - [ ] Check reachability with an outside service (a public port checker or an idk-net echo service)
  - [ ] Show success with the response time
  - [ ] Show failure with hints
  - [ ] Work with UPnP and with manual forwarding
  - [ ] Pass a real test between two nodes on different ISPs (two nodes on one LAN, reached over their public IPs with port forwarding, passed in 2026; different routers and ISPs have never been tried)
- [ ] Warn the owner about CGNAT
  - [ ] Detect CGNAT automatically
  - [ ] Show a clear warning
  - [ ] Explain what CGNAT means
  - [ ] Keep the node working on the local network
  - [ ] Warn only once
- [/] Email the owner when the IP changes
  - [x] Make email settings optional ([service.ts](../../gateway/server/src/notification/service.ts))
  - [x] Send an email when the IP-literal endpoint changes ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [x] Include the old and new endpoint ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [ ] Send at most one email per hour
  - [x] Log failed sends without crashing the node ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
- [ ] Alert the owner whenever a phone on the road must change its home address
  - [ ] Send the email on the same events as the webhook: each change of the effective address, including Duck DNS on or off
  - [ ] Run a connectivity check right after you disconnect Duck DNS, so the alert goes out at once, not up to 5 minutes later
  - [ ] Say what to do: give the new address, and say that phones whose home address is the old one must paste the new one on the road screen. Tell "you turned off Duck DNS" apart from "Duck DNS stopped answering", because in the second case phones may still work
