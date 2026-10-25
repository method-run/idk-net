---
id: migrating-to-https
title: Upgrade to HTTPS peering
summary: Update an older node so that peers can reach it over encrypted HTTPS.
parent: guides
kind: guide
order: 5
aliases: [Upgrade to HTTPS peering]
tags: [system/guides/migrating-to-https]
---
# Upgrading an existing node to HTTPS peering

After pulling the version of idk-net that introduces TLS-encrypted peer traffic, existing nodes need three updates to be reachable on the encrypted path:

1. **Open port 8443 on your router.** This is the new peer-to-peer port. Port 8080 (the plain-HTTP admin UI) does not need to be reachable from the internet — most admins should close it from external access. Note that 8443 serves the admin UI too, so your login page is reachable once 8443 is forwarded; keep your owner password strong.

2. **Update your public endpoint** in the admin Settings page to `https://<your-public-ip>:8443`.

3. **Re-share your contact card** with any peers (Settings page → Contact Card → Copy). Your card now includes a TLS fingerprint, which peers need in order to encrypt traffic to you.

Existing peers will continue to receive plain-HTTP traffic from your node (and vice versa) until both sides have v3 contact cards. There is no hard cutover; legacy peers keep working with a warning logged on each request.

## Verifying the encrypted path

Gateway logs will show a warning when traffic is unencrypted:
- `peer endpoint is HTTPS but no TLS fingerprint stored` — fingerprint hasn't been exchanged yet (peer needs to send their v3 contact card)
- `peer has TLS fingerprint but endpoint is HTTP — using plain HTTP (insecure)` — peer hasn't updated their public endpoint to HTTPS yet

When both sides are on the encrypted path, those warnings stop. You can also sniff the loopback traffic on the HTTPS port with `tcpdump` to confirm bytes are encrypted in transit:

```bash
# Linux:
sudo tcpdump -i any -A 'tcp port 8443' | head -50
# macOS (pick your loopback or external interface):
sudo tcpdump -i lo0 -A 'tcp port 8443' | head -50
```

You should see TLS handshake bytes (binary garbage) rather than readable HTTP headers.

## What if I really need HTTP?

For local-only testing or environments where TLS termination is handled at a reverse proxy, set `GATEWAY_HTTPS_ENABLED=false` in the gateway environment. The gateway will then only bind the HTTP port. Cross-network peers expecting HTTPS will not be able to reach you on the encrypted path; this should not be used in production.

## Cert rotation

Cert rotation is not yet supported. Once the cert is generated at first boot, it lasts 5 years. Future versions will add an admin-controlled rotate flow with peer notification.
