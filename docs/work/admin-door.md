---
id: work-admin-door
title: Admin on its own door
summary: Move the admin dashboard and the owner login off the port you forward, onto a port that only your home network can reach.
parent: work
kind: plan
order: 1
aliases: [Admin on its own door]
tags: [system/work/work-admin-door, work/work-admin-door]
---
# Admin on its own door

Today the login page is on the same port as friends' traffic. When you forward that port, the login page is on the internet, and your password is the only lock. This stream gives the admin dashboard its own door, port 8444, that you never forward. The forwarded port then carries only friends and, later, your phone.

**Waits for:** nothing. **Unblocks:** [Public certificate](./public-certificate.md "work-public-certificate"), which serves its certificate on this door, and [Take it on the road](./on-the-road.md "work-on-the-road"), which enrolls your phone through this door.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Serve the dashboard and the owner API on their own LAN-only port | [Admin door](../features/admin-door.md "admin-door") |
