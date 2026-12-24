---
id: owner-auth
title: Owner authentication
summary: >-
  Lets you, the owner, log in to your node with a password. It also lets services
  accept either your login or a trusted peer's signature.
parent: gateway
parents:
  concern: security
kind: module
code:
  - gateway/server/src/auth/
aliases: [login, password, session, session cookie, dual auth, idk_session, Owner authentication]
tags: [system/gateway/owner-auth, concern/security/owner-auth]
---

# Owner authentication

You manage your node from the admin dashboard. The node has one owner account. You set its password the first time you open the dashboard. After you log in, your browser keeps a session cookie for 7 days.

Services on your node can be used by you and by your trusted friends. You prove who you are with your session. A friend's node proves who it is with a signature. The gateway accepts either one on service routes.

```mermaid
flowchart TD
  owner_auth[Owner authentication] --> first_boot_setup[First-boot setup]
  owner_auth -->|guards| trust_store[Trust store]
  owner_auth -->|guards| identity[Identity]
  owner_auth -->|dual auth for| proxy[Proxy]
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [First-boot setup](../../../../docs/features/first-boot-setup.md "first-boot-setup") · [Trust store](../trust-store/README.md "trust-store") · [Identity](../identity/README.md "identity") · [Proxy](../proxy/README.md "proxy")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [First-boot setup](../../../../docs/features/first-boot-setup.md "first-boot-setup"): Gets a new node ready to use. You choose a node name and an owner password, and the node makes its own keys and certificates.
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

### Login flow

```mermaid
sequenceDiagram
  participant B as Your browser
  participant N as Your node (admin listener)
  B->>N: POST /auth/login {password}
  N-->>B: Set-Cookie: idk_session=<JWT>
  B->>N: Later requests send the cookie
```

### Routes

[routes.ts](routes.ts):

| Route                | Auth       | Effect                                                                                                                                                                                                        |
| -------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /auth/status`   | open       | `{setup, loggedIn}`. A `scope` field for device sessions is planned; see [Trusted devices](../device-rpc/README.md "trusted-devices").                                                                        |
| `POST /auth/setup`   | open, once | Create the `owner` credential (password at least 8 characters), set the nickname, log in. 409 after the first time. See [First-boot setup](../../../../docs/features/first-boot-setup.md "first-boot-setup"). |
| `POST /auth/login`   | open       | Check the password; set the session cookie.                                                                                                                                                                   |
| `PUT /auth/password` | session    | Set a new password (at least 8 characters).                                                                                                                                                                   |
| `POST /auth/logout`  | open       | Clear the cookie.                                                                                                                                                                                             |

Passwords are hashed with argon2id ([password.ts](password.ts)). The session is a JWT (`{username}`, 7 days) in the `idk_session` cookie, with `httpOnly` and `SameSite=Lax`. The JWT secret is described on the [Security](../../../../docs/concerns/security.md "security") page.

### Middleware

[middleware.ts](middleware.ts):

- `authenticateSession` checks the cookie and sets `request.user`. It is the one check for "is this a valid session".
- `requireSession` redirects to `/` on failure (for browser pages); `requireSessionJson` returns 401 (for API routes).
- `createSessionMiddleware` is used on service prefix routes ([Proxy](../proxy/README.md "proxy")). It requires your live session: a password session, or a trusted device that is still enrolled. Without it, it redirects to `/`. Before it runs, the proxy answers 403 to a call with a friend's signature header. A friend's node reaches an app by name, through the inbound router.

### A sign-in through the tunnel

When you sign in with the password through the owner tunnel, the session names the tunnel device (a `tunnelDeviceId` claim). The admin door names the active tunnel device behind each request from the socket's two addresses, never from a header ([tunnel-access.ts](tunnel-access.ts)). A connection to the node's tunnel address from an active device's tunnel address comes from that device: WireGuard drops a packet whose source does not match its key, and the tunnel's firewall drops a packet to the node's tunnel address that does not come in on the tunnel. `authenticateSession` accepts a session with the claim only from that device. So:

- A revoke ends the session at once, because each request looks the device up again.
- The cookie does not work through another device's tunnel, on the home network, or on the friends' door.
- A sign-in on the home network has no claim, and works on the tunnel too.
- A sign-in through the tunnel from an address with no active device gets 403: a device that you just revoked, before the tunnel drops it, or a lookup that failed. So every password cookie made on the tunnel is tied to a device.

The tunnel alone signs in nothing. The password still does, and the trusted devices still sign in the road screen. (An earlier plan signed a device in by its tunnel address alone. A review showed that this signs in every app on the device, not only its browser, so D15 dropped it.)

### Open endpoints

These need no session: `GET /auth/status`, `POST /auth/setup`, `POST /auth/login`, `POST /auth/logout`, the admin dashboard files under `/admin/`, `GET /identity`, the signed `/peer-rpc/*` routes, and the `/internal/*` routes on the peer listener (guarded by caller address). Everything else on the admin listener needs a session. Service routes on both listeners take only your session. A friend's node reaches an app by name, through the inbound router.

</details>

## Tasks

- [ ] Set the `Secure` flag on the session cookie and redirect HTTP to HTTPS
- [x] Limit the rate of login attempts: after ten wrong passwords from one address, the door says how long to wait ([login-limiter.ts](login-limiter.ts))
  - [x] Tell the owner how long to wait after too many attempts ([Login.tsx](../../../client/src/pages/Login.tsx))
- [ ] Require the current password to change the password ([routes.ts](routes.ts) `PUT /auth/password` checks only the session)
