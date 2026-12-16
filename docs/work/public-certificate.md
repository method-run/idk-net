---
id: work-public-certificate
title: No-install path
summary: With Duck DNS and Let's Encrypt, your browsers and phones trust your node with nothing to install. Friends' nodes use your node CA, which you never see.
parent: work
kind: plan
order: 3
aliases: [Public certificate, easy path, No-install path]
tags: [system/work/work-public-certificate, work/work-public-certificate]
---
# No-install path

A node with Duck DNS names can use certificates from Let's Encrypt. Your browsers and phones already trust Let's Encrypt, so you install nothing on any device, at home or on the road. This is the easy way. It is optional, because it uses two outside services. The private way, your node's own certificate authority, stays the default and needs no outside service.

You choose the way in Settings. The private way is the default.

**What you do on the easy way.** You make two names on duckdns.org, such as `alice` and `alice-admin`, and paste them and your token into Settings. Your node keeps `alice` at your public IP and `alice-admin` at its LAN address. It gets one Let's Encrypt certificate for both names. At first setup, you click past one browser warning on the LAN address and set your password. Then you choose the easy way in Settings. After the certificate comes, Settings tests `https://alice-admin.duckdns.org:8444` in your browser and links you there. After that, no device shows a warning.

**What friends' nodes use.** Your friends' nodes pin your node CA (`node_ca`, ML-DSA-87) from your contact card. They call your Duck DNS name, but ask for `node.<hash>.idknet` by name, so your public door sends them the node-CA certificate. You never install or see this CA. Traffic between friends then does not depend on Let's Encrypt or Duck DNS, and does not stop when a renewal fails. The personal CA is only for your own devices, and the easy way needs it only for `.idknet` names.

**Where it can fail.**

- Some routers refuse a public name that leads to a private address. So Settings tests `alice-admin` from your browser. When the test fails, Settings explains the router fix, and you can use the LAN address or the private way.
- If renewal fails until the certificate runs out, browsers warn. The personal CA is always there as the fallback.
- `.idknet` names in your own browser still need the personal CA, because Let's Encrypt can not sign them.

**Waits for:** [Admin on its own door](./admin-door.md "work-admin-door") (landed). The public door can send Let's Encrypt only after friends' nodes ask for their own name (now `node.<hash>.idknet`), which shipped one release earlier. **Unblocks:** nothing. The personal CA covers every node that does not use this.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Prove a Duck DNS name to Let's Encrypt with a DNS record | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 2 | Get the certificate, keep it, serve it on the admin door, and renew it before it ends | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 3 | Friends' nodes ask for their own name when they call (`<hash>.idknet` then, `node.<hash>.idknet` now) | [TLS certificates](../../gateway/server/src/tls/README.md "tls") |
| 4 | Both doors pick their certificate by the name the caller asks for | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 5 | A trust mode, Let's Encrypt without an email address, and one certificate for both names | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 6 | Keep a second Duck DNS name at the node's LAN address | [Network connectivity](../features/network-connectivity.md "network-connectivity") |
