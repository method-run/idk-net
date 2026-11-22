---
id: trusted-devices
title: Trusted devices
summary: >-
  Lets your phone manage your node and open your services when you are away from home.
  You enroll the phone one time at home, and it then signs each request.
parent: gateway
parents:
  concern: security.owner-auth
  feature: setup.mobile-pwa
  work: work-on-the-road
kind: module
aliases: [device RPC, device credential, enrollment code, device key, Trusted devices]
tags: [system/gateway/trusted-devices, feature/setup/mobile-pwa/trusted-devices, concern/security/owner-auth/trusted-devices, work/work-on-the-road/trusted-devices]
---

# Trusted devices

<!-- idk-plans:progress:start (generated) -->
○ 0% (0/12) · 1 dropped
<!-- idk-plans:progress:end -->

**Planned.** This part is not on this branch yet. It is built and tested on the `feature/mastodon` branch, and the design below describes it as built there.

A trusted device is a phone or laptop that you enrolled with your node. The device keeps a secret key that never leaves it. With this key, the device signs in to your node from anywhere, with no password.

You enroll a device at home. In the dashboard, you make a one-time enrollment code. The new device uses the code within ten minutes. When you are away, the device can open your services, invite a friend, and update your node's public address.

If you lose a device, revoke it in the dashboard. The node then rejects its key.

<details>
<summary>How it will work</summary>

**The key.** The installed app ([Mobile app (PWA)](../../../../docs/features/mobile-pwa.md "mobile-pwa")) makes a P-256 key pair with WebCrypto (client `lib/device-key.ts`). The private key is re-imported as non-extractable and kept in IndexedDB. A script in the page can use the key to sign, but it cannot copy the key out.

**Enrollment** (`identity/devices-routes.ts`, admin listener 8444):

1. The admin, with a password session, calls `POST /identity/enroll-codes`. The node returns a 12-character code (about 72 bits) one time, as text and a QR code. It stores only the SHA-256 hash, valid for 10 minutes (`db/enroll-codes-db.ts`).
2. The new device posts `{code, nickname, publicKeyJwk}` to `POST /identity/enroll`. The node checks that the JWK is P-256, and uses up the code atomically. A bad, expired, or used code returns 403. A key that is already enrolled does not use up the code.
3. The node stores a `trusted_devices` row: nickname, public JWK, status `active`, and the enrollment time (`db/trusted-devices-db.ts`).

The admin lists, revokes, and deletes devices with `GET /identity/devices`, `POST /identity/devices/:id/revoke`, and `DELETE /identity/devices/:id`. A device-scope session cannot use these routes.

**Signed requests** (`device-rpc/routes.ts`, `device-crypto/verify.ts`, client `lib/device-rpc.ts`). The device signs this string:

```
METHOD\npath-with-query\ntimestamp\nhex(sha256(body)) or ""
```

It sends `x-device-signature` (hex, IEEE-P1363), `x-device-public-key` (JWK), and `x-device-timestamp`. The gateway looks up an active device by its JWK and checks the signature. The timestamp must be less than 5 minutes old and at most 30 seconds in the future.

**Device RPC** runs on the peer listener (8443), with CORS for the app's origin:

| Route | Action |
|---|---|
| `POST /device-rpc/login` | Sets a 7-day `idk_session` cookie with `scope: 'device'` (`SameSite=None; Secure`), and records last seen. |
| `GET /device-rpc/services` | Lists enabled services from the [Service registry](../services/README.md "service-registry"). |
| `POST /device-rpc/peer-invite` | Invites a friend from a contact card (see [Trust store](../trust-store/README.md "trust-store")). |
| `PUT /device-rpc/public-ip` | Updates the node's public address after an IP change. |

Each route after login needs a freshly signed request. The [Proxy](../proxy/README.md "proxy") accepts the device session cookie for service traffic, the same as an admin session.

**Legacy LAN attestation.** On the feature branch, `lan-attestation/verify.ts` checks an HMAC-signed `{ip, ts, sig}` from the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar"). Only the older `POST /identity/devices` route still uses it. The enrollment code replaced it, and the route is due for removal (see Tasks).

</details>

<details>
<summary>Why it works this way</summary>

**WebCrypto P-256, not WebAuthn.** WebAuthn binds a credential to one origin (rpID), and the app talks to a gateway URL that can change. WebAuthn is also more than the home-admin threat model needs. Non-extractable Ed25519 in WebCrypto is still uneven across browsers, so devices use P-256, while peers use Ed25519.

**A stable app origin and a configurable gateway URL.** The app loads from the origin where you installed it. It sends device RPC to the gateway URL that it keeps in IndexedDB (client `lib/gateway-url.ts`). When your public IP changes, you update the URL, and you do not need to enroll again.

**An admin-issued code, not LAN attestation.** The admin's own action on the LAN-only admin listener is the proof. This removes the sidecar `/attest` round trip and its mixed-content problem in the app.

**A narrow scope.** A device session can do only the four actions above. It cannot manage devices or change the password.

</details>

## Tasks

- [ ] Mark `trusted_devices.origin_kind` as audit-only, not used for auth (`db/schema.ts`)
- [ ] Check a device's signature, and keep the list of enrolled devices
  - [ ] Verify a P-256 signature over the method, path, time, and body, and refuse old timestamps
  - [ ] Keep enrolled devices in a table, with a nickname, the public key, and a status
- [ ] Let a device log in, with a session that can do less than yours
  - [ ] `POST /device-rpc/login` sets a device-scoped session cookie
  - [ ] `GET /auth/status` says whether a session is `admin` or `device`
  - [ ] Answer the four device actions: list services, invite a friend, update the node address, and log out
  - [ ] Let the app call the node across origins, so an installed app can talk to a changed address
- [ ] Issue one-time enrollment codes from the dashboard
  - [ ] Make a code on the admin door, keep only its hash, and let it run out after ten minutes
  - [ ] Redeem a code with a new device key, once
  - [ ] List, revoke, and delete devices from an admin session only
- [-] Remove the legacy LAN-attestation enrollment route (it does not land; the enrollment code replaced it before it shipped)
- [ ] Add a host-shell script in `scripts/` that recovers owner access when all devices and the password are lost
- [ ] Retire the restricted on-the-road view once the tunnel lands, so a trusted device away from home opens the same admin panel and login page as at home (see [Owner access](../../../../docs/features/owner-access.md "owner-access"))
