---
id: work-personal-ca
title: Personal certificate authority
summary: Make the node its own certificate authority, so your devices trust it once. Friends' nodes later moved to their own node CA.
parent: work
kind: plan
order: 2
aliases: [Personal certificate authority]
tags: [system/work/work-personal-ca, work/work-personal-ca]
---
# Personal certificate authority

Today the node serves one self-made certificate, and friends pin its fingerprint. A new certificate means a new card for every friend, and your own browser warns every time. This stream makes the node a small certificate authority. It signs its own serving certificate, with the names and addresses that devices use. You install the authority on each device one time. Friends' nodes kept a copy from your card and trusted only your node with it, until the post-quantum move gave them their own CA, `node_ca` (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).

**Waits for:** nothing. **Unblocks:** [Take it on the road](./on-the-road.md "work-on-the-road"), because a phone must trust the node before it can install the app, and [Reach your own apps by name](./owner-access.md "work-owner-access"), because the `.idknet` names ride in the same certificate.

| Order | Milestone | Owner |
|---|---|---|
| 1 | A helper on the host tells the node its home-network address | [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar") |
| 2 | Make the authority at first boot, and let devices download it | [TLS certificates](../../gateway/server/src/tls/README.md "tls") |
| 3 | Serve a certificate signed by the authority, with the LAN address and the `.idknet` names in it | [TLS certificates](../../gateway/server/src/tls/README.md "tls") |
| 4 | Put the authority in the contact card, and let friends pin it instead of the fingerprint (later replaced: friends pin `node_ca`) | [TLS certificates](../../gateway/server/src/tls/README.md "tls") |
