---
id: cross-network-setup
title: Cross-network setup
summary: Connect two nodes on different home networks. Follow it together with a friend.
parent: guides
kind: guide
order: 2
aliases: [Cross-network setup]
tags: [system/guides/cross-network-setup]
---
# Cross-Network Setup Guide

Connect two idk-net nodes running on different home networks. Follow this guide with a friend — one of you is **Person A**, the other is **Person B**. Both people follow the same steps on their own machine.

> Not using Docker? Follow [NON_DOCKER_SETUP.md](NON_DOCKER_SETUP.md) through "Open the admin UI", then return here at **Part 2** — the network/peering steps below are the same either way.

## Prerequisites

Each person needs:

- **Docker** and **Docker Compose** installed
- **Git** to clone the repo
- **Router access** for port forwarding (you'll need to log into your home router's admin panel)
- A **web browser**

## Part 1: Start Your Node

Both people do these steps independently on their own machine.

### 1. Clone and configure

```bash
git clone https://github.com/method-run/idk-net.git
cd idk-net
cp .env.example .env
```

Edit `.env` if you want to change the port (default is 8080):

```
IDK_PORT=8080
```

If port 8080 is already in use on your machine, pick a different port here. Remember to use your chosen port in all later steps (port forwarding, public address).

### 2. Build and start

```bash
docker compose build
docker compose up -d
```

If the build fails with `npm error Exit handler never called!`, the parallel builds likely exhausted memory. Build sequentially instead:

```bash
docker compose build gateway
docker compose build guestbook
docker compose up -d
```

Installing the [Docker Buildx plugin](https://docs.docker.com/build/buildx/install/) can also help, as the legacy builder handles parallel builds less efficiently.

Wait about 10 seconds for the databases to initialize and services to start. If you see database connection errors, wait a bit longer — the database containers may still be starting. If it persists, try `docker compose down` then `docker compose up -d`.

Check that everything is running:

```bash
docker compose ps
```

All services should show "Up" and "(healthy)" for the databases.

### 3. Create your owner password

Open https://localhost:8444/admin/ in your browser. Click through the certificate warning. The node made the certificate itself.

You'll see the **Welcome** page. Enter a name for your node (e.g., "alice-node" or "bob-home") and a password (minimum 8 characters). The name appears in your code and your contact card, and is how peers will see you. The password protects your node's admin panel — it's stored locally and never shared with peers.

After setup, the **Settings** page opens.

### 4. Change your node name, if you want

You chose the node name in step 3. To change it, go to **Settings** (link in the navigation bar), find **Node name**, and click **Save name**.

## Part 2: Set Your Public Address

Your node needs to be reachable from the internet so your friend's node can connect to it.

### 5. Find your public IP

On the **Settings** page, under **Public address**, choose **Public IP or name**, and click **Detect**. Your node asks public "what is my IP" services for its own address, and fills in the **Public IP or name** field. The answer is the same on every device, because your node asks, not your browser.

If detection doesn't work, your node can't reach those services. Find your public IP by hand: on a computer at home, with any VPN off, search "what is my IP". Enter it in the **Public IP or name** field.

Check that the **Port** field says 8443, and click **Save address**.

### 6. Set up port forwarding

Your router blocks incoming connections by default. You need to forward port 8443 (the peer-to-peer HTTPS port) to your machine.

First, give your machine a fixed local IP. In the router's admin panel, find **DHCP reservation** (sometimes called "Address reservation" or "Static lease") and reserve the machine's current local IP. Without it, the router can give the machine a new local IP, and the forward then points to the wrong place. See "If your server's local IP changes" in [Getting started](./GETTING_STARTED.md "getting-started").

1. Log into your router's admin panel (usually http://192.168.1.1 or http://192.168.0.1 — check your router's documentation)
2. Find the **Port Forwarding** section (sometimes called "Virtual Server" or "NAT Forwarding")
3. Add a rule:
   - **External port:** 8443
   - **Internal IP:** Your computer's local IP (find it with `ifconfig` or `ipconfig`)
   - **Internal port:** 8443
   - **Protocol:** TCP
4. Save the rule

To reach your own apps from your phone through the owner tunnel, add a second rule with the same internal IP: **External port** 51820, **Internal port** 51820, **Protocol** UDP. If you set `IDK_WG_PORT` in `.env`, use that port. See [Owner tunnel](../gateway/server/src/owner-tunnel/README.md "owner-tunnel").

Forwarding port 8080 is **optional** and most admins should leave it closed. It serves plain HTTP for your home network and for friends' nodes too old to speak HTTPS. Never forward port 8444 or port 443. Both go to the admin door, and it stays safe because nothing outside your home can reach it. Your phone reaches it on the road through the tunnel. See [Admin door](./features/admin-door.md "admin-door").

