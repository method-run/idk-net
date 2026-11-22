---
id: work-hosting-apps
title: Hosting apps
summary: Make apps rows in a table instead of lines in the code, so you can add, turn off, and remove a service from the dashboard.
parent: work
kind: plan
order: 5
aliases: [Hosting apps]
tags: [system/work/work-hosting-apps, work/work-hosting-apps]
---
# Hosting apps

Today the node knows one app, the guestbook, from a line in the code. This stream puts services in a table with a name, an address inside your network, and rules for who may reach it. The dashboard gets a Services page. A door for apps that need a whole port of their own is built but not opened yet. The node also refuses to start in production with a default database password, which closes a hole that a hosted app could use.

**Waits for:** [Take it on the road](./on-the-road.md "work-on-the-road"), for one small piece: the list of services that a phone can open reads the table. **Unblocks:** [Reach your own apps by name](./owner-access.md "work-owner-access") and [Federated apps](./federated-apps.md "work-federated-apps").

| Order | Milestone | Owner |
|---|---|---|
| 1 | Keep services in a table, and build the routing map from it | [Service registry](../../gateway/server/src/services/README.md "service-registry") |
| 2 | Build the dedicated-port door, and refuse a default database password | [Service registry](../../gateway/server/src/services/README.md "service-registry"), [Security](../concerns/security.md "security") |
| 3 | Add, change, and remove services from the dashboard | [Service registry](../../gateway/server/src/services/README.md "service-registry"), [Admin dashboard](../../gateway/client/README.md "admin-dashboard") |
