---
id: tunnel-options
title: Tunnel options
summary: Get a public address for your node when you cannot open a port on your router.
parent: guides
kind: guide
order: 4
aliases: [Tunnel options]
tags: [system/guides/tunnel-options]
---
# Tunnel options (when you can't open a port)

If your router can't port-forward (UPnP disabled, no admin access, CGNAT-style ISP), or you don't want to open one, a tunnel can give your node a publicly reachable address. This guide walks through the options idk-net works with and the real trade-offs of each.

## First: do you actually need a tunnel?

Try this order before reaching for a tunnel — each path is simpler than what comes after:

1. **`npm run upnp`** — if your router supports UPnP (most home routers do, but many ship with it disabled), this gives you automatic port forwarding without touching the router admin panel. Just run it in a terminal alongside `docker compose up`. See `package.json` script.
2. **Manual port forwarding** — log into your router admin (usually `http://192.168.1.1` or `http://192.168.0.1`), find the port-forwarding section, forward 8443 to your machine. Five minutes, no third party. The [Cross-Network Setup guide](CROSS_NETWORK_SETUP.md) walks through this.
3. **Tunnel** — if neither of the above works (CGNAT, locked-down network, etc.).

## Important: how tunnels affect your encryption story

idk-net encrypts peer traffic with TLS. Your friends' nodes get your node CA from your contact card, and on every connection they trust only that CA. They ask for your `node.<hash>.idknet` name, and your node answers with a certificate that the node CA signed.

**Some tunnels preserve this. Some don't.** It comes down to where TLS is decrypted:

```
Peer A ───TLS─── Your node     (end-to-end, node CA pinning works)

Peer A ───TLS─── Tunnel ───TCP─── Your node     (TCP-passthrough tunnels: pinning works)

Peer A ───TLS─── Tunnel ──plain HTTP── Your node     (HTTP-terminating tunnels:
                                                       friends' nodes refuse the tunnel's
                                                       certificate)
```

Tunnels in the second camp (TCP-passthrough) keep your peer-to-peer encryption end-to-end — the tunnel just forwards bytes it can't decrypt. Tunnels in the third camp (HTTP-terminating) terminate TLS at the relay edge with the relay's own certificate. Your friends' nodes trust only your node CA, so they refuse that certificate, and calls between nodes fail. Such a tunnel can still carry your own browser to your node, but the relay operator can read that traffic. For friends, use a TCP-passthrough tunnel.

If you're going to use a tunnel, **prefer TCP-passthrough**.

## Options

### bore (recommended for TCP passthrough)

- **GitHub:** https://github.com/ekzhang/bore
- **License:** MIT
- **Trust profile:** Public relay (`bore.pub`) run by one person (Eric Zhang); self-hostable on any VPS
- **TLS termination?** No — raw TCP passthrough; your node CA pinning still works
- **Stable hostname?** No on the free public tier (random port per session); yes if you self-host
- **Install:** `cargo install bore-cli` (Rust binary)

```bash
bore local 8443 --to bore.pub
```

That prints a line like `connected to bore.pub, listening at bore.pub:34521`. In Settings, under Public address, choose Public IP or name. Put `bore.pub` in the Public IP or name field and `34521` in the Port field, and click Save address. Your node sends its new card to your friends.

**Real caveat:** the assigned port changes every time you reconnect. If your laptop sleeps or bore restarts, you get a new port and your contact card is stale until you update it. Workable for testing or temporary use; painful for "set and forget." For a stable port, self-host `bore server` on a $5/month VPS (one-line install, official Docker image available).

### Tor hidden services (most decentralized)

- **Project:** https://www.torproject.org/ (non-profit)
- **License:** BSD
- **Trust profile:** Decentralized — no single operator; routed through volunteer-run Tor relays
- **TLS termination?** No — Tor's circuit layer is below your TLS, so end-to-end TLS with node CA pinning passes through unchanged
- **Stable hostname?** Yes — the `.onion` address derives from your private key and is stable forever
- **Install:** Most distros have `tor` packaged; or run as a Docker sidecar

Configure Tor to expose your local port:

```
# /etc/tor/torrc
HiddenServiceDir /var/lib/tor/idk-net/
HiddenServicePort 443 127.0.0.1:8443
```

After Tor reads the config, your `.onion` address appears in `/var/lib/tor/idk-net/hostname`. In Settings, under Public address, choose Public IP or name. Put `yourlonghash.onion` in the Public IP or name field and `443` in the Port field, and click Save address.

**Real caveat:** latency. Tor circuits go through 3 hops by design; expect 2-5 seconds extra per request. Fine for guestbook-style social features and federation; less fine for anything you'd want to feel instant. Some networks block `.onion` resolution entirely (corporate WiFi, some ISPs), so peers in those environments can't reach you.