**CGNAT:** Some ISPs use Carrier-Grade NAT, which prevents port forwarding entirely. Signs: your router's "WAN IP" (in router admin) differs from what "what is my IP" shows in your browser, or your WAN IP starts with `100.64.x.x`. If you're behind CGNAT, you can contact your ISP for a public IP, or use a reverse tunnel like [bore](https://github.com/ekzhang/bore) to expose your local port:

```bash
# Install bore (see repo for other install methods)
cargo install bore-cli

# Expose local HTTPS port 8443 via the free public relay
bore local 8443 --to bore.pub
```

bore terminates TLS on its public endpoint and forwards plaintext to your local 8443, so the URL it gives you will already be an `https://...` address. In step 5, put its name in the **Public IP or name** field and its port in the **Port** field. bore is open source (MIT) and self-hostable if you prefer not to use the public relay.

### 7. Verify reachability

Ask your friend to try opening `https://<your-public-ip>:8443/admin/login` in their browser. If they see the login page, your node is reachable. (They won't be able to log in — that's expected.)

Their browser will warn that the certificate is self-signed and not trusted by a public CA. That's expected: your devices trust your personal CA once you install it, and idk-net peers check your node against the node CA in your contact card, not against a public CA. With `curl`, pass `-k` to skip the CA check (`curl -k https://<your-public-ip>:8443/admin/login`). The doors accept only a post-quantum hybrid key exchange, so use a `curl` with OpenSSL 3.5 or newer. On a Mac, that is Homebrew's `curl`, not the built-in one.

If it doesn't work, double-check your port forwarding rule, your machine's software firewall (Windows Firewall, macOS firewall), and that your node is still running.

## Part 3: Swap Codes

Now that both nodes are running and reachable, swap codes. Both nodes must be online while you do this, because each node fetches the other's contact card at once.

### 8. Share your code

On the **Home** page, find **My code**. It shows your code as a QR code, and as text under **Show the code as text**:

```
IDK4:<node code>;https://203.0.113.45:8443;alice-node
```

The node code is a hash of your node's two public keys. The address is your node's public address.

**Check before sending:** Make sure the address is your public IP or name (not `localhost` or a private IP like `192.168.x.x`). If it's wrong, go back to step 5 and set your public address.

Click **Share my code**. On a phone, the share sheet opens with `Add me on idk-net: IDK4:...`. On a computer, the same text goes to your clipboard. Send it to your friend via any channel — text message, email, chat, etc. Your friend does the same and sends you their code.

A code that comes by message is only as trustworthy as the channel that carried it. If you can, check the code with your friend another way, such as a call.

### 9. Add your friend

On the **Friends** page, find **Add a friend**.

1. Paste your friend's whole message into the box, and click **Next**. The box finds the `IDK4:` part.
2. Check the name and address in "Add \<name\> at \<address\>?".
3. Click **Add friend**.

Your node fetches your friend's contact card from the address, checks that it matches the node code, and sends a signed invite to your friend's node. If your friend's node can not be reached, or the card does not match, you see the error, and nothing is stored. Fix the problem, and add the code again.

Your friend then appears on the Friends page, in one of these lists:

| List | Meaning |
|--------|---------|
| **Waiting** | Invite sent, waiting for them to add your code |
| **Waiting**, with "Waiting for \<name\>'s node" | Their node did not answer the invite (see below) |
| **Friends** | Mutual trust established — you can access each other's services |

**If the add or the invite fails:** verify that your friend's code has a public IP or name (not `localhost` or `192.168.x.x`), that their port forwarding is active, and that their software firewall allows incoming connections on the port. Try the reachability test from step 7 against their address. When the row says "Waiting for \<name\>'s node", your node sends the invite again on its own, first after 1 minute, then with longer waits up to once a day. Click **Retry** to send it now, after they fix their setup.

Once both people have added each other's code, each of you shows in the other's **Friends** list.

## Part 4: Test with Guestbook

### 10. Visit the guestbook

Go to https://localhost:8444/guestbook/ on your machine. The admin door serves your own services too, and your login carries through.

You'll see your local guestbook with a form to sign it. Write something and click **Sign Guestbook**.

### 11. View your friend's guestbook

On the guestbook page, you'll see a **Peer Guestbooks** section with a link to your friend's guestbook. Click it.

You can read their entries and sign their guestbook. When you post, your entry is signed with your node's key, sent through your gateway to theirs, verified, and stored. Your friend will see your entry with your node's nickname as the author.

### 12. Verify it works both ways

Have your friend visit your guestbook link from their node and sign it. You should see their entry appear on your guestbook page.

If guestbook posts fail with **502**, check that the peer's endpoint is still correct (their IP may have changed), that their node is running (`docker compose ps`), and check gateway logs with `docker compose logs gateway`.

## Starting Fresh

To wipe all data and start over:

```bash
docker compose down -v
docker compose up -d
```

The `-v` flag removes the database volumes. You'll need to create a new password and swap codes again.
