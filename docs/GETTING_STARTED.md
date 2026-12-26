---
id: getting-started
title: Getting started
summary: Run a node and use it, from first boot to reading a friend's guestbook.
parent: guides
kind: guide
order: 1
aliases: [Getting started]
tags: [system/guides/getting-started]
---
# Getting Started

How to run an idk-net node and actually use it — from `docker compose up` to swapping codes with a friend and reading their guestbook.

This is the middle of the road. The [README](../README.md) gets you booted in six lines; [CROSS_NETWORK_SETUP.md](CROSS_NETWORK_SETUP.md) walks two people through peering across the internet. This guide covers everything in between: what each screen is for, what the words mean, and what to do when something looks wrong.

---

## 1. What you need

- A computer that can stay on — a Raspberry Pi 5, an old laptop, a NAS, a cheap VPS. Anything that runs Docker.
- **Docker** and **Docker Compose**. (No Docker? See [NON_DOCKER_SETUP.md](NON_DOCKER_SETUP.md) — it works, it's just more steps.)
- A LAN. Everything in sections 2–6 works entirely on your home network. You only need to think about routers and public IPs when you want to reach a friend on a *different* network (section 8).

You do **not** need a domain name, an account with anyone, or a certificate authority.

---

## 2. Get the node running

```bash
git clone https://github.com/method-run/idk-net.git
cd idk-net
cp .env.example .env

# Required. The node refuses to boot without a strong value.
echo "IDK_JWT_SECRET=$(openssl rand -hex 32)" >> .env

docker compose build
docker compose up -d
```

That brings up five containers:

| Container | What it does |
| --- | --- |
| `gateway` | The front door. Identity, trust, auth, routing, admin UI. |
| `gateway-db` | Postgres for the gateway. |
| `guestbook` | The demo service — a shared wall your friends can post to. |
| `guestbook-db` | Postgres for the guestbook. Separate on purpose; services never share a schema. |
| `dns` | CoreDNS, resolving `.idknet` names *inside* the Docker network. |

Check they're up:

```bash
docker compose ps
docker compose logs -f gateway
```

A healthy gateway logs four listeners. That's not a bug — see the next section.

### The five doors

This trips people up, so it's worth being explicit. The node has five doors, and they are **not** interchangeable:

| Port | Who it's for | Forward it on your router? |
| --- | --- | --- |
| **8443** | Other people's nodes. Peer traffic, HTTPS, signature-authenticated. | **Yes**, TCP. |
| **8444** and **443** | You. The admin dashboard and your own services. Port 443 goes to the same door, for your apps by name. | **No. Never.** |
| **8446** | You, in the easy mode. Your apps at their public names, for your trusted devices only. In the private mode it answers nothing. | Only in the easy mode: forward the router's external port **443** to it. |
| **8080** | Legacy plain-HTTP peer traffic, for a friend whose endpoint is `http:`. | Only if you have such a peer. |
| **51820** (UDP) | Your own phones and computers, through the [Owner tunnel](../gateway/server/src/owner-tunnel/README.md "owner-tunnel"). | **Yes**, UDP, to use your apps on the road. |

The admin door<sup>[?](./glossary.md#admin-door "glossary")</sup> is safe because nothing outside your home can reach it, not because the node checks addresses. Docker rewrites the source address of every connection, so an address check would not be reliable. Leaving 8444 and 443 unforwarded is the lock. Treat it that way. See [Admin door](./features/admin-door.md "admin-door").

The tunnel is how the admin door is reachable from outside, and only for your devices. Each device has its own WireGuard key, which you add on the admin page. Without a key, the UDP port answers nothing. To add a device, open Settings → "Tunnel for your devices".

---

## 3. First boot: claim your node

Open **`https://<your-node's-LAN-IP>:8444/admin/`** from a device on the same network. (On the node itself, `https://localhost:8444/admin/`.)

Your browser warns you about the certificate. That's expected: the node made its own certificate at first boot, and your browser has never heard of it. Click through the warning. Later, in Settings, under **How your devices trust your node**, you make your devices trust the node, so the warning stops. See [TLS certificates](../gateway/server/src/tls/README.md "tls").

You land on the **Welcome** page. **Pick a node name and an owner password.** The password is the only password in the system; there are no accounts, no email, no recovery flow. If you lose it, you re-provision the node. Use a password manager.

The node name is what your friends see next to your posts. You can change it later in Settings, under **Node name**. It is cosmetic and not a security boundary — anyone can call themselves anything. Your real identity is the key pair, below.

---

## 4. Your identity and your code

On first boot the node generated two key pairs: **Ed25519** and the post-quantum **ML-DSA-87**. The private halves are encrypted at rest and never leave the node. The public halves *are* your identity — there's no registry, no username server, nothing to sign up for.

The first 8 hex characters of the SHA-256 of your Ed25519 public key are your **hash domain**: something like `a3f9c012`. Your node's name on the network is `a3f9c012.idknet`. It's permanent, derived from the key, and unforgeable.

Your **node code**<sup>[?](./glossary.md#node-code "glossary")</sup> is a hash of both public keys, 64 characters long. The Home page shows it under **My code**, as a QR code and as text:

```
IDK4:<node code>;<your address>;<your nickname>
```

The address is your public endpoint, where a friend's node reaches you. Your **contact card**<sup>[?](./glossary.md#contact-card "glossary")</sup> is the full, signed version: both public keys, your endpoints, and your two certificate authorities. It is too big for a QR code, so a friend's node fetches it from your node with your node code, and checks that the card matches the code.

Your code is public information — there's no secret in it — but it's also the only way anyone learns your node exists. Hand it out deliberately.

---

## 5. Add your first friend

Both people add each other's code. In person, scan each other's QR codes. Far away, tap **Share my code** and send the message in any chat app.

**You:** **Friends** → **Add a friend** → **Scan their code**, or paste their message. Check the name and address, then tap **Add friend**.

Your node fetches their card from their node, checks it against the code, and sends them an invite. Their node must be online and reachable. If it is not, you see the error, and nothing is stored. Try again later.

**Them:** the same steps with your code.

When the second person adds the first, both nodes show each other under **Friends**. Nobody accepts anything: each person shows trust by adding the other's code.

### What the lists on the Friends page mean

| List | Meaning | What to do |
| --- | --- | --- |
| **Friends** | You added each other. You can reach each other's services. | Nothing. |
| **Waiting** | You added their code. They did not add yours yet, or their node did not answer the invite. | Show or send them your code. If the row has a **Retry** button, their node did not answer: their address is wrong or unreachable — see section 8. Your node tries again on its own. Click **Retry** to try now. |
| **Blocked** | You cut them off. Their requests are refused. | Click **Unblock** to undo it. |

An add that fails, or an invite that their node does not answer, is almost always a reachability problem, not a crypto problem. Nine times in ten it's a router that isn't forwarding 8443.

### Blocking

Blocking is immediate and two-way in effect: their signed requests stop verifying, so nothing they send reaches your services. It's reversible; the peer row stays, just flipped.

---

## 6. Use the guestbook

The guestbook is the demo service — deliberately small, but it exercises the entire stack: session auth, peer signatures, cross-node proxying.

- **Your own wall:** `https://<node>:8444/guestbook/`
- **A friend's wall:** the peers view, or `/guestbook/peers/<their-hash-domain>`

When you post to a friend's guestbook, your gateway signs the request with both node keys, opens an HTTPS connection to their node pinned to the node CA in their contact card, and their gateway verifies the signature against its trust store before the guestbook ever sees it. If you aren't trusted, the request dies at their gateway.

Rate limit: one post per author per 2 seconds. The wall holds 10,000 entries and then evicts the oldest.

---

## 7. Use your server from outside your home network

Enroll a trusted device (your phone, a laptop) one time while on your home network. After that, it can sign requests from elsewhere with its own key.

1. On your portable device, open `https://<your node's LAN address>:8444/identity/ca-cert` and install the downloaded certificate as a trusted root<sup>[?](./glossary.md#certificate-and-personal-ca "glossary")</sup>. The portable device will then trust your node without warnings. The LAN address must be in the node's certificate; see [TLS certificates](../gateway/server/src/tls/README.md "tls") for the LAN sidecar and the `IDK_CERT_EXTRA_SANS` setting.
2. On your computer, open Settings → **Trusted devices** and make an enrollment code. It is good for ten minutes, one time.
3. On the phone, scan the QR code, give the phone a name, and enroll.
4. On the phone, add the dashboard to the home screen. It installs as an app.

Away from home, the app shows a reduce-functionality idk-net app. 

In the "to-go" app, you can:
- open your services,
- invite a friend, or
- update your home server if its public IP address changes. 

You can't:
- change admin settings from the road. 

Revoke a portable device's trusted status at any time under Trusted devices. See [Trusted devices](../gateway/server/src/device-rpc/README.md "trusted-devices") for the device model and [Mobile app (PWA)](./features/mobile-pwa.md "mobile-pwa") for the app.

---

## 8. Reaching your node from outside your home

Sections 2–6 need nothing from your router. Peering with someone on a *different* network does.

**The baseline:** reserve your node's local IP on your router (DHCP reservation), forward TCP **8443** to that IP, then set Settings → **Public address** to your public IP and port 8443. Changing it re-broadcasts your updated contact card to every trusted peer automatically, so they don't go stale.

Everything past that point is **optional and opt-in** — the node works fully without any of it:

| Helper | What it's for |
| --- | --- |
| **Detect** (Settings) | Your node asks public "what is my IP" services for its address, and fills it in. |
| **Duck DNS** | A free stable hostname that tracks your changing home IP. |
| **UPnP** | Asks your router to forward 8443, and the tunnel's UDP port 51820, for you. `docker compose --profile upnp up -d` on Linux, or `npm run upnp` from the host on Mac/Windows. |
| **Tunnels** | See [TUNNEL_OPTIONS.md](TUNNEL_OPTIONS.md) — read the TLS-termination trade-off there before choosing one. |

**Carrier-grade NAT will defeat all of this.** If your ISP doesn't give you a real public IP, no amount of port forwarding helps; you need a tunnel.

For the full two-person walkthrough, see [CROSS_NETWORK_SETUP.md](CROSS_NETWORK_SETUP.md).

---

## 9. Day-to-day

```bash
docker compose logs -f gateway      # follow the gateway
docker compose ps                   # what's running
docker compose restart gateway      # restart one container
docker compose down                 # stop everything (data survives)
```

**Logs.** Each container keeps its log in at most 5 files of 10 MB. Docker deletes the oldest file when the newest is full, so the log can not fill the disk. The gateway writes one line for each call through its doors, so a busy node keeps less history.

**Update:**

```bash
git pull
docker compose build
docker compose up -d
```

Database migrations run automatically at gateway boot.

**Where your data lives.** Three Docker volumes: `gateway_postgres_data`, `guestbook_postgres_data`, and `gateway_data` (auto-generated secrets). Your encrypted private key is in the gateway database.

> **`docker compose down -v` destroys your identity.** The `-v` deletes the volumes, which deletes your key pair — and your key pair *is* your identity. Every peer you've built trust with will no longer recognise the new node. There is no recovery. Encrypted identity backup is designed but not built ([backup and restore](./features/backup-restore.md "backup-restore")).

**Start over deliberately:**

```bash
docker compose down -v && docker compose up -d
```

You'll come back to a fresh node with a new hash domain, and you'll need to re-peer with everyone.

---

## 10. When something's wrong

**"The gateway won't start."** Read `docker compose logs gateway`. The usual cause is a missing or weak `IDK_JWT_SECRET` — the node refuses to boot rather than accept a forgeable session secret.

**"My browser warns about the certificate."** Expected: the node made the certificate itself. Click through. Also check you're on port **8444**, not 8443, and on the same LAN.

**"I'm on 8444 and getting nothing."** `docker compose ps` — is the gateway up? Are you using the node's LAN IP rather than `localhost` from a different machine?

**"My invite failed."** Their node isn't reachable at the endpoint in their card. Have them confirm port 8443 is forwarded and their public address in Settings is right. From your node, `curl -k https://<their-endpoint>/info` should answer. The doors accept only a post-quantum hybrid key exchange, so use a `curl` with OpenSSL 3.5 or newer. On a Mac, that is Homebrew's `curl`, not the built-in one.

**"A peer says my endpoint is stale."** Save your public address in Settings again — that alone re-broadcasts your card to every trusted peer.

**"My server's local IP changed."** This happens when the router gives the server a new local IP, usually because it has no DHCP reservation. Reserve the new IP on the router, then:

1. Point the router's port forward (8443) to the new IP.
2. Make the node's certificate cover the new IP. If you run the LAN sidecar, the node does this by itself within 5 minutes, with no restart. If you set `IDK_CERT_EXTRA_SANS` in `.env` instead, change it there, then restart the node with `docker compose up -d`.
3. On each laptop and phone, open the dashboard at `https://<new local IP>:8444/admin/` and sign in. An app you installed from the old IP still works away from home, as the road screen. To use the new address away from home, enroll this device again from it, with "Trust this device".

At home, an app from the old IP reaches the node through your public address. That works only if your router sends traffic for your own public address back into your network ("NAT loopback"). To check, run `curl -k https://<your public IP>:8443/` at home. You get a short page that says "To open a service here, open your node's app". The doors accept only a post-quantum hybrid key exchange, so use a `curl` with OpenSSL 3.5 or newer. On a Mac, that is Homebrew's `curl`, not the built-in one.

**"Port 8080 or 8443 is already taken."** Change `IDK_PORT` / `IDK_HTTPS_PORT` / `IDK_ADMIN_HTTPS_PORT` in `.env` and recreate. Keep your router's forwarding rule in sync.

**Docker build failures on unusual hosts.** At least one bare-metal NixOS + ZFS build failure is known and unexplained (the maintainer's notes are in the gitignored `.investigations/` folder). [NON_DOCKER_SETUP.md](NON_DOCKER_SETUP.md) is the fallback.

---

## 11. Where to go next

- [How the system is built](../README.md "idk-net"): the map of the whole system, starting at the top.
- [How requests are authenticated](./concerns/security.md "security"), and [how requests reach services](../gateway/server/src/proxy/README.md "proxy").
- [CROSS_NETWORK_SETUP.md](CROSS_NETWORK_SETUP.md) — peer with a friend across the internet.
- [Hosting federated apps](./features/mastodon.md "mastodon") — where this is heading: hosting real federated apps like GoToSocial, reachable at your `.idknet` identity, federating only with your peers.
