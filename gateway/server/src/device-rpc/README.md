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
tags:
  [
    system/gateway/trusted-devices,
    feature/setup/mobile-pwa/trusted-devices,
    concern/security/owner-auth/trusted-devices,
    work/work-on-the-road/trusted-devices,
  ]
---

# Trusted devices

A trusted device is a phone or laptop that you enrolled with your node. The device keeps a secret key that never leaves it. With this key, the device signs in to your node from anywhere, with no password.

You enroll a device at home. In the dashboard, you make a one-time enrollment code. The new device uses the code within ten minutes. To enroll the device you are holding, sign in with your password and tap "Trust this device" next to the code. On another device, scan the code's QR code with "Scan the code" on the enroll page, or type the code. When you are away, the device can open your services and invite a friend.

If you lose a device, revoke it in the dashboard. Revoking removes the device. The node then rejects its key, and its open session stops working at once. To use the device again, enroll it again. A refused phone's road screen offers to do that.

<details>
<summary>How it works</summary>

**The key.** The installed app ([Mobile app (PWA)](../../../../docs/features/mobile-pwa.md "mobile-pwa")) makes a P-256 key pair with WebCrypto (client `lib/device-key.ts`). The private key is re-imported as non-extractable and kept in IndexedDB. A script in the page can use the key to sign, but it cannot copy the key out.

**Enrollment** (`identity/devices-routes.ts` and `identity/enroll.ts`, admin listener 8444):

1. The admin, with a password session, calls `POST /identity/enroll-codes`. The node returns a 12-character code (about 72 bits) one time, as text and a QR code. It stores only the SHA-256 hash, valid for 10 minutes (`db/enroll-codes-db.ts`).
2. The new device posts `{code, nickname, publicKeyJwk}` to `POST /identity/enroll`. The node checks that the JWK is P-256, and uses up the code atomically. A bad, expired, or used code returns 403. A key that is already enrolled does not use up the code.
3. The node stores a `trusted_devices` row: nickname, public JWK, status `active`, and the enrollment time (`db/trusted-devices-db.ts`).

In the easy mode, the public apps door also redeems codes, at `https://<duck>.duckdns.org/.idk-door/trust`, with the same rules, so a device gets a key at the bare Duck DNS name. It never makes codes. In the easy mode, the code's QR code opens that page (see [Proxy](../proxy/README.md "proxy")).

The admin lists, revokes, and deletes devices with `GET /identity/devices`, `POST /identity/devices/:id/revoke`, and `DELETE /identity/devices/:id`. A device-scope session cannot use these routes.

**Signed requests** (`device-rpc/routes.ts`, `device-crypto/verify.ts`, `device-crypto/verify-request.ts`, `device-crypto/nonce-store.ts`, client `lib/device-rpc.ts`). The device signs this string:

```
METHOD\npath-with-query\ntimestamp\nnonce\nhex(sha256(body)) or ""
```

It sends `x-device-signature` (hex, IEEE-P1363), `x-device-public-key` (JWK), `x-device-timestamp`, and `x-device-nonce`, a fresh random id (16 bytes, hex) for each request. The gateway looks up an active device by its JWK and checks the signature. The timestamp must be less than 5 minutes old and at most 30 seconds in the future.

Each signed request works once. After the signature checks out, the gateway records the nonce for 5.5 minutes, the time window plus the future skew, and refuses a second request with it (`replayed request`). The guard keys on the nonce, not on the signature, because anyone can turn a P-256 ECDSA signature into a second valid signature for the same request. Each door keeps its own nonces in memory, so a node restart forgets them: a request captured just before a restart could work again within its window. Capturing a request needs a broken TLS connection or the phone itself, so this gap is accepted.

**Device RPC** runs on the peer listener (8443), with CORS for the app's origin:

