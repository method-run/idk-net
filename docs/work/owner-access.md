---
id: work-owner-access
title: Reach your own apps by name
summary: Open your own hosted apps at their real `.idknet` name from your laptop and phone, at home and on the road.
parent: work
kind: plan
order: 6
aliases: [Reach your own apps by name]
tags: [system/work/work-owner-access, work/work-owner-access]
---
# Reach your own apps by name

Every hosted app has a permanent name under your node, such as `photos.a3f9c012.idknet`. This stream makes that name work on your own devices. At home, your network resolves it. On the road, a private tunnel to your node does. The first piece is the routing decision on the node. The rest is on the [Owner access](../features/owner-access.md "owner-access") page, and it gets sharper when this stream starts.

**Waits for:** [Personal certificate authority](./personal-ca.md "work-personal-ca"), for the names in the certificate, and [Hosting apps](./hosting-apps.md "work-hosting-apps"), for the table that says where each name goes. **Unblocks:** [Federated apps](./federated-apps.md "work-federated-apps").

| Order | Milestone | Owner |
|---|---|---|
| 1 | Decide where an owner's `<app>.<hash>.idknet` request goes | [Owner access](../features/owner-access.md "owner-access") |
| 2 | Resolve `.idknet` on the home network | [Owner access](../features/owner-access.md "owner-access") |
| 3 | Make trusting the authority and resolving the names one step per device | [Owner access](../features/owner-access.md "owner-access") |
| 4 | Reach the node from the road through a tunnel | [Owner access](../features/owner-access.md "owner-access") |