The strongest values match for the project's "no centralized services" stance — and the one option that gives you a stable, free, publicly-reachable address without a third-party operator.

### Cloudflare Tunnel (easiest UX, biggest trust ask)

- **Docs:** https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/
- **License:** Client (`cloudflared`) is open source; everything server-side is Cloudflare-proprietary
- **Trust profile:** Cloudflare, Inc. — a massive corporation that handles a significant fraction of internet traffic globally
- **TLS termination?** Yes — peers connect to Cloudflare's TLS edge; Cloudflare decrypts and forwards plaintext to your tunnel
- **Stable hostname?** Yes — Cloudflare assigns you a stable `*.trycloudflare.com` subdomain, or use your own domain
- **Install:** `brew install cloudflared` (Mac), `cloudflared` package on Linux, free Cloudflare account required

```bash
cloudflared tunnel --url https://localhost:8443
```

**It does not work for friends.** Cloudflare answers with its own certificate, and your friends' nodes trust only your node CA, so they refuse it. Cloudflare Tunnel can carry only your own browser to your node, and Cloudflare can read that traffic. For friends, choose a TCP-passthrough tunnel.

### Tailscale Funnel (middle ground)

- **Project:** https://tailscale.com/kb/1223/funnel
- **License:** Tailscale client is open source; coordination server is closed source (Headscale is the OSS community alternative)
- **Trust profile:** Tailscale, Inc. — startup, smaller than Cloudflare but commercial
- **TLS termination?** Yes — Tailscale terminates TLS at the funnel edge
- **Stable hostname?** Yes — `*.your-tailnet.ts.net` subdomain
- **Install:** Tailscale client + free personal-use account

```bash
tailscale funnel 8443
```

**It does not work for friends,** for the same reason as Cloudflare: Funnel answers with its own certificate. Tailscale Inc. is the operator. The coordination server (the part that holds your tailnet state and authenticates devices) is closed-source — Headscale is a community-maintained OSS alternative if you want to self-host that piece. Better values posture than Cloudflare; significantly worse than bore-self-hosted or Tor.

### localtunnel (legacy / development use)

- **GitHub:** https://github.com/localtunnel/localtunnel
- **License:** MIT
- **Trust profile:** Community project + single-operator free relay (`localtunnel.me`); reliability has been variable over the years
- **TLS termination?** Yes — relay terminates TLS with its own cert
- **Stable hostname?** Subdomain requestable (`--subdomain mynode`); not guaranteed-available
- **Install:** `npm install -g localtunnel`

```bash
lt --port 8443 --subdomain mynode
```

**It does not work for friends,** for the same reason as Cloudflare. It has an open-source operator, but a small-team-run free relay. Reliability has historically had ups and downs. Reasonable for development and quick testing, not great for the place you want your federated identity to live for years.

### Self-hosted alternatives

If you have access to a $5/month VPS (or any always-on machine with a public IP and an open port), you can run your own tunnel server. This is the path with the cleanest values story: no third-party operator at all.

- **bore self-hosted:** `bore server --secret your-shared-secret` on the VPS; `bore local 8443 --to your-vps.example.com --secret your-shared-secret` on your home machine. Stable port, TCP passthrough, your infra.
- **frp** (https://github.com/fatedier/frp): more configurable, supports TCP and HTTPS modes.
- **chisel** (https://github.com/jpillora/chisel): HTTP-tunneled but you control both ends.

## Quick decision tree

```
Friends need a TCP-passthrough tunnel:
├─ Can you tolerate Tor latency?            → Tor hidden services
├─ Comfortable with VPS + self-host?        → bore self-hosted / frp in TCP mode
└─ Just testing, OK with random ports?      → bore.pub free tier

Cloudflare Tunnel, Tailscale Funnel, and localtunnel terminate TLS,
so they carry only your own browser, never your friends' nodes.
```

## What to do once your tunnel is up

1. The tunnel gives you a URL (or onion address). Copy it.
2. Go to your node's admin Settings page (`https://localhost:8444/admin/settings`, or whatever you're using).
3. Under **Public address**, choose **Public IP or name**. Put the tunnel's name in the **Public IP or name** field and its port in the **Port** field, and click **Save address**.
4. Your node sends its new contact card to your friends' nodes, so they use the tunnel URL instead of your home IP. A new friend gets the tunnel URL in your code.

If you're using a TCP-passthrough tunnel (bore, Tor, frp in TCP mode), your peers' node CA pinning will still work and you're done. If you're using an HTTP-terminating tunnel (Cloudflare, Tailscale, localtunnel), the tunnel shows its own certificate, which your node CA did not sign. Your friends' nodes trust only your node CA, so their calls to you fail.