| Route                          | Action                                                                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /device-rpc/login`       | Sets a 7-day `idk_session` cookie with `scope: 'device'` (`SameSite=None; Secure`), and records last seen. The reply's `node` carries the node's name, public address, and code text (`codeText`), for the road screen. |
| `GET /device-rpc/services`     | Lists the services. A path service comes with its path on this door. An app with its own name comes with its address, `https://<name>.<hash>.idknet/`, which opens through the tunnel.                                                                                                                                     |
| `POST /device-rpc/open-link` | Gives a link that opens one enabled service on this door. The link works once, within a minute. |
| `GET /device-rpc/open` | Opens the link: sets the device session cookie and sends you to the service. Needs no signature, because it is a page visit. The link is the proof. |
| `GET /device-rpc/ca`           | Gives the current CA, the new CA if the owner prepared one, and the end of the overlap. The road screen offers the new CA as a file to install.                                                      |
| `POST /device-rpc/peer-invite` | Adds a friend from their code: `{code}`, the scanned or pasted text. The node fetches and checks the friend's card and sends the invite, as the Friends page does (see [Trust store](../trust-store/README.md "trust-store")). |
| `GET /device-rpc/peers` | Lists your friends and the invites that wait: id, name, status, whether the friend has your latest card, and the time of the next try. It leaves out blocked friends, keys, and addresses. |
| `POST /device-rpc/peers/:id/retry` | Sends a waiting invite again now, as Retry on the Friends page does. |
| `POST /device-rpc/peers/:id/send-card` | Sends your card to one friend now, as Send card on the Friends page does. |
| `POST /device-rpc/logout`      | Clears the device session cookie.                                                                                                                                                                    |

**On the public apps door.** In the easy mode, the road screen is at the bare Duck DNS name on the public apps door (D18 on [Owner access](../../../../docs/features/owner-access.md "owner-access")), and its signed calls are there too, so it talks only to its own address. Each door has its own registration (`registerFriendsDoorDeviceRpc` and `registerAppsDoorDeviceRpc`), and both share the signature check and the friends routes. The apps door's routes answer only at the bare name and only in the easy mode. That door has no CORS, no session cookie, and no route without a signature: `login`, `peers`, `peers/:id/retry`, `peers/:id/send-card`, `peer-invite`, and one route of its own:

| Route | Action |
| --- | --- |
| `GET /device-rpc/apps` | Lists your enabled apps that have a public name, each with its address on the public apps door, with the router's outside port. Also gives the admin page's address at the admin Duck DNS name, with the port from `IDK_APPS_HTTPS_PORT`, or null with no admin name. The road screen links to it, and says that the link works at home. |

The sign-in there sets no cookie. The routes for path services (`services`, `open-link`, `open`), `logout`, and `ca` are not on that door: it has no path services, and in the easy mode a device needs no CA.

The signature check reads the route that matched, not the address as sent, so an encoded address such as `/%64evice-rpc/peers` needs a signature too. Each door lists only its own routes with no signature check.

Each action route needs a freshly signed request. Sign-out does not, because an unsigned sign-out can only end a session. The road screen's Open button gets a one-visit link first, because iOS drops the cookie from the sign-in: the app calls the public door from another site, and the visit to the link is the door's own. The [Proxy](../proxy/README.md "proxy") accepts the device session cookie for service traffic, the same as an admin session. For each request, it also checks that the device is still enrolled ([middleware.ts](../auth/middleware.ts)).

**The CA test.** After you [replace the personal CA](../tls/README.md "tls"), the node must know which devices trust the new CA. Page code can not see which CA the browser trusts, so the device makes a test request. When the app starts, it sends a signed `POST /device-rpc/ca-check` to its own address, the admin door. It does this whether or not you are signed in with your password ([ca-check-in.ts](../../../client/src/lib/ca-check-in.ts), [routes.ts](routes.ts)). At an IP address, the admin door sends only the new CA's chain, so the request gets through only when the phone trusts the new CA. The node then checks the signature and records that this device trusts the current CA. One request is both the test and the report, so a phone can not claim the CA without passing the test. The route sends no CORS headers, so only an app at the door's own address can call it.

