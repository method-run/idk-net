---
id: work-public-certificate
title: No-install path
summary: With Duck DNS and Let's Encrypt, your browsers and phones trust your node with nothing to install. Your node keeps its personal CA only for friends' nodes, where you never see it.
parent: work
kind: plan
order: 3
aliases: [Public certificate, easy path, No-install path]
tags: [system/work/work-public-certificate, work/work-public-certificate]
---
# No-install path

A node with Duck DNS names can use certificates from Let's Encrypt. Your browsers and phones already trust Let's Encrypt, so you install nothing on any device, at home or on the road. This is the easy way. It is optional, because it uses two outside services. The private way, your node's own certificate authority, stays the default and needs no outside service.

You choose the way in first setup, and you can change it later in Settings. Neither way is chosen for you.

**What you do on the easy way.** You make two names on duckdns.org, such as `alice` and `alice-admin`, and paste them and your token into setup. Your node keeps `alice` at your public IP and `alice-admin` at its LAN address. It gets one Let's Encrypt certificate for both names. At first setup, you click past one browser warning on the LAN address. After the certificate comes, the page moves you to `https://alice-admin.duckdns.org:8444`, where you set your password. After that, no device shows a warning.

**What stays on the personal CA.** Your friends' nodes still pin your personal CA from your contact card. They call your Duck DNS name, but ask for `<hash>.idknet` by name, so your public door sends them the personal-CA certificate. You never install or see this CA. Traffic between friends then does not depend on Let's Encrypt or Duck DNS, and does not stop when a renewal fails. When you replace the CA, only friends' nodes move, and they move by themselves.

**Where it can fail.**

- Some routers refuse a public name that leads to a private address. So setup tests `alice-admin` from your browser before it moves you there. When the test fails, setup explains the local DNS fix, or offers the private way.
- If renewal fails until the certificate runs out, browsers warn. The personal CA is always there as the fallback.
- `.idknet` names in your own browser still need the personal CA, because Let's Encrypt can not sign them.

**Waits for:** [Admin on its own door](./admin-door.md "work-admin-door") (landed). The public door can send Let's Encrypt only after friends' nodes ask for `<hash>.idknet`, which ships one release earlier. **Unblocks:** nothing. The personal CA covers every node that does not use this.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Prove a Duck DNS name to Let's Encrypt with a DNS record | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 2 | Get the certificate, keep it, serve it on the admin door, and renew it before it ends | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 3 | Friends' nodes ask for `<hash>.idknet` by name when they call | [TLS certificates](../../gateway/server/src/tls/README.md "tls") |
| 4 | Both doors pick their certificate by the name the caller asks for | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 5 | A trust mode, Let's Encrypt without an email address, and one certificate for both names | [Let's Encrypt](../../gateway/server/src/tls/letsencrypt.md "letsencrypt") |
| 6 | Keep a second Duck DNS name at the node's LAN address | [Network connectivity](../features/network-connectivity.md "network-connectivity") |
| 7 | Choose the way in first setup, with one warning and a browser test | [First-boot setup](../features/first-boot-setup.md "first-boot-setup") |
