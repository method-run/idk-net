---
id: owner-access
title: Owner access
summary: >-
  Open your own services at your node's permanent `<hash>.idknet` name from your trusted devices.
  A WireGuard tunnel to your node carries them, at home and on the road.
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

You host apps on your node, such as a social server. You want to open them from your laptop and your phone at their real name, `<hash>.idknet`, at home and when you travel. This page is the plan for that.

idk-net does not rewrite each app and does not ship a client for each app. Your trusted devices learn to find `.idknet` names instead. A personal WireGuard tunnel to your own node answers them, at home and on the road. No third party is in the path. When the name resolves, every app works as it was built: web pages, API, media, sign-in, and live updates.

Each device trusts your node's certificate authority one time, in one guided step. The same step gives the device the tunnel, and the tunnel gives it `.idknet` name lookup. Apps that have their own login keep using it. idk-net only finds and routes the traffic.

<details>
<summary>How it works</summary>

### The idea

The "two-origin problem" (an app's absolute URLs point at `<hash>.idknet`, but a phone cannot load that name) is a symptom of the device being unable to resolve `.idknet`. Resolve it on the owner's enrolled devices, serve it under the personal CA that the device already trusts, and the symptom is gone for every app at once. This is app-agnostic: GoToSocial, Mastodon, PeerTube, Lemmy, or a bespoke server all work with zero per-app work.

```mermaid
flowchart LR
  home[Device at home] -- "WireGuard tunnel, DNS pushed: .idknet → node tunnel IP" --> listener[Owner listener on the tunnel]
  road[Device on the road] -- "same tunnel, same address" --> listener
  listener -- "svc.hash.idknet" --> app[Hosted app, own login]
```

### One way in: the tunnel

A personal **WireGuard tunnel to the owner's own node** is the way in on every device, at home and on the road. The endpoint is the node, so there is no third party (a Tailscale-style coordination server would only be an opt-in variant). The tunnel carries only traffic to the node, and it pushes a DNS server: the node's tunnel IP, which answers `.idknet`. At home, the device reaches the node's public address through the router's NAT loopback. The admin page issues the tunnel for each device as a QR code and a `.conf` file. The node serves `<svc>.<hash>.idknet` on the tunnel with a leaf that carries the `.idknet` names (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).

The node side is built: see [Owner tunnel](../../gateway/server/src/owner-tunnel/README.md "owner-tunnel"). A `wireguard` container in the gateway's network namespace runs `wg0` at `10.77.0.1`, the tunnel DNS server, and a firewall. The tunnel ends at the admin door, on port 443 and port 8444.

Two shortcuts stay for a computer at home:

- **Per-machine resolver file.** Write `/etc/resolver/idknet` on macOS (a per-TLD resolver pointing at the node), or the systemd-resolved (Linux) or NRPT (Windows) equivalent. It covers every subdomain and is scriptable.
- **Node as LAN resolver (deferred).** Point the router's DNS, or a DHCP option, at the node's CoreDNS, which answers `.idknet` with the node's **LAN IP**. Today [DNS](../../dns/README.md "dns") answers with the Docker-internal gateway address `10.10.0.10`, which only works on the Docker bridge. Every LAN device then depends on the node for every name.

**Node IP changes.** WireGuard roaming is asymmetric. The node learns a roaming client's new address by itself, but a remote client does **not** learn the node's new address. A home-IP change while you are away breaks the tunnel, like a stale PWA gateway URL. The fix reuses existing machinery: the node's IP-change detection ([Network helpers](../../gateway/server/src/net/README.md "net")) and out-of-band address discovery (contact cards, phones-home) give the device the new endpoint. The device updates its WireGuard `Endpoint` and re-handshakes, with no trip home. Caveat: the information is available, but a seamless update may need a thin companion app (the stock WireGuard apps need a manual edit or a re-imported QR) or a proactive push on the IP-change alert that [Notifications](../../gateway/server/src/notification/README.md "notifications") already sends. An owner who chose Duck DNS can use that name as the endpoint: the apps look it up each time the tunnel starts. Without Duck DNS, the endpoint is an IP address. idk-net's own decentralized reachability is the coordination layer that plain WireGuard lacks.

### One enrollment step

The target: **enroll once → the device reaches every service natively at `.idknet`, home and abroad.** One enrollment provisions the device credential, CA trust, and resolution config (a WireGuard profile). None of the three is on main yet; the device credential and CA trust are planned on [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices") and [TLS certificates](../../gateway/server/src/tls/README.md "tls"). The owner already accepted "enroll a trusted device from home"; this rides that same step.

### Certificates and device trust

**One CA for your devices; a device trusts exactly one thing, exactly once.** The node makes a personal CA (P-384) at first boot, with its key encrypted at rest. It signs the leaf that your browsers see, including the `<hash>.idknet` and `*.<hash>.idknet` names. Its name limit lets it sign only `.idknet`, `localhost`, and LAN names. Anyone can fetch it at `GET /identity/ca-cert`. Resolution-first adds **no new CA**: the `.idknet` names are more SANs under the same CA. Friends' nodes never see the personal CA. They check `node_ca`, a separate ML-DSA-87 CA from your contact card, with its leaf at `node.<hash>.idknet` (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).

The hard step is the device *trusting* that CA, and there is no in-app flow for it. Trusting a CA cannot and should not be silent on a personal device. Every platform asks for a conscious action:

| Platform | Trust step |
|---|---|
| iOS | Install the profile, then turn on *Settings → General → About → Certificate Trust Settings* |
| macOS, Windows, Linux | Admin-authenticated install (sudo / UAC) |
| Android | Warned manual import; Android ignores the CA's name limit |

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
- The owner routing decision: `resolveOwnerServiceTarget` in the same file maps `<svc>.<ownhash>.idknet` to a `host` service's upstream. It rejects another node's hash: the node never answers a friend's name with its own content. (The planned browser relay on [Federated apps](./mastodon.md "mastodon") may pass a friend's name on to that friend, signed and pinned, read only.) It also rejects the bare apex (reserved for the federation identity), unknown services, and malformed or non-`.idknet` hosts. The admin door acts on it, on ports 8444 and 443 (see [Proxy](../../gateway/server/src/proxy/README.md "proxy")).
- The listener that uses it carries no idk-net auth, so its whole safety rests on binding it to a device-reachable but **non-public** interface (LAN or WireGuard). On the home network, that is the admin door's ports, which the router never forwards. On the tunnel, a firewall rule sends port 443 on the node's tunnel address to the same admin door, and a device on the tunnel reaches nothing else but the DNS server (see [Owner tunnel](../../gateway/server/src/owner-tunnel/README.md "owner-tunnel")).
- Today's inbound host-routing in [Proxy](../../gateway/server/src/proxy/README.md "proxy") is peer-signature-gated and looks services up in the map built from the [service registry](../../gateway/server/src/services/README.md "service-registry") at boot. The owner path needs a different gate (the app's login, the tunnel, or a session for authless services).
- Tags on tasks: **[H]** needs a Docker host; **[P]** needs a phone. Estimates in the source plan were human-days without AI.