**Which address each device uses.** Each app install is its own trusted device, at the address you installed it from. The node records the address each device last used on each door: the app's own address, from the CA test, and the road screen's address, from the sign-in on the public door. It also records whether the door sent Let's Encrypt there: the certificate it sent is not signed by the personal CA. A door sends Let's Encrypt only for a Duck DNS name in the easy mode. At an IP address, or in the private mode, a device uses the personal CA. So the CA panel shows each device as "has the new CA", "not yet", "needs the new CA, not tested" (its app gets Let's Encrypt, so it can not run the test, but the road screen uses the personal CA), or "not needed, uses Let's Encrypt". Until the node knows the app's own address, a device counts as "not yet". Before you disconnect Duck DNS, Settings also names each device whose road screen last signed in at a Duck DNS name, because that name stops leading to your node.

Only a pass means something. A failed test looks the same as no network, a refused permission, or a phone that is not at home, so a device stays on "not yet" until it passes. A browser where you once clicked past the admin door's warning can pass without the CA.

The warning before you leave the easy mode also uses the CA test. It names each trusted device that has not passed with the current CA, so you install the CA on it first.

**Legacy LAN attestation.** An earlier design had the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") vouch that the phone was on the home network, as the proof for enrollment. The enrollment code replaced it, so that route does not land.

</details>

<details>
<summary>Why it works this way</summary>

**WebCrypto P-256, not WebAuthn.** WebAuthn binds a credential to one origin (rpID), and the app talks to a gateway URL that can change. WebAuthn is also more than the home-admin threat model needs. Non-extractable Ed25519 in WebCrypto is still uneven across browsers, so devices use P-256, while peers use Ed25519.

**A stable app origin and a configurable gateway URL.** The app loads from the origin where you installed it. It sends device RPC to the gateway URL that it keeps in IndexedDB (client `lib/gateway-url.ts`). The phone keeps it current from each sign-in reply. When your public IP changes while you are away, you paste the new address, and you do not need to enroll again.

**An admin-issued code, not LAN attestation.** The admin's own action on the LAN-only admin listener is the proof. This removes the sidecar `/attest` round trip and its mixed-content problem in the app.

**A narrow scope.** A device session can do only the four actions above, and open your services. Every admin route refuses it, including the password change and device management ([middleware.ts](../auth/middleware.ts)). This matters when your public address and your admin address share a host name, because a browser sends a cookie to every port of a host.

</details>

## Tasks

- [-] Mark `trusted_devices.origin_kind` as audit-only, not used for auth (the column does not land; the key alone identifies a device)
- [x] Make each signed device request work once: a random nonce in the signed string, kept in memory for the time window. Key it on the nonce, not on the signature, because a P-256 ECDSA signature can be changed into a second valid one
- [x] Check a device's signature, and keep the list of enrolled devices
  - [x] Verify a P-256 signature over the method, path, time, and body, and refuse old timestamps
  - [x] Keep enrolled devices in a table, with a nickname, the public key, and a status
- [x] Let a device log in, with a session that can do less than yours
  - [x] `POST /device-rpc/login` sets a device-scoped session cookie
  - [x] `GET /auth/status` says whether a session is `admin` or `device`
  - [x] Answer the device actions: list services, invite a friend, and log out
  - [x] Let the app call the node across origins, so an installed app can talk to a changed address
- [x] Issue one-time enrollment codes from the dashboard
  - [x] Make a code on the admin door, keep only its hash, and let it run out after ten minutes
  - [x] Redeem a code with a new device key, once
  - [x] List, revoke, and delete devices from an admin session only
  - [x] Enroll the device you are using from Settings, with "Trust this device" next to the code ([TrustedDevices.tsx](../../../client/src/pages/TrustedDevices.tsx))
  - [x] Revoke by removing the device, and offer "Enroll this phone again" on a refused phone's road screen ([DeviceView.tsx](../../../client/src/pages/DeviceView.tsx))
  - [x] Scan the enrollment QR code inside the app, so an installed app enrolls itself and not the browser ([EnrollDevice.tsx](../../../client/src/pages/EnrollDevice.tsx))
- [x] Let a device show that it trusts the node's current CA
  - [x] Answer a signed `POST /device-rpc/ca-check` on the admin door, from the app at the door's own address, and record the CA for the device
  - [x] Record the address each device last used on each door, and whether the door sent Let's Encrypt there, so the CA panel shows which devices need the personal CA
  - [x] Test that the route refuses an unsigned request, a removed device, and other origins
- [x] Refuse a device session on every admin route, not only on device management
- [x] List friends, retry a waiting invite, and send your card from the road screen's Friends page; block and remove stay on the dashboard ([routes.ts](routes.ts), [RoadFriends.tsx](../../../client/src/pages/RoadFriends.tsx))
- [x] Open a service from the road screen with a one-visit link, so iOS keeps the session cookie. iOS drops the cookie from the sign-in, because the app calls the public door from another site
- [x] Open an app with its own name, such as GoToSocial, from the road screen at its `.idknet` address, through the tunnel. A service with no path and no address shows its name only
- [x] End a removed device's session at once: the service proxy and the service door check that the device is still enrolled
- [-] Remove the legacy LAN-attestation enrollment route (it does not land; the enrollment code replaced it before it shipped)
- [ ] Add a host-shell script in `scripts/` that recovers owner access when all devices and the password are lost
- [ ] In the private mode, retire the road screen once every device uses the tunnel: away from home, each device opens the same admin pages as at home (D15). In the easy mode, the road screen moves to the bare Duck DNS name on the public apps door, and the device key stays the way in from the road (D18 on [Owner access](../../../../docs/features/owner-access.md "owner-access"))
