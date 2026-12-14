---
id: first-boot-setup
title: First-boot setup
summary: >-
  Gets a new node ready to use. You choose a node name and an owner password, and the node makes its own keys and certificates.
parent: owner-auth
parents:
  feature: setup
kind: feature
code:
  - gateway/client/src/pages/Setup.tsx
  - gateway/server/src/auth/routes.ts
  - gateway/server/src/secrets.ts
aliases: [First-boot setup]
tags: [system/gateway/owner-auth/first-boot-setup, feature/setup/first-boot-setup]
---

# First-boot setup

<!-- idk-plans:progress:start (generated) -->
◐ 38% (16/42) · 10 deferred · 6 dropped
<!-- idk-plans:progress:end -->

When a node starts for the first time, it makes everything it needs by itself. It makes its secrets, its identity keys, its contact card, and a personal certificate authority. You do not configure these.

Then you open the node in a browser. The node sends you to a setup page. You choose a node name and an owner password. After that, the node logs you in and opens Settings, where you set your public address.

A guided, step-by-step wizard is planned but not built. It would also check your network, choose a port, and show your contact card QR code at the end.

<details>
<summary>How it works</summary>

**At boot** ([index.ts](../../gateway/server/src/index.ts)):

1. **Secrets.** [secrets.ts](../../gateway/server/src/secrets.ts) resolves two independent secrets: one signs session cookies, one protects keys at rest. Environment variables win. With none set, the node generates both and saves them to `IDK_SECRETS_FILE` (default `/data/secrets.json`). In production the node refuses to start with a missing, known-default, or short (under 32 characters) secret. A guard against the default database password is planned. In dev (`IDK_DEV=1` or `NODE_ENV` development/test) it uses a fixed insecure value instead.
2. **Identity.** `ensureIdentity()` makes the Ed25519 key pair and contact card if they do not exist (see [Identity](../../gateway/server/src/identity/README.md "identity")).
3. **Certificates.** `ensureIdentity()` makes a self-signed TLS certificate when none exists, and `ensureCustomCa()` makes the personal CA once ([service.ts](../../gateway/server/src/identity/service.ts)). Anyone on the LAN can download the CA certificate from `GET /identity/ca-cert`. Which certificate the node serves is on [TLS certificates](../../gateway/server/src/tls/README.md "tls").

**Setup mode.** `GET /auth/status` returns `setup: false` until an owner credential exists. The client then sends every page to `/setup` ([App.tsx](../../gateway/client/src/App.tsx)). Admin routes need a session, and no session can exist before the owner credential, so the rest of the admin surface is closed.

**Owner account.** `POST /auth/setup` ([routes.ts](../../gateway/server/src/auth/routes.ts)) refuses with 409 when an owner exists. It requires a password of at least 8 characters, hashes it with argon2id ([password.ts](../../gateway/server/src/auth/password.ts)), stores it under the single account `owner`, sets the node name if given, and logs the owner in. The form checks that the two passwords match ([Setup.tsx](../../gateway/client/src/pages/Setup.tsx)). Setup state lives in the database, so a restart does not start setup again.

