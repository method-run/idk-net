---
id: owner-access
title: Owner access
summary: >-
  Planned: open your own services at your node's permanent `<hash>.idknet` name from your trusted devices.
  It will work at home through LAN DNS and on the road through a WireGuard tunnel.
parent: proxy
parents:
  feature: connect
  concern: security.owner-auth
  work: work-owner-access
kind: feature
code:
  - gateway/server/src/proxy/idknet-host.ts
aliases: [resolution-first, owner services, reach your services, Owner access]
tags: [system/gateway/proxy/owner-access, feature/connect/owner-access, concern/security/owner-auth/owner-access, work/work-owner-access/owner-access]
---

# Owner access

<!-- idk-plans:progress:start (generated) -->
◐ 8% (2/25)
<!-- idk-plans:progress:end -->

You host apps on your node, such as a social server. You want to open them from your laptop and your phone at their real name, `<hash>.idknet`, at home and when you travel. This page is the plan for that.

idk-net does not rewrite each app and does not ship a client for each app. Your trusted devices learn to find `.idknet` names instead. At home, your LAN DNS answers them. On the road, a personal WireGuard tunnel to your own node answers them. No third party is in the path. When the name resolves, every app works as it was built: web pages, API, media, sign-in, and live updates.

Each device trusts your node's certificate authority one time, in one guided step. The same step gives the device `.idknet` name lookup and, later, the tunnel. Apps that have their own login keep using it. idk-net only finds and routes the traffic.

<details>
<summary>How it works</summary>

### The idea

