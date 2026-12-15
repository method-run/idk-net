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

<!-- idk-plans:progress:start (generated) -->
◐ 41% (17/41) · 10 deferred · 6 dropped
<!-- idk-plans:progress:end -->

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
- [First-boot setup](../../../../docs/features/first-boot-setup.md "first-boot-setup"): Gets a new node ready to use. You choose a node name and an owner password, and the node makes its own keys and certificates. ◐ 42% (16/38) · 10 deferred · 6 dropped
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
- `createDualAuthMiddleware` is used on service prefix routes ([Proxy](../proxy/README.md "proxy")). When both `X-IDK-Signature` and `X-IDK-PublicKey` are present, it looks up the key in the [Trust store](../trust-store/README.md "trust-store") and verifies both signatures over the raw body, with `X-IDK-Signature-PQ` checked by the friend's ML-DSA-87 key ([Crypto](../crypto/README.md "crypto")). An unknown key or a bad signature gets 401. A known friend that is not `trusted` gets 403. It stores the peer on the request, and the proxy adds the `x-peer-*` headers. Without signature headers, it falls back to the session cookie and redirects to `/` on failure.

### Open endpoints

These need no session: `GET /auth/status`, `POST /auth/setup`, `POST /auth/login`, `POST /auth/logout`, the admin dashboard files under `/admin/`, `GET /identity`, the signed `/peer-rpc/*` routes, and the `/internal/*` routes on the peer listener (guarded by caller address). Everything else on the admin listener needs a session. Service routes need a session or a peer signature.

</details>

## Tasks

- [ ] Set the `Secure` flag on the session cookie and redirect HTTP to HTTPS
- [x] Limit the rate of login attempts: after ten wrong passwords from one address, the door says how long to wait ([login-limiter.ts](login-limiter.ts))
  - [x] Tell the owner how long to wait after too many attempts ([Login.tsx](../../../client/src/pages/Login.tsx))
- [ ] Require the current password to change the password ([routes.ts](routes.ts) `PUT /auth/password` checks only the session)