**Other devices.** A headless node (for example a Raspberry Pi) is managed from other devices on the LAN with the owner password. You reach the node on the [Admin door](./admin-door.md "admin-door") (port 8444). Trusted devices and admin-issued one-time codes are planned; see [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices").

**Planned setup state machine**

```mermaid
stateDiagram-v2
  [*] --> Boot
  Boot --> Check: generate secrets, identity, CA
  Check --> Normal: owner exists
  Check --> Setup: no owner
  Setup --> Normal: setup complete
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Identity](../../gateway/server/src/identity/README.md "identity")
<!-- idk-plans:zoom:end -->

**Planned ad-hoc Wi-Fi.** A Raspberry Pi could run as an access point with `hostapd` (access point), `dnsmasq` (DHCP), and an iptables captive-portal redirect. This is hardware-specific and may become a separate installable part.

**Security during setup.** Setup should happen on the local network, with no internet exposure, and the password set before any outside access. Today `/auth/setup` answers on any listener, so the first visitor can claim an unclaimed node. Binding setup to loopback or to a token printed in the log would close this, but it conflicts with "plug in and open a page from your phone". It is an open UX decision. A timeout for setup mode (restart setup after 24 h without progress) was also considered.

</details>

<details>
<summary>Open questions</summary>

1. **Ethernet or Wi-Fi first?** Proposal: use Ethernet when both are present.
2. **Interrupted setup?** Proposal: save progress and resume on the next visit.
3. **Factory reset?** Later. For now, reinstall.
4. **Several users?** One owner account for now.
5. **Ad-hoc Wi-Fi?** Probably deferred.
6. **Land-grab protection?** Loopback-only setup or a setup token; see above.

</details>

## Tasks

- [x] Detect first boot
  - [x] Enter setup mode on a fresh install ([App.tsx](../../gateway/client/src/App.tsx))
  - [x] Block other admin pages during setup ([routes.ts](../../gateway/server/src/auth/routes.ts))
  - [-] Skip setup when an identity exists (replaced: the node makes its identity at boot, and setup keys on the owner credential)
  - [x] Make the node identity automatically at first boot ([index.ts](../../gateway/server/src/index.ts))
  - [x] Keep setup state across restarts ([routes.ts](../../gateway/server/src/auth/routes.ts))
  - [>] Protect an unclaimed node from a first-visitor land grab (loopback-only setup or a setup token)
- [x] Prepare secrets at first boot (the certificates are on [TLS certificates](../../gateway/server/src/tls/README.md "tls"))
  - [x] Generate two independent secrets when none are given ([secrets.ts](../../gateway/server/src/secrets.ts))
  - [x] Refuse to start in production with default or weak secrets ([secrets.ts](../../gateway/server/src/secrets.ts))
- [-] Announce the node at `idk-net.local` during setup (mDNS dropped)
  - [-] Resolve `idk-net.local` during setup
  - [-] Work on a fresh device
  - [-] Work on macOS, iOS, and Android
- [>] Offer a setup Wi-Fi network on boot
  - [>] Show the Wi-Fi network on boot
  - [>] Redirect connections to the setup page
  - [>] Turn off the network after setup
  - [>] Add a random suffix to the SSID
- [ ] Ask how your devices trust your node, with neither way chosen (see [No-install path](../work/public-certificate.md "work-public-certificate"))
  - [ ] Offer "Easy: a free Duck DNS name and Let's Encrypt. Nothing to install" and "Private: your node's own certificate authority. You install it once on each device", and "Decide later", which keeps the private way
  - [ ] On the easy way, link to duckdns.org, ask for the two names and the token, and check that both names update
  - [ ] Show progress while the node gets the certificate
  - [ ] Test `https://<admin name>:8444` from the browser, then move there to set the password. When the test fails, explain the local DNS fix, or offer the private way
- [ ] Guide the owner through a setup wizard
  - [ ] Show a clean, simple wizard
  - [ ] Show progress ("step 1 of 5")
  - [ ] Let the owner go back to earlier steps
  - [ ] Fit a phone screen
- [/] Create the owner account
  - [-] Require a username (replaced: one fixed `owner` account)
  - [x] Enforce a minimum password length of 8 ([routes.ts](../../gateway/server/src/auth/routes.ts))
  - [x] Require the confirmation to match ([Setup.tsx](../../gateway/client/src/pages/Setup.tsx))
  - [ ] Show clear error messages for server errors
  - [x] Store the password hashed with argon2id ([password.ts](../../gateway/server/src/auth/password.ts))
- [/] Choose the node name
  - [x] Set the node name on the setup form ([Setup.tsx](../../gateway/client/src/pages/Setup.tsx))
  - [ ] Suggest node names
  - [ ] Validate the name with clear errors
  - [x] Generate the key pair automatically ([index.ts](../../gateway/server/src/index.ts))
  - [x] Create the contact card ([index.ts](../../gateway/server/src/index.ts))
- [ ] Check the network during setup
  - [ ] Show the public IP
  - [ ] Warn about CGNAT
  - [ ] Show the UPnP result
  - [ ] Link to manual instructions when UPnP fails
  - [ ] Show clear next steps
- [ ] Choose the gateway port during setup
  - [ ] Pre-fill the default port
  - [ ] Warn about a port conflict
  - [ ] Suggest common ports (8080, 8443, 3000)
  - [ ] Update UPnP with the new port
- [/] Finish setup
  - [ ] Show a summary of all choices
  - [x] Save the setup and log the owner in ([routes.ts](../../gateway/server/src/auth/routes.ts))
  - [-] Open the dashboard (replaced: setup opens Settings so the owner can set the public address)
  - [x] Open Settings after setup ([Setup.tsx](../../gateway/client/src/pages/Setup.tsx))
  - [ ] Show the contact card QR code at the end of setup
  - [ ] Offer to install the app
- [/] Make setup fast for developers
  - [ ] Skip setup with `SKIP_SETUP=true`
  - [ ] Create a test identity with `npm run seed`
  - [x] Explain first boot in the developer docs ([Getting started](../GETTING_STARTED.md "getting-started"))
  - [x] Require real setup in production
- [>] Join a home Wi-Fi network from setup
  - [>] List available networks
  - [>] Enter the Wi-Fi password
  - [>] Test the connection
  - [>] Handle a wrong password
  - [>] Join the home network after setup
- [ ] Start with `docker compose up` and no hand-made secrets: a one-shot secrets step that the gateway and the guestbook both read (see the note in [secrets.ts](../../gateway/server/src/secrets.ts))