The "two-origin problem" (an app's absolute URLs point at `<hash>.idknet`, but a phone cannot load that name) is a symptom of the device being unable to resolve `.idknet`. Resolve it on the owner's enrolled devices, serve it under the personal CA that the device already trusts, and the symptom is gone for every app at once. This is app-agnostic: GoToSocial, Mastodon, PeerTube, Lemmy, or a bespoke server all work with zero per-app work.

```mermaid
flowchart LR
  home[Device at home] -- "LAN DNS: .idknet → node LAN IP" --> listener[Owner listener on LAN / tunnel]
  road[Device on the road] -- "WireGuard tunnel, DNS pushed: .idknet → node tunnel IP" --> listener
  listener -- "svc.hash.idknet" --> app[Hosted app, own login]
```

### Two contexts

**Home, or a network you control.** The node will serve `<svc>.<hash>.idknet` on a LAN-reachable listener with a leaf that carries the `.idknet` names (the planned SANs are on the [TLS certificates](../../gateway/server/src/tls/README.md "tls") page). Offer two resolution options:

- **Node as LAN resolver.** Point the router's DNS, or a DHCP option, at the node's CoreDNS. CoreDNS answers `.idknet` with the node's **LAN IP**. Today [DNS](../../dns/README.md "dns") answers with the Docker-internal gateway address `10.10.0.10`, which only works on the Docker bridge. Zero per-device setup; every LAN device resolves.
- **Per-machine installer.** Write `/etc/resolver/idknet` on macOS (a per-TLD resolver pointing at the node IP), or the systemd-resolved (Linux) or NRPT (Windows) equivalent. Works on any network, one device at a time. Cleaner than `/etc/hosts`: it covers every subdomain and is scriptable.

**On the road, or a network you do not control.** A personal **WireGuard tunnel to the owner's own node**. The endpoint is the node, so there is no third party (a Tailscale-style coordination server would only be an opt-in variant). The tunnel pushes a DNS route: `.idknet` → the node's tunnel IP. The road then behaves like home. The admin panel issues the tunnel as a QR profile, reusing the enrollment-QR flow planned for [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices").

**Node IP changes.** WireGuard roaming is asymmetric. The node learns a roaming client's new address by itself, but a remote client does **not** learn the node's new address. A home-IP change while you are away breaks the tunnel, like a stale PWA gateway URL. The fix reuses existing machinery: the node's IP-change detection ([Network helpers](../../gateway/server/src/net/README.md "net")) and out-of-band address discovery (contact cards, phones-home) give the device the new endpoint. The device updates its WireGuard `Endpoint` and re-handshakes, with no trip home. Caveat: the information is available, but a seamless update may need a thin companion app (the stock WireGuard apps need a manual edit or a re-imported QR) or a proactive push on the IP-change alert that [Notifications](../../gateway/server/src/notification/README.md "notifications") already sends. Do **not** use a DNS-hostname endpoint: that means DDNS (rejected), and WireGuard only re-resolves at bring-up anyway. idk-net's own decentralized reachability is the coordination layer that plain WireGuard lacks.

### One enrollment step

The target: **enroll once → the device reaches every service natively at `.idknet`, home and abroad.** One enrollment provisions the device credential, CA trust, and resolution config (a WireGuard profile for the road plus the home-resolver installer or auto-config). None of the three is on main yet; the device credential and CA trust are planned on [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices") and [TLS certificates](../../gateway/server/src/tls/README.md "tls"). The owner already accepted "enroll a trusted device from home"; this rides that same step.

### Certificates and device trust

**One CA for your devices; a device trusts exactly one thing, exactly once.** The node makes a personal CA (P-384) at first boot, with its key encrypted at rest. It signs the leaf that your browsers see, including the `<hash>.idknet` and `*.<hash>.idknet` names. Its name limit lets it sign only `.idknet`, `localhost`, and LAN names. Anyone can fetch it at `GET /identity/ca-cert`. Resolution-first adds **no new CA**: the `.idknet` names are more SANs under the same CA. Friends' nodes never see the personal CA. They check `node_ca`, a separate ML-DSA-87 CA from your contact card, with its leaf at `node.<hash>.idknet` (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).

The hard step is the device *trusting* that CA, and there is no in-app flow for it. Trusting a CA cannot and should not be silent on a personal device. Every platform asks for a conscious action:

| Platform | Trust step |
|---|---|
| iOS | Install the profile, then turn on *Settings → General → About → Certificate Trust Settings* |
| macOS, Windows, Linux | Admin-authenticated install (sudo / UAC) |
| Android | Warned manual import |

A tool that silently installed a trusted root would be an anti-pattern. Trusting a CA that can vouch for any `.idknet` name is a good informed-consent moment. So the goal is to make that one step **clear and single**:

- Generation is automatic.
- Serve the CA plus a short, copy-pasteable per-OS walkthrough at enrollment.
- Bundle: on iOS, one `.mobileconfig` carries the CA cert, the `.idknet` DNS payload, and (M2) the WireGuard VPN payload. DNS and VPN payloads need no trust toggle; only the CA does. On desktop, one installer script with the sudo/UAC prompt.
- Never add per-purpose CAs made at different times, each needing its own trust on your devices. Every leaf that your devices see (serving, `.idknet`) rides under the one personal CA. `node_ca` is the only other CA, and no device trusts it.

Optional later: a **root plus intermediates**. The device trusts the root once; intermediates rotate freely and can separate owner-facing and federation leaves. Smaller blast radius on a leaf or intermediate compromise, at the cost of PKI complexity. Not required; the invariant stays the same.

### The access model

Three reaches, three gates:

| Who | Reaches it through | Can touch | Gate |
|---|---|---|---|
| **You (owner)** | resolution: LAN DNS or WireGuard tunnel, from trusted devices | the whole instance | the app's own login, plus LAN or tunnel reachability; no idk-net session for self-authing apps |
| **Peers** | the peer-signed federation relay ([Federated apps (Mastodon-style social)](./mastodon.md "mastodon")) | the federation surface | idk-net Ed25519 peer signature **and** the ActivityPub HTTP signature |
| **Public internet** | nothing | nothing | cannot forge a trusted-peer signature; cannot resolve `.idknet` |

For an app with its own login, idk-net only resolves and routes. Authless services (the guestbook, some tools) still get idk-net's door and session. Peer-facing gating is deferred; see [Federated apps (Mastodon-style social)](./mastodon.md "mastodon").

### Routing on the node

- Host parsing (on main): `parseIdknetHost` in [proxy/idknet-host.ts](../../gateway/server/src/proxy/idknet-host.ts) accepts a bare `<hash>.idknet` and `<svc>.<hash>.idknet` (port stripped; more labels rejected).
- The owner routing decision: `resolveOwnerServiceTarget` in the same file maps `<svc>.<ownhash>.idknet` to the registered upstream. It rejects another node's hash: the node never answers a friend's name with its own content. (The planned browser relay on [Federated apps](./mastodon.md "mastodon") may pass a friend's name on to that friend, signed and pinned, read only.) It also rejects the bare apex (reserved for the federation identity), unknown services, and malformed or non-`.idknet` hosts. No listener acts on it yet.
- The listener that uses it carries no idk-net auth, so its whole safety rests on binding it to a device-reachable but **non-public** interface (LAN or WireGuard). That binding can only be checked on a real host, so it waits for the home-resolution work.
- Today's inbound host-routing in [Proxy](../../gateway/server/src/proxy/README.md "proxy") is peer-signature-gated and looks services up in the map built from the [service registry](../../gateway/server/src/services/README.md "service-registry") at boot. The owner path needs a different gate (the app's login, the tunnel, or a session for authless services).
- Tags on tasks: **[H]** needs a Docker host; **[P]** needs a phone. Estimates in the source plan were human-days without AI.

</details>

<details>
<summary>Why it works this way</summary>

**D11 — Resolution-first owner access (2026-07-24, active).** Make `.idknet` resolve on enrolled devices (LAN DNS at home, WireGuard to your own node on the road), folded into device enrollment. *Reason:* the two-origin problem is a resolution problem, not a rewriting problem. Resolution is app-agnostic; rewriting is fragile per app, and a bundled client per service does not scale. The extra cost is small and sits next to work already accepted (device enrollment, CA trust), with no third party. *Rejected:* door-side origin rewriting and media proxy (R-a) as the primary path (brittle for SPAs, WebSockets, OAuth); bundled per-service clients (R-b) as primary; public domain or DuckDNS as standard (violates the no-central-services value; opt-in only). *Cost to reverse:* moderate. It is a strategy plus new node infrastructure, not shipped code; reversing falls back to R-a/R-b. The `.idknet` SANs and apex routing are wanted for federation anyway.

**Superseded: the federation design's abroad-web answer (design D1, 2026-07-12).** That design kept the instance on `<hash>.idknet` and reached it abroad through a door that rewrote origins and proxied media (R-a), with a bundled Mastodon-API PWA client (R-b) as a follow-up. The tension it solved: the instance bakes its domain into actor IDs, media URLs, and OAuth `redirect_uri`, and a public domain loses topology scoping. D11 replaces it; R-a/R-b survive only as the deferred no-tunnel fallback on [Federated apps (Mastodon-style social)](./mastodon.md "mastodon").

**D3 — Host-owning apps get a dedicated-port door (active, demoted to fallback by D11).** Apps such as Mastodon root their assets, API, WebFinger, and OAuth at `/` and cannot live under `/<name>/` (Mastodon #5089 closed won't-do; GoToSocial has no base-path option). A subdomain would give an origin too, but before resolution-first the owner's devices could not resolve `.idknet`, and `.idknet` host-routing is peer-gated. A port on the gateway's reachable host needed no new DNS and no wildcard cert, under owner auth. The door is `buildServiceDoorApp` next to the app builders in [app.ts](../../gateway/server/src/app.ts); it must never bind to a public listener. *Rejected:* path prefix for everything; public-subdomain routing (needs public wildcard DNS and cert); exposing the app directly. *Cost to reverse:* moderate, cheap while unbuilt.

**D9 — The door is owner-only (echoes federation design D6).** The door needs an idk-net session (admin or trusted device), never a peer and never public. Native Mastodon apps cannot pass it; they would need an `access_public` mode guarded only by the app's login, which is a loud per-service opt-in, never a default. *Cost to reverse:* moderate; a public mode would be additive, but every reuse assumes owner-only.

**Why not a DNS-hostname WireGuard endpoint.** It needs DDNS, which the project rejects, and WireGuard only resolves it at bring-up.

</details>

## Tasks

- [/] Route an owner's `<svc>.<hash>.idknet` request to the local service (M1.2)
  - [x] Parse the bare apex and `<svc>.<hash>.idknet` in the shared host parser ([idknet-host.ts](../../gateway/server/src/proxy/idknet-host.ts))
  - [x] Decide the owner routing target with `resolveOwnerServiceTarget`, rejecting other hashes, the apex, unknown services, and malformed hosts
  - [ ] Bind the routing to a device-reachable, non-public listener (LAN or WireGuard) in `index.ts` **[H]**
  - [ ] Route self-authing services straight through with no idk-net gate; keep the door and session only for authless services **[H]**
  - [ ] Add an integration test that injects requests with the `.idknet` Host header
- [ ] Resolve `.idknet` on the home LAN (M1.3; see [DNS](../../dns/README.md "dns"))
  - [ ] Make CoreDNS answer `.idknet` with the node's LAN IP for LAN clients, not `10.10.0.10` **[H]**
  - [ ] Ship a `/etc/resolver/idknet` installer for macOS, plus systemd-resolved and NRPT notes for Linux and Windows
  - [ ] Document the node-as-LAN-resolver option with router and DHCP guidance
- [ ] Make CA trust and `.idknet` resolution one guided step per device (M1.4)
  - [ ] Show a per-platform "trust this CA" walkthrough in the admin UI
  - [ ] Generate an iOS `.mobileconfig` with the CA cert and the `.idknet` DNS payload **[P]**
  - [ ] Ship a desktop installer that adds the CA to the trust store and writes the resolver config
  - [ ] Deliver the bundle at enrollment (QR → download) and confirm "trusted once, resolves `.idknet`" on each platform **[P]**
- [ ] Reach services from the road through a WireGuard tunnel to the node (M2)
  - [ ] Add a WireGuard interface and listener to the node (compose and config) **[H]**
  - [ ] Add, list, and revoke owner-device WireGuard peers
  - [ ] Push DNS over the tunnel so `.idknet` resolves to the node's tunnel IP
  - [ ] Route tunnel traffic to services on the node
  - [ ] Add the WireGuard payload to the iOS `.mobileconfig` and the WireGuard config to the desktop installer **[P]**
  - [ ] Grant owner access to traffic that arrives on the tunnel, for authless services
  - [ ] Publish the new WireGuard endpoint through existing discovery (contact card, phones-home) when the node IP changes
  - [ ] Update the device's WireGuard `Endpoint` from abroad (companion app, re-issued QR, or push) and re-handshake **[P]**
- [ ] Decide how the browser authenticates to the `.idknet` origin: tunnel-as-auth, a session handoff (needed on a LAN), the app's own login, or a mix
- [ ] Decide the home resolver mechanism: node as LAN resolver, per-device installer, or both with the installer as the floor
- [ ] Decide the fate of the port door and one-time ticket: keep as the no-resolution fallback (leaning), demote, or replace
- [ ] Decide whether origin rewriting and the bundled client (R-a/R-b) stay as an optional fallback or are deferred entirely
- [ ] Decide the WireGuard client footprint: official apps plus a generated config, the iOS and Android profile-install UX, and whether a thin companion app is worth it
