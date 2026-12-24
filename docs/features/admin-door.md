---
id: admin-door
title: Admin door
summary: The admin dashboard and the owner login get their own port, 8444, that only your home network can reach.
parent: gateway
parents:
  concern: security.owner-auth
  work: work-admin-door
kind: feature
code:
  - gateway/server/src/app.ts
  - gateway/server/src/index.ts
aliases: [Admin door]
tags: [system/gateway/admin-door, concern/security/owner-auth/admin-door, work/work-admin-door/admin-door]
---
# Admin door

The gateway has one door for friends' nodes and one door for you. Friends use port 8443, and that is the port you forward on your router. You use port 8444 from your home network, and you never forward it. The login page, the dashboard, and every owner setting live only behind 8444. Someone on the internet cannot reach the login page, so your password is not the only lock. This holds in the private mode. In the easy mode, D16 and D18 on [Owner access](./owner-access.md "owner-access") plan the admin pages on your public name too, behind a trusted device's signature and then the password; port 8444 still stays unforwarded.

The node cannot check where a request comes from, because Docker rewrites the address of every connection. So the lock is the port itself: a port that is not forwarded is not reachable. Keep it that way.

Port 8080 stays for plain HTTP on your home network and for friends' nodes that are too old to speak HTTPS.

## Tasks

- [x] Serve the dashboard and the owner API on their own LAN-only port, and take them off the forwarded port
  - [x] Build the admin app and the peer app from one set of parts, and start each on its own listener ([app.ts](../../gateway/server/src/app.ts))
  - [x] Move the owner routes for peers off the admin app, and keep the internal lookups on the peer app ([routes.ts](../../gateway/server/src/trust-store/routes.ts))
  - [x] Change the compose file, the example settings, and the guides to the new port ([docker-compose.yml](../../docker-compose.yml))