</details>

<details>
<summary>Decisions and findings</summary>

### Decided

- **WireGuard is the way into services on every device**, at home and on the road. One way in is easier to explain and to secure. Each device installs the official WireGuard app and scans a QR code from the admin panel. The tunnel can turn on by itself when an app needs it.
- **The tunnel carries only traffic to the node.** Websites and other traffic go direct. The tunnel config sets this (`AllowedIPs` lists the node's tunnel address only).
- **Each device trusts the personal CA one time, when it first needs it.** An app with its own `.idknet` name needs the CA. The admin page, friends, and apps under a path also work without it, at the public address. An app with a public name needs no CA (D16).
- **Each trusted device gets the tunnel, and the tunnel is its sign-in** (D15). One step adds both. The road screen retires.
- **An app can have a public name you own, as an opt-in** (D16). The name is permanent for that app.
- **Your home router sends a home device to the node's public address** (NAT loopback works). So the tunnel uses the same address at home and on the road.
- **The Mac resolver file stays as a shortcut** for a computer at home. It is not the main path.
- **The tunnel ends at the admin door,** with the same rules as on the home network. An app with its own login gets the request straight through; the admin page and the path services need your session. The tunnel adds no new way past a sign-in.
- **The node makes each device's keys,** and shows the private key once, in the QR code and the `.conf` file. The node does not keep it. To get a new config, revoke the device and add it again.

### Proven on a Mac

One file, `/etc/resolver/idknet`, sends only `.idknet` lookups to a chosen DNS server. With it, `https://<hash>.idknet:8444/admin/` opens with no warning in Safari, Firefox, and a Chromium browser. All three use the system lookup: their secure-DNS settings do not skip it. The node's leaf already carries `<hash>.idknet` and `*.<hash>.idknet` under the personal CA.

### Name lookups through the tunnel

The official WireGuard apps have no setting for "look up only `.idknet` here". While the tunnel is on, they send **every** name lookup to the tunnel's DNS server, the node. The node answers `.idknet` and passes other names on. A test with a Pixel and an iPad confirmed this on both: the tunnel carried only traffic to the node, but every lookup went to the node.

- **The cost:** when the node is down, or its public address changes, the device can not look up any name. Most apps stop until you turn the tunnel off. The test showed this on both phones.
- **Privacy does not change.** Your own node sees the names, and then your usual resolver sees them, as before.
- **The Mac has another way:** a tunnel config with no DNS server, plus the resolver file. Only `.idknet` lookups then go to the node.
- **The iPhone has another way:** a profile with a DNS setting for `.idknet` only. Apple requires DNS over TLS or DNS over HTTPS for it, so the node must serve one of them. The profile can ride with the CA in one `.mobileconfig`.
- **Android has no other way.** It has no DNS setting for one domain.

**The node must answer "do you have encrypted DNS?" itself.** A device asks its DNS server for `_dns.resolver.arpa` to find an encrypted version of it. If the node passes that question on, the outside resolver names itself, and the device may move every lookup there and stop asking the node. The node answers "no such name" for `resolver.arpa`.

**A second DNS server in the tunnel config** (the node first, then a public resolver) gave these results:

| | iPad | Android (Pixel) |
|---|---|---|
| Node up | `.idknet` and other names work | `.idknet` fails while Private DNS is on (the default): Android sends every lookup to the public resolver, which offers encrypted DNS |
| Node down | Other names work; `.idknet` fails | Other names work |
| Node back up | `.idknet` fails until you turn the tunnel off and on, because the device keeps the public resolver's "no such name" | — |

So the second DNS server helps on an iPhone or iPad, and breaks `.idknet` on Android.

Other ways to soften the cost:

- **A Duck DNS name as the tunnel's address,** for owners who chose Duck DNS. The apps look up the name each time the tunnel starts, so a new public address does not break the tunnel.
- **Turn the tunnel on only for `.idknet`.** An iPhone profile can start the tunnel only when an app connects to an `.idknet` name. Android has no such rule. Not tested.
- **Our own phone app** with a resolver on the phone, as Tailscale does. It is the only clean fix on Android. Most work; later, if needed.

### Setup notes from the test

- **On iOS, the "Allow" button for a new VPN configuration is on the left,** and "Don't Allow" is on the right. Tapping "Don't Allow" gives the error "Reading or writing the configuration failed". The walkthrough must say "tap Allow".
- **The Mac WireGuard app imports a file only;** it has no QR scanner. The admin panel offers a `.conf` download next to the QR code.
- **Each device needs its own tunnel keys.** Two devices with the same keys take the tunnel from each other.
- **Every browser on an iPad uses the system lookup,** so Vivaldi and Safari behave the same. The iPad test ran in Vivaldi.

### Other findings

- **Android ignores the CA's name limit.** On Android, a trusted personal CA can vouch for any website. The trust walkthrough must say so.
- **Android apps may refuse the personal CA.** Android browsers trust a CA you install; most Android apps do not. Check each client on a real phone.
- **The app's name needs port 443.** An app writes its URLs with no port. Publish port 443 on the tunnel and home network to the admin door, which sends your own `<svc>.<hash>.idknet` to the owner routing. Never forward 443 on the router.
- **Docker Desktop on a Mac keeps port 443 on the Mac.** Its default opens a port below 1024 only for the Mac itself, so a phone on the home network gets "can't connect". Settings → Advanced → "Allow privileged port forwarding to external machines" opens it to the home network.
- **The owner routing must stream.** The relay between nodes reads a body into memory and stops at 1 MB. Your own uploads and live updates must not use that code.
- **Anyone on the tunnel or home network sees the app's logged-out pages,** such as its sign-in page. The runbook says so.
- **The tunnel needs one forwarded UDP port.** The router must forward it, or the UPnP sidecar asks for it.

</details>

<details>
<summary>Why it works this way</summary>

**D11 — Resolution-first owner access (2026-07-24, active).** Make `.idknet` resolve on enrolled devices (LAN DNS at home, WireGuard to your own node on the road), folded into device enrollment. *Reason:* the two-origin problem is a resolution problem, not a rewriting problem. Resolution is app-agnostic; rewriting is fragile per app, and a bundled client per service does not scale. The extra cost is small and sits next to work already accepted (device enrollment, CA trust), with no third party. *Rejected:* door-side origin rewriting and media proxy (R-a) as the primary path (brittle for SPAs, WebSockets, OAuth); bundled per-service clients (R-b) as primary; public domain or DuckDNS as standard (violates the no-central-services value; opt-in only). *Cost to reverse:* moderate. It is a strategy plus new node infrastructure, not shipped code; reversing falls back to R-a/R-b. The `.idknet` SANs and apex routing are wanted for federation anyway.

**D15 — One kind of device: a trusted device gets the tunnel, and its tunnel address is its sign-in.** You add a device in one step in Settings. The step makes the trusted device, its tunnel keys, and on an iPhone or iPad the CA. On Android, the CA stays a separate install, because Android does not take it in a bundle. WireGuard drops a packet whose source address does not match its key, and the tunnel shares the gateway's network, so the gateway sees the device's own tunnel address (for example `10.77.0.5`). A request from an active device's tunnel address counts as that device. Nothing in the traffic changes, and apps do not see it. The device can open services and make friends with no password. The password still guards the risky actions: the password change, devices, the CA, and blocking or removing a friend. Revoking a device stops its tunnel and its access in one action. The road screen retires: a device away from home opens the same admin pages as at home. You set up the node once at the LAN address. After that, the admin page, the app (PWA), and the services use `.idknet` names. The CA comes with the first app that needs its own name, so the easy mode still covers the admin page, friends, and apps under a path. *Reason:* two ways in, one for managing the node and one for using the apps, are hard to explain and to secure. The tunnel already identifies each device, so it is the cheapest sign-in. *Costs:* the node makes the device's tunnel key and shows it in the QR code, so the key does not stay only on the device; the node keeps only the public half. Native Android apps do not trust a CA that you install, so on Android only the browser opens an app with its own `.idknet` name. While the tunnel is on, every name lookup goes to the node (see "Name lookups through the tunnel"). *Rejected:* a services list at a reserved `.idknet` name for devices that are not trusted; a device that is not trusted should not see your services. Two separate paths, a trusted device and a tunnel device; the one reason for two paths is a phone that can not keep the tunnel on, and the ways to soften name lookups answer that better. *Cost to reverse:* moderate; the tunnel and the trusted devices exist on their own, and this decision joins them.

**D16 — An app can have a public name you own, as an opt-in.** When you add an app, you can give it a public name, such as `social.yourname.duckdns.org`, instead of its `.idknet` name. Duck DNS is the first provider. A domain you own can follow. *What it gains:* no device needs the CA, and native Android apps work. The node gets a Let's Encrypt wildcard for the name through the DNS-01 check it already uses. Duck DNS holds only one TXT record, so the wildcard needs its own certificate. A wildcard also keeps the app names out of the public certificate logs. *Access stays friends-only. Only the name is public:*

- Your devices reach the app through the tunnel. The tunnel's DNS answers the public name with the node's tunnel address. You never forward port 443, so nothing answers the name from the internet.
- Your contact card carries the app's public name. A friend's node answers that name inside its own network and sends the traffic through its egress door to your friends' door. Signatures, blocks, refuse lists, and limits still apply.
- A friend's node that is set up wrong sends the app to the public internet, finds nothing, and fails. It fails closed.
- Public DNS shows the name and your home IP.

*The name is permanent for that app.* GoToSocial and Mastodon put their name into every account, post, and follow, and they can not change it later. To move, you start a new app at the new name and move your account. As far as we know: your followers' servers follow the new account, your follows, blocks, and lists move by export and import, your posts stay on the old app, and the old name must still work when you move. PeerTube can not move a channel. These points need a check in each app's docs. Settings says: "Permanent for this app. To move later, start a new app at the new name and move your account. Your posts stay on the old app." *Reason:* some owners do not want to change a CA on each phone. For them, a permanent public name is an acceptable cost. *Relation to D11:* D11 rejected a public domain or Duck DNS as the standard, and allowed it as an opt-in. This is that opt-in. The `.idknet` name stays the default, because it comes from your node's key and depends on no one. *Cost to reverse:* low for the node; an app that already uses a public name keeps it.

**Superseded: the federation design's abroad-web answer (design D1, 2026-07-12).** That design kept the instance on `<hash>.idknet` and reached it abroad through a door that rewrote origins and proxied media (R-a), with a bundled Mastodon-API PWA client (R-b) as a follow-up. The tension it solved: the instance bakes its domain into actor IDs, media URLs, and OAuth `redirect_uri`, and a public domain loses topology scoping. D11 replaces it; R-a/R-b survive only as the deferred no-tunnel fallback on [Federated apps (Mastodon-style social)](./mastodon.md "mastodon").

**D3 — Host-owning apps get a dedicated-port door (active, demoted to fallback by D11).** Apps such as Mastodon root their assets, API, WebFinger, and OAuth at `/` and cannot live under `/<name>/` (Mastodon #5089 closed won't-do; GoToSocial has no base-path option). A subdomain would give an origin too, but before resolution-first the owner's devices could not resolve `.idknet`, and `.idknet` host-routing is peer-gated. A port on the gateway's reachable host needed no new DNS and no wildcard cert, under owner auth. The door is `buildServiceDoorApp` next to the app builders in [app.ts](../../gateway/server/src/app.ts); it must never bind to a public listener. *Rejected:* path prefix for everything; public-subdomain routing (needs public wildcard DNS and cert); exposing the app directly. *Cost to reverse:* moderate, cheap while unbuilt.

**D9 — The door is owner-only (echoes federation design D6).** The door needs an idk-net session (admin or trusted device), never a peer and never public. Native Mastodon apps cannot pass it; they would need an `access_public` mode guarded only by the app's login, which is a loud per-service opt-in, never a default. *Cost to reverse:* moderate; a public mode would be additive, but every reuse assumes owner-only.

**A Duck DNS name as the WireGuard endpoint is opt-in only.** Duck DNS is an outside service, so the node must work without it. WireGuard looks the name up only when the tunnel starts.

</details>

## Tasks

- [x] Route an owner's `<svc>.<hash>.idknet` request to the local service (M1.2)
  - [x] Parse the bare apex and `<svc>.<hash>.idknet` in the shared host parser ([idknet-host.ts](../../gateway/server/src/proxy/idknet-host.ts))
  - [x] Decide the owner routing target with `resolveOwnerServiceTarget`, rejecting other hashes, the apex, unknown services, and malformed hosts
  - [x] Bind the routing to a device-reachable, non-public listener (LAN or WireGuard) in `index.ts` **[H]**
    - [x] Publish port 443 on the node to the admin door, with the port in a setting (`IDK_APPS_HTTPS_PORT`), and say in the setup guide never to forward it **[H]**
    - [x] Send a request for the node's own `<svc>.<hash>.idknet` on the admin door to the owner routing, and every other request to the admin app
  - [x] Route self-authing services straight through with no idk-net gate; keep the door and session only for authless services **[H]**
  - [x] Stream request and response bodies on the owner routing, with WebSockets and no 1 MB limit
  - [x] Add an integration test that sends requests with the `.idknet` Host header
- [/] Resolve `.idknet` on a computer at home, as a shortcut (M1.3; see [DNS](../../dns/README.md "dns"))
  - [x] Check that one resolver file on a Mac makes Safari, Firefox, and a Chromium browser open a `.idknet` name
  - [ ] Make CoreDNS answer `.idknet` with the node's LAN IP for LAN clients, not `10.10.0.10` **[H]**
  - [ ] Document the one resolver file for a Mac, and open an app's name from that Mac **[H]**
  - [ ] Ship a `/etc/resolver/idknet` installer for macOS, plus systemd-resolved and NRPT notes for Linux and Windows
  - [>] Document the node-as-LAN-resolver option with router and DHCP guidance
- [/] Reach services from a phone through a WireGuard tunnel to the node, at home and on the road (M2)
  - [x] Test the tunnel on an iPad and an Android phone with a throwaway server: traffic split, name lookups, a second DNS server, and the node down **[P]**
  - [x] Answer `resolver.arpa` on the node's tunnel DNS with "no such name", so devices do not move to an outside encrypted resolver
  - [x] Offer each tunnel as a `.conf` download next to the QR code, with its own keys for each device
  - [x] Add a WireGuard interface and listener to the node (compose and config) **[H]**
  - [ ] Forward the tunnel's UDP port: router guidance, and the UPnP sidecar when it is on **[H]**
    - [ ] Check the UPnP sidecar's UDP mapping on a real router **[H]**
  - [x] Add, list, and revoke owner-device WireGuard peers
  - [x] Push DNS over the tunnel so `.idknet` resolves to the node's tunnel IP
  - [x] Route tunnel traffic to services on the node
  - [x] Add a device on the admin page: a QR code, a `.conf` download, and the setup notes for each platform
  - [ ] Check on the Pixel that Private DNS set to Automatic keeps `.idknet` working with the node as the only DNS server **[P]**
  - [ ] Show the tunnel config as a QR code for the official WireGuard apps, and post from a phone on cellular **[P]**
  - [ ] Check on a real Android phone and a real iPhone which client apps accept the personal CA **[P]**
  - [ ] Grant owner access to traffic that arrives on the tunnel, for authless services
  - [ ] Publish the new WireGuard endpoint through existing discovery (contact card, phones-home) when the node IP changes
  - [ ] Update the device's WireGuard `Endpoint` from abroad (companion app, re-issued QR, or push) and re-handshake **[P]**
- [ ] Make CA trust and `.idknet` resolution one guided step per device (M1.4)
  - [ ] Show a per-platform "trust this CA" walkthrough in the admin UI
  - [ ] Generate an iOS `.mobileconfig` with the CA cert and the WireGuard payload **[P]**
  - [ ] Ship a desktop installer that adds the CA to the trust store and writes the resolver config
  - [ ] Deliver the bundle at enrollment (QR → download) and confirm "trusted once, resolves `.idknet`" on each platform **[P]**
- [>] Answer DNS over TLS or HTTPS on the node, so an iPhone profile sends only `.idknet` lookups to the node
- [x] Decide how the browser authenticates to the `.idknet` origin: the device's tunnel address is its sign-in, and an app with its own login keeps it (D15)
- [ ] Add a device in one step: a trusted device with the tunnel (D15)
  - [ ] Add the trusted device, its tunnel keys, and on an iPhone or iPad the CA, in one "Add a device" step in Settings
  - [ ] Treat a request from an active device's tunnel address as that device, with what a device session can do
  - [ ] Keep the password for the password change, devices, the CA, and blocking or removing a friend
  - [ ] Revoke the device and its tunnel in one action
  - [ ] Install the app (PWA) from `<hash>.idknet` after the first setup at the LAN address, and open the admin page and services at `.idknet` names
  - [ ] Ask for the CA in Settings when you add the first app with its own `.idknet` name
  - [ ] Retire the road screen (see [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices"))
- [ ] Give an app a public name you own, as an opt-in (D16)
  - [ ] Check in the GoToSocial, Mastodon, and PeerTube docs how an account moves to a new name, and what moves with it
  - [ ] Answer a Duck DNS name under yours with the node's tunnel address on the tunnel DNS, get its Let's Encrypt wildcard, and open an app at that name from a phone with no CA **[P]**
  - [ ] Choose the name when you add the app, with the "Permanent for this app" warning
  - [ ] Carry the app's public name on the contact card
  - [ ] Answer a friend's public app name inside your node, and send it through the egress door
  - [ ] Accept a domain you own, with a link to the DNS provider's docs for DNS-01
- [x] Decide the way in at home: the WireGuard tunnel on every device; the Mac resolver file is a shortcut, and the node as LAN resolver is deferred
- [x] Decide how a phone resolves `.idknet` at home: the tunnel everywhere
- [ ] Decide the fate of the port door and one-time ticket: keep deferred as the no-resolution fallback for authless services (recommended), demote, or replace
- [ ] Decide whether origin rewriting and the bundled client (R-a/R-b) stay as an optional fallback or are dropped for federated apps (recommended)
- [x] Decide the WireGuard client footprint: the official apps plus a QR code, with no companion app for now
- [ ] Decide how to soften name lookups through the tunnel: a second DNS server on iPhone and iPad only (recommended, from the test), a Duck DNS endpoint, the tunnel on only for `.idknet`, or our own phone app
