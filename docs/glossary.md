---
id: glossary
title: Glossary
summary: The words that idk-net uses in its own way, and the pictures we use to explain them. Other pages link here with a small [?] after a word.
parent: idk-net
kind: reference
order: 8
aliases: [terms, words we use]
tags: [system/glossary]
---
# Glossary

The words that idk-net uses in its own way. Other pages link to an entry with a small **[?]** after the word. General words, such as "key exchange", stay on the page that uses them.

### `.idknet` name

A name that ends in `.idknet`, such as `a1b2c3d4.idknet`. It works only inside your node, so the services on your node can call a friend's service by name. No outside registry gives out these names. See [DNS](../dns/README.md "dns").

### Admin door

The [door](#door) for your browsers at home, on port 8444. You use it for the dashboard and to sign in as the [owner](#owner). Never forward it on your router. See [Admin door](./features/admin-door.md "admin-door").

### Certificate and personal CA

A **certificate** is a door's ID card. When your browser or a friend's node connects to your node, the door shows its certificate, so the caller knows that it reached your node and not an impostor.

A **certificate authority (CA)** vouches for certificates. Your browser trusts only the CAs that it knows. Your node runs its own CA, the **personal CA**, which signs your node's certificates. So that your phone and laptop trust it, you install the personal CA on each of them one time. Friends' nodes do not use it. They check your node against a second CA, the node CA, which they get from your [contact card](#contact-card), so they need no install. See [TLS certificates](../gateway/server/src/tls/README.md "tls").

### Contact card

A signed file that lets a friend's node find and trust yours. It holds your node's two public keys, its [public endpoint](#public-endpoint), your [personal CA](#certificate-and-personal-ca), and your node CA. Your friend's node fetches it from your node after your friend scans or pastes your [node code](#node-code). See [Add a friend](./features/add-a-friend.md "add-a-friend").

### Door

A place where your node answers connections from outside. Each door has its own port and its own rules. There are three kinds: the [public door](#public-door), the [admin door](#admin-door), and [service doors](#service-door). See [Security](./concerns/security.md "security").

### Enroll

To make your phone or laptop a [trusted device](#trusted-device). You enroll it one time, at home, with a code from Settings. See [Trusted devices](../gateway/server/src/device-rpc/README.md "trusted-devices").

### Friend

A person whose node your node trusts, after you swapped [node codes](#node-code). The code calls a friend's node a "peer". See [Add a friend](./features/add-a-friend.md "add-a-friend").

### Hash domain

Your node's permanent name on the network, such as `a1b2c3d4.idknet`. It comes from your node's public key, so nobody assigns it and nobody else can claim it. See [Crypto](../gateway/server/src/crypto/README.md "crypto").

### Node

The small computer at home that runs idk-net. It is yours: not rented, not shared. "Your node" is yours, and "a friend's node" is theirs. See [How it works](./how-it-works.md "how-it-works").

### Node code

A short code that stands for your node's keys. It is a hash of your node's two public keys, written as 64 characters. Your QR code holds it, with your node's address and your nickname. Your friend's node fetches your [contact card](#contact-card) and checks it against the node code, so nobody can swap in another card. The node code is public, and it does not expire. See [Add a friend](./features/add-a-friend.md "add-a-friend").

### On the road

Using your node from your phone when you are away from home. See [Take it on the road](./work/on-the-road.md "work-on-the-road").

### Owner

The person who runs a node and signs in to it with the owner password. Each node has one owner. See [Owner authentication](../gateway/server/src/auth/README.md "owner-auth").

### Public door

The [door](#door) for the internet, on port 8443. Friends' nodes and your phone [on the road](#on-the-road) use it. It is the one port that you forward on your router. See [Security](./concerns/security.md "security").

### Public endpoint

The address where friends' nodes reach your [public door](#public-door), such as a Duck DNS name or your home's public IP address. Your node tells your friends when it changes. See [Network connectivity](./features/network-connectivity.md "network-connectivity").

### Road screen

The smaller screen that a [trusted](#trusted-device) phone shows [on the road](#on-the-road). From it, you open your services, add a friend, and show your code. See [Mobile app (PWA)](./features/mobile-pwa.md "mobile-pwa").

### Service door

A [door](#door) for one service, on a port of its own, for you only. It is planned; the node does not open one yet. See [Service registry](../gateway/server/src/services/README.md "service-registry").

### Trusted device

A phone or laptop that you [enrolled](#enroll). It keeps a key that only it has, and it signs each request with that key, so it can use your node away from home without the owner password. See [Trusted devices](../gateway/server/src/device-rpc/README.md "trusted-devices").
