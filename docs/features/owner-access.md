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

- **In the private mode, WireGuard is the way into services on every device**, at home and on the road. The easy mode needs no tunnel (D16). One way in is easier to explain and to secure. Each device installs the official WireGuard app and scans a QR code from the admin panel. The tunnel can turn on by itself when an app needs it.
- **The tunnel carries only traffic to the node.** Websites and other traffic go direct. The tunnel config sets this (`AllowedIPs` lists the node's tunnel address only).
- **Each device trusts the personal CA one time, when it first needs it.** An app with its own `.idknet` name needs the CA. The admin page, friends, and apps under a path also work without it, at the public address. In the easy mode, no device needs the CA (D16).
- **The tunnel is a way in, not a sign-in** (D15). A password sign-in made through the tunnel works only through that device's tunnel, so a revoke ends it. Trusted devices and the road screen stay. The tunnel belongs to the private mode.
- **The trust mode is the one choice** (D16). The private mode keeps `.idknet` names, the personal CA, and the tunnel. The easy mode gives the road screen and every app a public name under your Duck DNS name, and the admin page a name that points to your home network, all with Let's Encrypt, and needs no tunnel and no CA. An app keeps its name.
- **Each node tells its friends its trust mode** (D17). You can stop social federation with a friend's node that is in the easy mode, and keep the guestbook and the messenger.
- **In the easy mode, the admin page stays on the home network**, and one trust at the bare Duck DNS name gives you the road screen and your apps on the road (D18). In the private mode, the tunnel stays the way in.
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

**D15 — The tunnel is a way in, not a sign-in. A password sign-in made through the tunnel works only through that device's tunnel.** Three things stay separate, as before. The password signs you in to the admin page. A trusted device signs in the road screen through the public door, and you revoke it in Trusted devices. The tunnel is the network path to your node, and you revoke it in the tunnel list. When you sign in with the password through the tunnel, the session names the tunnel device, and the admin door accepts it only through that device's tunnel. A sign-in through the tunnel from an address with no active device is refused, so every password cookie made on the tunnel is tied to a device. So a revoke ends the device's tunnel and its sign-in at once, and a copied cookie does not work on the home network. A sign-in on the home network is not tied to a device. The road screen stays: an owner with Duck DNS and Let's Encrypt and no CA reaches the node from the road only through it, and in the easy mode it moves to the bare Duck DNS name, with your apps (D18). *Reason:* WireGuard binds a device's tunnel address to its key, so the door can tell which device a request came through, from the socket alone. Tying the sign-in to it closes the gap where a revoked phone kept a 7-day session. *Rejected:* the tunnel address alone as the sign-in, with no password and an allowlist of actions. A review showed that it signs in every app and process on the device, not only its browser. A malicious app could add a friend that outlasts a revoke, a page from another site could reach a path service as you, and the guestbook and the messenger check the cookie themselves, so they would not work. A short second password step for admin changes: it adds a step to each change for little gain. *Cost to reverse:* low; the claim and the device check are small. *Scope:* D15 holds wherever a device uses the tunnel. The easy mode does not need the tunnel, and D18 says how you use the road screen and your apps from the road there. The admin page stays on the home network.

**D16 — The trust mode is the one choice. The easy mode gives every app a public name, and the tunnel is optional in the easy mode.** Settings has one choice, under "How your devices trust your node". There is no choice for each app, and adding an app never asks about names.

- **The private mode** is the default. Your names are `.idknet` names, each device installs your personal CA, and your devices reach the admin page and your apps through the [Owner tunnel](../../gateway/server/src/owner-tunnel/README.md "owner-tunnel") (D11, D15).
- **The easy mode** is one opt-in that turns on all of these together: a Duck DNS name, Let's Encrypt, a public name for the road screen and every app, your apps and the road screen from the road with one trusted device's key, and the admin page at the admin name on the home network (D18). No device needs the tunnel or the CA. The tunnel stays available in the easy mode, for apps that do not run in a browser (D19). Your names point to your home node and to nothing else.

*Names.* Each app gets the name `<app>.<duck>.duckdns.org`, such as `guestbook.alice.duckdns.org` or `social.alice.duckdns.org`. The node stores the name with the app when you add it in the easy mode, and never changes it after that. An app added before the easy mode keeps only its `.idknet` name. The node gets a Let's Encrypt wildcard for `*.<duck>.duckdns.org` through the DNS-01 check that it already uses. Duck DNS holds only one TXT record for each name, and the node's first certificate proves `<duck>.duckdns.org` too, so the node gets the two certificates one after the other. A wildcard also keeps the app names out of the public certificate logs. Public DNS still answers each name with your home address. The bare `<duck>.duckdns.org` stays the name that friends and the road screen use.

*Providers.* Duck DNS is the first provider, not the only one. A domain you own works the same way later: the node proves it with DNS-01, and Settings links to your DNS provider's docs, with no presets for each provider. The node must also keep the name pointed at your home address. Duck DNS does this today. For another domain, the provider's own dynamic DNS or your own updater does it.

*Public app access.* In the easy mode, your apps answer on the internet at their public names, on port 443, through a public apps door. Only your own devices get in (D19), and no tunnel is needed. The public apps door answers only app names, never the admin pages. Federation still goes only through the friends' door. The admin door holds port 443 in the container and on the home network, and it must never go public. So the public apps door listens on its own port, 8446, and the router's external port 443 goes there. Until the router forwards it, an app answers at its public name only on the home network: a device asks for the name on the node's LAN address (with `curl --resolve` or a hosts entry), and the admin door routes it to the app with the same rules as `<app>.<hash>.idknet`.

*Recovery.* In the easy mode, the admin door stays on the home network at the LAN address (port 8444), with the password, as today. If the domain or the provider fails, you still reach the admin page at home. Your devices do not have the CA in the easy mode, so the browser shows a certificate warning there. You accept it once, to recover.

*The warning on the easy-mode choice.* One set of warnings, before you turn it on:

- "Your apps get names under `<duck>.duckdns.org`. An app keeps its name. To move it later, you move your account to a new app."
- "Your apps' names are public. Only your trusted devices can open them."
- "Trust each device at home first. From the road, only a trusted device opens your apps and the road screen. The admin page works only at home."
- "If your name stops working, open the admin page at home at its LAN address, and accept the certificate warning once."

*An app keeps its name.* GoToSocial and Mastodon put their name into every account, post, and follow, and they can not change it later. To move, you start a new app at the new name and move your account. As far as we know: your followers' servers follow the new account, your follows, blocks, and lists move by export and import, your posts stay on the old app, and the old name must still work when you move. PeerTube can not move a channel. These points need a check in each app's docs.

*Changing modes later.* New apps follow the new mode. Existing apps keep their names: the admin door still routes a stored public name after you leave the easy mode or pick a new Duck DNS name. The wildcard covers only the current Duck DNS name, so an app under an old name then shows a certificate warning, until the node keeps a certificate for each name that an app still uses.

*Reason:* some owners do not want to install a CA and a tunnel on each phone. For them, permanent public names are an acceptable cost. One choice is easier to explain than a choice for each app. *Relation to D11:* D11 rejected a public domain or Duck DNS as the standard, and allowed it as an opt-in. The easy mode is that opt-in. The private mode stays the default, because its names come from your node's key and depend on no one. *Cost to reverse:* low for the node; an app that already has a public name keeps it.

**D17 — Each node tells its friends its trust mode.** Your node says whether it is in the easy (public) or the private mode in the contact card. A change reaches your friends the way other card changes do: the node sends the new card to each friend (`POST /peer-rpc/contact-card-update`), and tries again later for a friend that missed it (see [Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc")). On a friend's page, you see their mode. You can choose to stop social federation with a node in the easy mode, and keep the guestbook and the messenger. *Reason:* a node in the easy mode has its apps' names in public DNS and its apps doors on the internet, and some owners do not want their social posts on such a node. The mode is the friend's statement, not proof. That matches the trust model: you trust a friend as a person. *Cost to reverse:* low; one card field and one setting for each friend.

**D18 — In the easy mode, the admin page stays on the home network. One trust and one app (PWA) at the bare Duck DNS name give you the road screen and your apps.**

- **The road screen and your apps.** The public apps door serves the road screen at the bare Duck DNS name, such as `https://alice.duckdns.org/`, the same name as the trust page and the device check (D19). You install the app (PWA) from there, and trust the device there once, with a code that you make at home. That one device key then opens the road screen and every app, at home and on the road. The road screen needs no password.
- **The admin page.** It answers only on the home network: at the admin Duck DNS name, which points to the node's LAN address and has a Let's Encrypt certificate, so no CA is needed, and at the LAN address. It needs your password, not a trusted device.
- **Links between them.** The admin page links to the road screen. The road screen links to the admin page at the admin name, and says the link works at home. It does not test the link: a test from a public name to a home address makes Chrome ask for local network access on each visit.
- **The app's address is the bare Duck DNS name with the outside port.** A browser keeps the app and the device key for one address. So a change of the outside port or of the Duck DNS name gives the app a new address: the installed app and its key stop working, and you trust each device again at the new address.
- **The private mode does not change.** The app comes from the admin address, the road screen talks through the friends' door, and the tunnel is the way in from the road (D15).

*Reason:* this is the simplest design that needs no CA and no tunnel: your apps and the road screen are what you use on the road, and you change settings at home. The admin page never faces the internet, so the password is never the only lock. *Rejected:* the admin page on the public name from the road, gated by a trusted device's key and then the password. It adds a second gate in front of the admin pages, and the admin page would share a site with your apps on the internet, for little gain. *Cost to reverse:* moderate; adding the admin page from the road later needs that gate.

**D19 — Each door lets in only the callers it is for, and decides by who calls, never by what the call looks like.** The friends' door lets in only your friends' nodes, by their node signature, as today. The apps doors let in only your own devices. A device proves that it is yours in one of two ways:

- **The device key and a cookie.** This works in every mode. You open an app by its name. The door sends the browser to your road screen, where the device key signs a one-time challenge. The browser comes back with a short-lived code, and the door sets a cookie for that app name, tied to the device. After that, the door checks the cookie on each request and removes it before the request reaches the app. A revoke in Trusted devices ends the device's cookies at once. Only clients that run in a browser can do this: the apps' own web pages, and web apps such as Phanpy.
- **The tunnel.** The device's WireGuard key is the proof, so the door needs no cookie, and any client works, also an app from an app store. The private mode needs the tunnel to reach your apps from the road. In the easy mode, the tunnel is optional and off until you add a device to it. Settings says why you might add it: for a client that does not run in a browser. In the easy mode, the tunnel's name lookups answer your apps' public names with the node's tunnel address.

*Reason:* the gateway never needs to understand an app's traffic, so a new app of any kind, such as federation, file sync, photos, or backups, plugs in with no changes to the doors. Your friends use their apps on their own node, so only you, and the people you give a trusted device, use the apps doors. *Rejected:* letting in anyone, guarded by each app's own sign-in, and refusing server-to-server calls by their headers or paths: a stranger's server can call an app that has no sign-in for such calls, such as an inbox, and each new app talks in its own way. A separate name for server-to-server calls: a name says where a call goes, not who sent it, and in federation the app's name is its identity. *Cost to reverse:* moderate; the door's check is one gate in front of every app.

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
  - [x] Check on the Pixel that Private DNS set to Automatic keeps `.idknet` working with the node as the only DNS server **[P]**
  - [x] Show the tunnel config as a QR code for the official WireGuard apps, and post from a phone on cellular **[P]**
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
- [x] Decide how the browser authenticates to the `.idknet` origin: the password, with a sign-in through the tunnel tied to that device, and an app with its own login keeps it (D15)
- [/] Tie the tunnel to your sign-ins (D15)
  - [x] Tie a password sign-in made through the tunnel to that device, so a revoke ends it and the cookie works nowhere else
  - [ ] Say why you are signed out when a sign-in made through the tunnel reaches the node some other way, such as on a Mac with the resolver file and the tunnel off
  - [x] Warn before you revoke the device that you are using, because it ends your own sign-in
  - [ ] Add a trusted device and its tunnel keys, and on an iPhone or iPad the CA, in one "Add a device" step in Settings
  - [ ] Install the app (PWA) from `<hash>.idknet` after the first setup at the LAN address, and open the admin page and services at `.idknet` names
  - [ ] Ask for the CA in Settings when you add the first app with its own `.idknet` name
- [/] Give every app a public name in the easy mode, with public access, under the one trust-mode choice (D16)
  - [ ] Check in the GoToSocial, Mastodon, and PeerTube docs how an account moves to a new name, and what moves with it
  - [x] Get a Let's Encrypt wildcard for `*.<duck>.duckdns.org` in the easy mode, one order after the other with the first certificate, renew it on the same rules, and show it in Settings ([renewal.ts](../../gateway/server/src/tls/renewal.ts))
  - [x] Send the wildcard to a caller that asks for `<app>.<duck>.duckdns.org`, one label deep, on both doors ([door-certs.ts](../../gateway/server/src/tls/door-certs.ts))
  - [x] Store each `host` app's public name when you add it in the easy mode, or when it becomes reachable by name, and show it in the Services list ([routes.ts](../../gateway/server/src/services/routes.ts), migration `0036_letsencrypt_wildcard.sql`)
  - [x] Add an app with "A name of its own" on the Services page, and open it at its public name in the easy mode ([Services.tsx](../../gateway/client/src/pages/Services.tsx))
  - [x] Route an app's stored public name on the admin door with the same rules as `<app>.<hash>.idknet`, also after a mode change or a new Duck DNS name, and refuse it on the friends' door ([owner-host.ts](../../gateway/server/src/proxy/owner-host.ts), [app.ts](../../gateway/server/src/app.ts))
  - [ ] Keep a Let's Encrypt certificate for each domain that an app's stored public name still uses, not only the current Duck DNS name
  - [ ] Warn before you change the Duck DNS name in the easy mode: your apps keep their names under the old one
  - [x] Open `https://guestbook.<duck>.duckdns.org/` from a Mac on the home network, with the name sent to the node's LAN address (`curl --resolve guestbook.<duck>.duckdns.org:443:<LAN address>`, or a hosts entry for a browser), and see the Let's Encrypt lock **[H]**
  - [/] Add a public apps door that answers only app names, never the admin pages: external port 443 in the easy mode, on a different internal port, because the admin door holds port 443 in the container ([public-apps-door.ts](../../gateway/server/src/proxy/public-apps-door.ts), port 8446)
    - [x] Let in only your own devices on the public apps door: a device-key check at the bare Duck DNS name, then a cookie for each app name, tied to the device, and removed before the request reaches the app (D19)
    - [x] End a device's app cookies when you revoke it in Trusted devices, within a few seconds
    - [x] Trust a device at the bare Duck DNS name on the public apps door: a trust page that redeems a one-time code from the admin page, and goes on to the device check
    - [x] Scan the enrollment QR code on the trust page with the phone's camera: the browser's own reader, or jsQR from the door
    - [x] Say in Settings, in the easy mode, to trust each device at the bare Duck DNS name, and open the trust page from the code's QR code
    - [ ] Serve the device check on the admin door too, for a home network whose name lookups send the bare Duck DNS name to the node's LAN address
    - [x] Pass the device check in a real browser on a phone, and open an app with the cookie **[P]**
    - [x] Revoke the phone, and see the door send it back to the trust page **[P]**
    - [ ] Say what to do when someone types an app's address with `http://`: the door speaks only HTTPS, so the browser shows "didn't send any data"
    - [ ] Use the same device-key check and cookie for `.idknet` app names in the private mode (D19)
    - [ ] Limit each caller on the public apps door, or drop GoToSocial's rate-limit exception for private addresses in the easy mode: every request reaches the app from the gateway's address
    - [x] Tie the Host to the TLS name (SNI) on the public apps door, so a caller can not ask for one name and reach another
    - [ ] Forward port 443 to the public apps door in the easy mode: router guidance, and the UPnP mapping when the sidecar is on **[H]**
    - [x] Use another outside port when another server at home already has 443: `IDK_PUBLIC_APPS_OUTSIDE_PORT`, and every link to an app or the trust page names it
    - [ ] Set the outside port in Settings, not only in `.env`
    - [x] Open an app at its public name from a phone on cellular, with no tunnel and no CA **[P]**
  - [ ] Decide how our own apps, the guestbook and the messenger, work at a public name: they read the admin sign-in cookie, which the public apps door removes, so today they show a blank page there
  - [ ] Keep the tunnel off in the easy mode until you add a device to it, and say in Settings that it is for clients that do not run in a browser, in a section that opens on a click (D19)
  - [ ] Answer your apps' public names with the node's tunnel address in the tunnel's name lookups, in the easy mode (D19)
  - [ ] Show the easy-mode warnings before you turn it on: an app keeps its name, your apps' names are public and only your trusted devices open them, trust each device at home first, and the LAN address for recovery
  - [ ] Create GoToSocial with its public name in the easy mode
  - [x] Keep each existing app's name when you change the trust mode; new apps follow the new mode (apps you add on the Services page; GoToSocial follows with the task above)
  - [ ] Accept a domain you own, with a link to the DNS provider's docs for DNS-01
  - [ ] Keep a domain you own pointed at your home address: the provider's own dynamic DNS or your own updater, with a link to the docs
  - [ ] Carry the app's public name on the contact card
  - [ ] Answer a friend's public app name inside your node, and send it through the egress door
- [ ] Tell your friends your trust mode, and choose per friend whether to federate with a node in the easy mode (D17)
  - [ ] Put the trust mode in the contact card, so a mode change reaches each friend as a card update
  - [ ] Show a friend's trust mode on the friend's page
  - [ ] Stop social federation with a friend's node in the easy mode, as your choice, and keep the guestbook and the messenger
- [/] Serve the road screen and your apps from one trust at the bare Duck DNS name in the easy mode, and keep the admin page on the home network (D18)
  - [x] Serve the road screen on the public apps door at the bare Duck DNS name, with no admin routes, so the app (PWA) installs from there ([public-apps-door-road.ts](../../gateway/server/src/proxy/public-apps-door-road.ts))
  - [x] Mark the page on the public apps door, so the app shows only the road screen, never asks the admin API, and sends a device with no key to the trust page ([road-only.ts](../../gateway/client/src/lib/road-only.ts))
  - [x] Serve the road screen's signed calls on the public apps door at the bare Duck DNS name, so the road screen talks only to its own address, with no CORS and no session cookie ([Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices"))
  - [x] Show your apps' public names on the road screen, and open them through the public apps door ([RoadApps.tsx](../../gateway/client/src/pages/RoadApps.tsx))
  - [x] After the trust page trusts a device, show links to the road screen and your apps
  - [x] Link from the admin page to the road screen, and from the road screen to the admin page when it can reach it
  - [ ] Install the app from the bare Duck DNS name on a real phone, and open the road screen offline from the saved copy **[P]**
  - [ ] Open the admin page from the road screen's link on the home network, with the admin door's port from `IDK_APPS_HTTPS_PORT` **[H]**
  - [ ] Warn in Settings, before a change of the outside port or the Duck DNS name, that each device must be trusted again at the new address
  - [ ] Show in Trusted devices where each device last signed in: the friends' door or the public apps door. Both count as the public door today.
  - [ ] Put the Host in the device's signed string, so a signed request for one door does not work on another door
  - [ ] Show "Can not reach your node" only when the node does not answer, not when the browser keeps another node's data for the same address
  - [ ] Say on the easy-mode choice that you trust each device at home first
  - [ ] Open the road screen and an app from a phone on cellular, from one trust, with no tunnel and no CA **[P]**
- [x] Decide the way in at home: the WireGuard tunnel on every device; the Mac resolver file is a shortcut, and the node as LAN resolver is deferred
- [x] Decide how a phone resolves `.idknet` at home: the tunnel everywhere
- [ ] Decide the fate of the port door and one-time ticket: keep deferred as the no-resolution fallback for authless services (recommended), demote, or replace
- [ ] Decide whether origin rewriting and the bundled client (R-a/R-b) stay as an optional fallback or are dropped for federated apps (recommended)
- [x] Decide the WireGuard client footprint: the official apps plus a QR code, with no companion app for now
- [ ] Decide how to soften name lookups through the tunnel: a second DNS server on iPhone and iPad only (recommended, from the test), a Duck DNS endpoint, the tunnel on only for `.idknet`, or our own phone app
