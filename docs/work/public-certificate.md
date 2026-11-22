---
id: work-public-certificate
title: Public certificate
summary: Let a node that uses Duck DNS get a Let's Encrypt certificate for its admin door, so a browser trusts it with no setup.
parent: work
kind: plan
order: 3
aliases: [Public certificate]
tags: [system/work/work-public-certificate, work/work-public-certificate]
---
# Public certificate

A node with a Duck DNS name can get a certificate from Let's Encrypt. Your browser already trusts Let's Encrypt, so the admin door opens with no warning and no install step. This is optional, and the node works fully without it. It needs Duck DNS, because home routers block the usual proof, so the node proves the name with a DNS record instead.

**Waits for:** [Admin on its own door](./admin-door.md "work-admin-door"). The certificate is served on that door, and renewal swaps it there. **Unblocks:** nothing. The personal CA covers every node that does not use this.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Prove a Duck DNS name to Let's Encrypt with a DNS record | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 2 | Get the certificate, keep it, serve it on the admin door, and renew it before it ends | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
