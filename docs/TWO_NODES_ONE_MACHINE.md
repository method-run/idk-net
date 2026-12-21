---
id: two-nodes-one-machine
title: Two nodes on one machine
summary: Run a second node next to your own, to test friends, invites, and blocking without a second network.
parent: guides
kind: guide
order: 6
aliases: [node B, second node, Two nodes on one machine]
tags: [system/guides/two-nodes-one-machine]
---

# Two nodes on one machine

Use this guide to test two nodes when you have only one machine and one internet connection. You run a second node, "node B", next to your own node, "node A". Node B has its own keys, password, guestbook, and data.

The two nodes reach each other through your public address, the same way a friend's node does. Your router sends the traffic back into your network. So this tests invites, friends, services, address changes, and blocking. It does not test a path between two different internet providers. For that, use [Cross-network setup](./CROSS_NETWORK_SETUP.md "cross-network-setup").

## What you need

- Node A running, with its public door<sup>[?](./glossary.md#public-door "glossary")</sup> (8443) forwarded on your router. See [Getting started](./GETTING_STARTED.md "getting-started").
- Router access, to forward one more port.
- A router that sends traffic for your own public address back into your network. To check, run this on the machine, on your home network:

  ```
  curl -k https://<your public IP>:8443/
  ```

  You get a short page that says "To open a service here, open your node's app". If it hangs, or you get "connection refused", your router does not do this, and this guide does not work for you. The doors accept only a post-quantum hybrid key exchange, so use a `curl` with OpenSSL 3.5 or newer. On a Mac, that is Homebrew's `curl`, not the built-in one.

## The two nodes

| | Node A | Node B |
|---|---|---|
| Public door | 8443 | 9443 |
| Admin door | 8444 | 9444 |
| Plain HTTP | 8080 | 9080 |
| Docker network | 10.10.0.x | 10.10.1.x |
| Settings file | `.env` | `.env.node-b.local` |
| Open the dashboard at | `https://localhost:8444/admin/` | `https://127.0.0.1:9444/admin/` |

Open the two dashboards at different host names, `localhost` and `127.0.0.1`. A browser shares sign-in cookies between ports of one host name. If both dashboards use `localhost`, a sign-in to one node signs you out of the other.

## Start node B

1. On your router, forward outside port 9443 to port 9443 on this machine. Use the same steps as for 8443.
2. In the repo root, run:

   ```
   npm run node-b -- up -d --build
   ```

   The first run makes `.env.node-b.local` with node B's own secrets and database passwords. Git ignores this file. The command then starts node B's five containers.
3. Open `https://127.0.0.1:9444/admin/`. Accept the certificate warning, and set node B's password.
4. In node B's Settings, under "Public address", choose "Public IP or name". Type your public IP, set the port to 9443, and click "Save address". Until you do this, node B's code has a `localhost` address, and node A can not fetch node B's card from it.

## Make the two nodes friends

Both nodes must be running, because each node fetches the other's contact card when you add its code.

1. On node A's Home page, under "My code", open "Show the code as text", and copy the code.
2. On node B's Friends page, paste it in "Add a friend", click "Next", and then "Add friend". Node B shows node A under "Waiting".
3. Copy node B's code from node B's Home page the same way.
4. On node A's Friends page, paste it and add the friend. Node A says "You and \<node B\> are friends". Each node shows the other under "Friends".

To add from the phone instead, tap "Scan their code" on the road screen, and scan the QR code under "My code" on the other node's Home page.

## Stop or reset node B

| To | Run |
|---|---|
| Stop node B, and keep its data | `npm run node-b -- down` |
| Start it again | `npm run node-b -- up -d` |
| See its logs | `npm run node-b -- logs -f gateway` |
| Remove node B and all its data | `npm run node-b -- down -v`, then delete `.env.node-b.local` |

None of these commands change node A. Remove node B's router forward when you finish testing.
