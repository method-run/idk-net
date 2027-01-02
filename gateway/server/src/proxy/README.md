---
id: proxy
title: Proxy
summary: >-
  Carries requests between your services and your friends' services. It signs requests
  that go out and checks requests that come in.
parent: gateway
parents:
  concern: security.peer-auth
kind: module
code:
  - gateway/server/src/proxy/
aliases: [outbound proxy, inbound router, service prefix proxy, routing, idknet host]
tags: [system/gateway/proxy, concern/security/peer-auth/proxy]
---

# Proxy

Your services do not need to know about keys or signatures. A service on your node asks for a friend's service by name, such as `guestbook.a1b2c3d4.idknet`. The gateway catches that request, signs it, and sends it to your friend's node. Your friend's gateway checks the signature and passes the request to their service, with a note that says who sent it.

The proxy only talks to friends that you trust. A request for any other node fails.

The proxy passes a request through byte for byte: the body, and every header that the service sent. So a federated app's own signature (an ActivityPub HTTP Signature) still checks out on your friend's node.

<details>
<summary>How it works</summary>

### Which way a request goes

The `Host` header decides the direction. [idknet-host.ts](idknet-host.ts) `parseIdknetHost` reads `<hash>.idknet` or `<service>.<hash>.idknet` (a port is ignored; more labels mean "not .idknet").

| Host                            | Direction                                       | Module                                          |
| ------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `*.<peer hash>.idknet`          | Outbound: sign and forward to the trusted peer. | [outbound.ts](outbound.ts)                      |
| `<service>.<own hash>.idknet`   | Inbound: verify and route to a local service.   | [inbound.ts](inbound.ts)                        |
| Other host, path `/<service>/…` | Service prefix proxy, your own session only.    | `registerServiceProxies` in [app.ts](../app.ts) |

On the peer door, the service prefix proxy answers 404 to any `.idknet` Host, such as the bare `<own hash>.idknet`. A friend's node reaches a service at `<service>.<hash>.idknet`, through the inbound router, and never through the service prefix proxy (see "Service prefix proxy" below).

```mermaid
flowchart LR
  svcA[Alice's service] -->|Host: guestbook.bob-hash.idknet| outA[Alice gateway: outbound]
  outA -->|signed, HTTPS, pinned| inB[Bob gateway: inbound]
  inB -->|x-peer-publickey, x-peer-nickname| svcB[Bob's guestbook]
```

### Outbound

The hook checks only the caller: it must be a container on this node, else 403. `relayToFriend` in [outbound.ts](outbound.ts) does the rest, so the egress door calls it behind its own check.

**The egress door** ([egress-door.ts](egress-door.ts)) is the one way out for the apps you add on the Services page. It listens on the gateway's apps address, port 443, and not on the computer. The apps DNS sends every `.idknet` name there. The door works in four steps:

1. **The caller.** When a connection opens, before TLS, the door finds the app that calls from that address: an app that is on, has egress `peers`, and whose `app-<name>` gives exactly one address, inside the apps' range. Anyone else is dropped, so a container that is not an app can not learn which friends have a certificate. A lookup that fails drops the connection too. The door keeps the list of app addresses for 5 seconds, and checks again on each request (403, or 503 when it can not tell).
2. **The certificate and the name.** The app asks for a name, such as `social.<friendhash>.idknet`. The door shows a certificate for `<friendhash>.idknet` and `*.<friendhash>.idknet`, signed by the personal CA. A name that is not in your friend list, your own hash, a bare hash, a public name, or no name gets no certificate, so the connection fails. A friend you blocked, or one that has not added you yet, gets a certificate, and each request then gets 403. When you remove a friend, a new connection for their name fails the handshake, because the node no longer knows the name. A connection that was already open gets 403. The door keeps each certificate in memory, signs it again when the CA changes or 30 days before it runs out, and drops it when the friend leaves your friend list. A block keeps it, so an unblock needs no new signing. During the overlap after a CA switch, it also sends the old CA's copy of the new CA. The `Host` must be the name the connection asked for (else 421), and the request target must be a path (else 400). The door then reads the friend's status again, on each request: a blocked friend gets 403 `This friend is blocked`, and a friend that is not `trusted` for another reason gets 403 too. A 403 does not count against the limits. When the door can not read the status, the app gets 503 with `Retry-After: 1`.
3. **The limits** ([call-limits.ts](call-limits.ts)).
   - Only 4 calls to one friend may run at once, from all apps behind the door together. More gets 503, with `Retry-After: 1`. This keeps the door from flooding one friend. GoToSocial's own limit for each name is set to 4 too, so it waits in its own queue for one busy friend.
   - Only 16 calls may run at once through the whole door. More gets 503 too. With the 10 MB cap on an answer and the 1 MB cap on a body, this caps the door's memory at about 180 MB, however many friends you have.
   - Each app may send 600 calls a minute, to all friends together. More gets 429, with `Retry-After` set to the seconds left in the minute. A call refused with 503 does not count.
   - A call holds its place until the answer is sent or the app hangs up. An app must send its whole request within 60 seconds, else the door closes the connection and frees the place. A connection with no bytes in either way for 120 seconds closes too, so an app that stops reading an answer frees its place.
   - The counts live in memory, and start again when the gateway restarts.
4. **The relay and the log.** `relayToFriend` signs the call and sends it to the friend, as for any outbound call. When the call ends, the door writes one line to the gateway's log (`egress door: call`):
   - the app, the friend's hash, the method, the path with no query and cut to 256 characters, the status, and the time it took. A query can hold data that the log must not keep.
   - `refused` when the door did not relay the call: `name` (421), `path` (400), `caller` (403), `caller-check` (503), `blocked` (403), `not-friend` (403: a friend that has not added you yet, or a node that you removed while an app's connection was open), `status-check` (503, the door could not read the friend's status), `busy` (503), or `rate` (429).
   - `aborted: true` and no status when the app hung up first.

   A connection that the caller check drops gets no line. A relay that fails logs its error, with no request details.

`relayToFriend` works in these steps:

1. The request target must be a path, else 400. `node.<hash>.idknet` gets 404.
2. Look up the hash domain in the [Trust store](../trust-store/README.md "trust-store"). Not found: 502. In your friend list but not `trusted`, for example blocked: 403, so the app drops the call. The 403 for a blocked friend carries `x-idk-refused: blocked`, so the messenger can say "You blocked this friend." The relay drops that header from a friend's answer, so a friend's node can not set it. The relay reads the friend again after the egress door did, because a block can land between the two reads.
3. Read the body (non-GET/HEAD) as raw bytes, at most 1 MB ([body.ts](body.ts)); larger: 413.
4. Sign method, URL and the body bytes with both node keys ([Identity](../identity/README.md "identity"), format on [Crypto](../crypto/README.md "crypto")).
5. Copy the service's headers as they are, with the friend policy in "Which headers cross" below. Then set `Host` (the same name the service asked for), `Content-Length`, and the node signatures.
6. Send to `endpoints[0]` + the same path with `createPinnedHttpRequest` ([Network helpers](../net/README.md "net")). It trusts only the friend's node CA, and asks for the friend's `<hash>.idknet` name (see [TLS certificates](../tls/README.md "tls")). An HTTPS friend with no node CA on file gets 502.
7. Give up if the peer does not connect within 5 seconds. A node that is off fails fast. Wait at most 30 seconds in all, and read at most 10 MB of response. Stop the call when the service hangs up. On failure, log the friend, the service, and the reason, and answer 502.
8. Relay the raw bytes. Drop hop-by-hop headers, `content-length` and `set-cookie` (a peer must not set cookies on your gateway's origin). Keep `content-encoding`, because the bytes are still encoded.

The outbound proxy uses `http.request`, not `fetch`, because Node's `fetch` (undici) drops a custom `Host` header (commit d1775d4).

### Inbound

Two timeouts on the friends' door keep a slow caller on the internet from holding it open. They cover every route on the door, the HTTP door too, and the service prefix proxy as well as the inbound router.

- A request that is not whole in 60 seconds ends. Node checks every 30 seconds, so a slow request ends within 90 seconds.
- A connection with no bytes in either way for 120 seconds closes. So a caller that stops reading an answer frees its place in the limits.

1. Host must be `<service>.<own hash>.idknet`. Host is read in any case, with or without a trailing dot.
2. The request target must be a path (origin form), else 400. An absolute URL or a bare authority never reaches the app.
3. Read the body as raw bytes (1 MB limit).
4. Require `X-IDK-Signature` and `X-IDK-PublicKey` (else 401).
5. Look up the key in the [Trust store](../trust-store/README.md "trust-store"), and verify both signatures, `X-IDK-Signature` and `X-IDK-Signature-PQ`, with the friend's two keys ([Crypto](../crypto/README.md "crypto")). An unknown key has no ML-DSA-87 key on file, so it gets 401, the same as a bad signature. A known friend that is not `trusted` gets 403.
6. Find the service. The router reads the [Service registry](../services/README.md "service-registry") on each request, so an app you add or turn off counts at once. The rule is in [friend-access.ts](../services/friend-access.ts): friends reach a service that is on, and that is on a path (`path`, such as the guestbook) or has its own name and talks to friends (`host` with egress `peers`, such as GoToSocial). Every other service is closed to friends: a web client, such as Phanpy, a `dedicated-port` service, and any kind added later.
   - An app that is off, but open to friends when it is on, gets 503 with `Retry-After: 30`. A federated app tries a 5xx again later, but drops a post after a 4xx, so a short stop of your app does not lose friends' posts.
   - A services table that can not be read gets 503 with `Retry-After: 30` too. The router logs the error, and the friend never sees it.
   - Any other name gets 404.
   - This step comes after the signatures, so a caller who is not your friend can not learn which apps you run. A 503 tells only a friend that the app exists.
7. Refuse the paths that belong to you, not to federation, with 403 ([friend-paths.ts](friend-paths.ts)). Each service has its own refuse list, and the lookup in step 6 gives it to the router. A service with no list of its own gets the default for its kind ([Service registry](../services/README.md "service-registry")). The first path segment must not be on the list. A GoToSocial app refuses `auth` (sign-in), `oauth`, `api` (the client API), `settings`, `admin`, and `metrics` (GoToSocial's Prometheus page). The guestbook refuses nothing. The check decodes the path the way an app does, so `/%61pi/` and `//api` are refused too.
8. Limit each friend ([call-limits.ts](call-limits.ts)). The app sees every friend come from the gateway's address, so it can not limit each friend; the gateway does.
   - Only 8 of one friend's calls may run at once, and 32 from all friends. More gets 503, with `Retry-After: 1`.
   - Each friend may send 1200 calls a minute. More gets 429, with `Retry-After` set to the seconds left in the minute. A call refused with 503 does not count.
   - A call refused with 404 (step 6) or 403 (step 7) counts in the friend's minute too, so a friend that sends only bad calls meets the limit. Past the limit, that call gets 429 instead. It takes no place, because the app never gets it. A friend that is not trusted, such as a blocked one, is not counted: it gets 403 at step 5.
   - These are twice the egress door's limits, so a friend's normal traffic rarely meets them. A burst can still get 503 or 429, and GoToSocial tries again later.
   - A call holds its place until the answer is sent or the friend hangs up, also when the friend hangs up before this step. A call refused before this step takes no place.
   - The HTTP and HTTPS doors share one set of counts, so a friend can not use each door's share.
   - With the 10 MB cap on an answer and the 1 MB cap on a body, 32 calls cap the router's memory at about 350 MB. A body that the router reads before it checks the signatures holds no place, so this cap does not cover it: the timeouts and the 1 MB limit do.
   - The counts live in memory, and start again when the gateway restarts.
9. Copy the friend's headers as they are, with the friend policy in "Which headers cross" below. Then set `Host` (the name the friend asked for, not the upstream address), `Content-Length`, `X-Forwarded-Proto: https`, `x-peer-publickey`, and `x-peer-nickname`. The caller's own `x-peer-*` never pass. `x-peer-nickname` is percent-encoded (UTF-8), because a header value must be ASCII and a friend's name can hold an emoji. A service decodes it.
10. Forward the body bytes to `<service upstream><path>` with `http.request`. Node's `fetch` would change `Host` to the upstream address and decode the response.
11. Give up after 30 seconds, when the response is over 10 MB, or when the friend hangs up. On failure, log a warning with the friend, the service, and the reason, and answer 502. A friend who hung up gets no warning, because the app did not fail. Relay the response as raw bytes, still encoded, without hop-by-hop headers, `content-length`, and `set-cookie` (a friend's node never holds a session in your app).

The router writes one info line (`inbound router: call`) for each call that passes step 1, when the call ends, also when the friend hangs up first. The line carries the request's id, so it joins the request's other lines.

- The line has the friend, the service, the method, the path, the status, and the time. The friend is the friend's hash, or the friend's public key when the friend has no hash on file. The same key counts the friend in the limits.
- A call the router did not pass on has a `refused` reason: `target` (400), `body` (413), `unsigned` (no signature headers, 401), `signature` (a known friend's signatures fail, 401), `unknown` (no friend has the key, 401), `untrusted` (the signatures pass, but the friend is not trusted, for example blocked, 403), `service` (404), `service-off` (503), `lookup` (503), `path` (403), `busy` (503), `rate` (429), or `error` (the gateway failed, 500).
- A call has `aborted: true` and no status when the friend hung up before the router finished writing the answer. A finished answer does not prove that the friend got it.
- Until the signatures pass, there is no friend: a key that no signature proves names no one. An `untrusted` call names the friend, because the signatures passed.
- The path has no query, because a query can hold data the log must not keep. The router cuts the path to 256 characters. It keeps the rest of the path, so an app that puts secrets in path segments has them in the log.
- Refusals before the signatures are at info too, so you see the probes on your door. Docker keeps each container's log in at most 5 files of 10 MB, so the log can not fill the disk.
- Fastify's own request lines are off on the friends' door, and so are the path proxy's lines. A server error logs one error line with no request object, so with no query, and the friend gets an answer with no error text.

### Which headers cross

[relay.ts](relay.ts) has two rules:

- **The shared rule** (`withoutHopByHop`) drops hop-by-hop headers (`Connection`, `Keep-Alive`, `Transfer-Encoding`, `Upgrade`, `TE`, `Trailer`, `Proxy-*`), and each header that `Connection` names. Every hop uses it, and both directions use it for responses.
- **The friend policy** (`friendRequestHeaders`) is for requests between nodes only. A planned route for your own devices needs the app's cookies, so it must use a policy of its own.

The friend policy is a deny list, not an allow list: an app's signature can cover any header, so every header the app sent must arrive. On top of the shared rule, it drops only these:

- `Host`, `Content-Length`, and `Expect`: the relay sets the first two itself, and has already read the body.
- `Cookie`: a call between nodes carries no browser session, so `idk_session` never leaves your node and never reaches an app.
- `Forwarded`, `X-Forwarded-*`, and `X-Real-IP`: only the ingress says how a request arrived.
- `X-HTTP-Method-Override`, `X-Method-Override`, `X-Original-URL`, and `X-Rewrite-URL`: some apps act on these in place of the method or the path. The signatures cover the method and the path, and the refuse list checks the path, so these could turn a signed GET into a DELETE, or reach a refused path.
- `x-idk-*` and `x-peer-*`: the node signatures and the sender's name. Only the gateway sets them, after the caller's copy is gone.

### Service prefix proxy

For each service, `/<name>/*` is proxied to the upstream URL with the prefix removed (`GET /guestbook/entries` → `http://guestbook:3001/entries`). It runs on both the peer and admin listeners, for your own session only. Its pre-handler works in these steps:

1. On the peer door, answer 404 to any `.idknet` Host, and log a debug line.
2. Answer 403 to a call with a friend's signature header (`X-IDK-Signature` or `X-IDK-PublicKey`, also when empty), and log an info line with the service name. This holds also with your session cookie, because such a call came the wrong way.
3. Delete every incoming `x-peer-*` header, so no caller can claim to be a friend to the app.
4. Require your live session: a password session, or a trusted device that is still enrolled (see [Owner authentication](../auth/README.md "owner-auth")). Without it, redirect to `/`.

On the peer door, the road screen's "Open guestbook" link uses the service prefix proxy with your session. A friend's node never needs it. Even the guestbook reads a friend's guestbook at `guestbook.<hash>.idknet`. So a friend's node reaches an app only through the inbound router, with its checks: the services table on each request, the refused paths, the friend's limits, and the call line.

The path proxy uses the path map from boot. So an app you turn off stays open to your own session there until the gateway restarts.

### Owner `.idknet` routing

On the admin door, a request for one of your own `host` services, `<service>.<own hash>.idknet`, goes to that service before the admin app sees it ([owner-host.ts](owner-host.ts)). The public name stored with the service, such as `<service>.<duck>.duckdns.org`, goes there too, with the same rules. A `host` service you add in the easy mode gets that name, and keeps it after a mode change or a new Duck DNS name. The bare `<duck>.duckdns.org` and the admin name belong to no app, so they go to the admin app as before. The door looks up a public name only for a Host that could be one (three labels or more, not `.idknet`, not an IP address). A failed lookup goes to the admin app, with one log line a minute at most. The friends' door never routes a public name, and its path proxy answers 404 to one, as it does to `.idknet` names. The forwarding (`registerAppRouting`) is apart from the decision, so the public apps door reuses it with its own rules and a gate. Every other name goes to the admin app, on port 8444 and on port 443 alike. The [Owner tunnel](../owner-tunnel/README.md "owner-tunnel") ends at this door too: port 443 and port 8444 on the node's tunnel address reach it, with the same rules.

- The request keeps its Host, its path, and the app's cookies. The gateway removes only its own session cookie, the caller's forwarding and client-address headers (such as `X-Forwarded-Port`, `True-Client-IP`, and `CF-Connecting-IP`), and `x-idk-*` and `x-peer-*`. It then sets `X-Forwarded-For`, `X-Forwarded-Proto: https`, and `X-Forwarded-Host`.
- Only a path is a target. An absolute URL gets 400, because it would let the caller choose the Host that the app sees.
- Bodies stream in both directions with no size limit. A connection with no bytes for 5 minutes closes.
- Websockets pass through. When one side closes, the gateway closes both. A socket that resets during the service lookup closes with no effect on the gateway.
- If the app does not answer, you get 502 and a short message.
- idk-net asks for no sign-in here: the app has its own. The admin door is for your home network and your devices on the tunnel only.

### Public apps door

In the easy mode, your apps answer on the internet at their public names, such as `social.<duck>.duckdns.org`, through the public apps door ([public-apps-door.ts](public-apps-door.ts)). It listens on its own port, 8446, and the router's external port 443 goes there. When another server at home already has 443, the router opens another port, and `IDK_PUBLIC_APPS_OUTSIDE_PORT` names it, so every link the node makes to an app or to the trust page keeps that port. Only your trusted devices get in (D19 on [Owner access](../../../../docs/features/owner-access.md "owner-access")).

1. The Host must be the TLS name (SNI). If not, the door answers 421.
2. The door answers only the stored public name of an enabled `host` app, and at the bare Duck DNS name the door's own pages, the road screen, and the road screen's signed calls. Every other name gets 404: the admin name, `.idknet` names, IP addresses, and every name in the private mode. The admin API is not on this door.
3. A request with a good door cookie for that app name goes to the app, with the same forwarding as the admin door (`registerAppRouting`). The door removes its cookie first, so the app never sees it.
4. A page visit with no cookie goes to the device check, `https://<duck>.duckdns.org/.idk-door/check`. Any other request gets 401.
5. At the device check, the page reads this browser's device key for the bare Duck DNS name. With no key, or a key the node does not know, it goes to the trust page first, `https://<duck>.duckdns.org/.idk-door/trust`, and comes back after. The key signs a request for a code, with the same signed string and the same check as the road screen ([verify-request.ts](../device-crypto/verify-request.ts)). Each signed request works once. If the device's clock is wrong, or the signature does not check out, the page says to check the date and time.
6. The node gives a code for that app name and that device. It works once, within a minute. The browser goes to `https://<app name>/.idk-door/callback?code=…&next=…`. A device that you revoked in between gets a plain page that says so, not the device check again.
7. The door swaps the code for the cookie `__Host-idk_app_door`: Secure, HttpOnly, SameSite=Lax, Path=/, for this app name only, for 30 days. Then it sends you to `next`. Only a path on the same name passes as `next`; anything else becomes `/`.

The cookie names the device, the app name, and the end time, and the node signs it with a key from its secret. The key has a label of its own, so the cookie never works as a session on the other doors. On each request, the door checks that the device is still trusted. It keeps the answer for 5 seconds, so a revoke in Trusted devices ends the device's cookies within 5 seconds.

The trust page is the only way to trust a device at the bare Duck DNS name, because the admin page is not on this door. You make a one-time code on the admin page at home, as for any device. In the easy mode, the code's QR code opens the trust page with the code filled in. On the trust page, "Scan the code" opens the rear camera and reads the QR code: the admin page's link or a bare code. The browser's own QR reader does this when it has one; otherwise the page loads jsQR from the door, `/.idk-door/jsqr.js`, only when a scan starts. If the camera is refused or missing, the page says to type the code. The phone then makes its key, which can sign but never leave the browser, and redeems the code with the same rules as the admin door ([enroll.ts](../identity/enroll.ts)). The door redeems codes only; it never makes them. Each refusal gets plain words. A used or expired code says: make a new code, and if you did not use it, check Trusted devices and revoke any device you do not know. There is no limit on tries. After the trust, the page goes on to the device check or the road screen, and only to them. With nowhere to go on to, it links to the road screen at `/`, says to install the app from the browser's menu, and links to each of your apps. The list of apps needs a signed call, so the new key signs it at once.

The door's pages ([public-apps-door-pages.ts](public-apps-door-pages.ts)) have one script each, under a fresh nonce. The policy lets only that script and jsQR from this door run, and lets them talk only to this name. Every value written into a page is escaped for where it goes, so nothing in a link can end a script or add markup. Without JavaScript, the pages say that they need it. The codes live in the gateway's memory ([door-stores.ts](door-stores.ts)), so they assume one gateway process. Settings says how to trust a device in the easy mode. Devices on the tunnel reach your apps through the admin door, as before.

**The road screen** (D18 on [Owner access](../../../../docs/features/owner-access.md "owner-access"); [public-apps-door-road.ts](public-apps-door-road.ts)). At the bare Duck DNS name in the easy mode, the door serves the app (PWA) under `/admin/`, because the app is built for that path, and `/` goes there. It sends a file of the built app as it is, and the page for every other path under `/admin/`. So the manifest and the service worker are there, and the app installs from `https://<duck>.duckdns.org/`. The door puts a mark in the page, `<meta name="idk-road-screen">`, so the app shows only the road screen and never asks the admin API (client [road-only.ts](../../../client/src/lib/road-only.ts)). The page's policy lets only the app's own scripts run, and lets the app talk only to this name. The road screen's signed calls are on this name too, with no CORS and no session cookie ([Trusted devices](../device-rpc/README.md "trusted-devices")). The admin API, `/auth/*`, `/identity/*`, and `/services` are not on this door; every one of them gets 404 there.

On the peer door, a request for `<service>.<own hash>.idknet` without a peer signature gets 401. A friend's node reaches a `host` service there only when it has egress `peers`, through the inbound router. See [Owner access](../../../../docs/features/owner-access.md "owner-access").

</details>

<details>
<summary>Why it works this way</summary>

- The outbound proxy dials only trusted peers. This is a network invariant: a local service cannot use the gateway to sign requests to arbitrary hosts.
- The outbound proxy serves only callers on this node: loopback and the Docker network in `INTERNAL_CIDRS`, but not the bridge gateway address, where published-port traffic can appear. The door that carries it is open to the internet, and the proxy signs as your node, so any other caller gets 403. The check runs before the friend lookup, so a stranger can not learn who your friends are. A service on its own network outside `INTERNAL_CIDRS` (planned for managed apps) needs its own allow rule on the planned egress listener.
- Services trust `x-peer-*` headers because only the gateway can set them, after it verifies the signature. This depends on services being reachable only on the Docker network (see [Security](../../../../docs/concerns/security.md "security")). The node adds no secret to these headers. A container that could fake them would be one of our own apps on `idknet`, and such an app already holds the session secret, which is worse. So the protection is a rule: only apps from this repository join `idknet`, and every other app runs on the apps network, where it can not reach them.
- The relay passes the body as bytes, never as text. Decoding to text changes any byte that is not valid UTF-8, and an app's `Digest` header covers the exact bytes. The node signature hashes the same bytes. A text body and its UTF-8 bytes hash the same, so the signing format did not change.
- The service prefix proxy on the peer door refuses `.idknet` names, and on both doors it refuses a friend's signatures. The proxy cuts the `/<service>` prefix, so a federation request would reach the app changed. The admin door keeps `.idknet` names for you.
- A friend's node can reach the whole app at `<service>.<hash>.idknet`, so the inbound router refuses the paths where you sign in and manage the app. A short refuse list breaks less than a full allow list. Each service has its own list, or the default for its kind ([Service registry](../services/README.md "service-registry")). An app of a kind the node does not know gets the GoToSocial list, because it may have sign-in or admin pages at those names.
- The node signature covers the method, the path, and the body, but not `Host`. So a signed request is not bound to one service: a friend could send the same signed request to another service name. The replay guard stops a second use of the same signature.
- The egress door answers a blocked friend with 403, and does not drop the connection. GoToSocial retries a dropped connection for about 4 minutes, then marks the friend's host bad for an hour. With a dropped connection, a reply to a blocked friend's post hung for about 30 seconds while GoToSocial retried, and the posts you made during a block reached the friend after the unblock. A 403 is final: a reply fails at once, nothing you send during a block arrives later, and the host is never marked bad, so deliveries after an unblock are not dropped. A name that is not in your friend list still gets no certificate, so an app can not make the gateway sign certificates for names it makes up.
- Timeouts and size limits exist because a slow or hostile peer could otherwise hold a handler open forever or use up the gateway's memory.

</details>

## Tasks

- [x] Refuse outbound proxy calls from outside the node, so a stranger can not make your node sign a request to a friend ([outbound.ts](outbound.ts), [internal-guard.ts](../internal-guard.ts))
- [x] Give apps an egress door: a certificate for each friend in your friend list, a check of the calling app, then the outbound relay ([egress-door.ts](egress-door.ts); see [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon"))
- [x] Answer an app's call to a blocked friend with 403 at the egress door, so the app drops it and does not retry it after the unblock ([egress-door.ts](egress-door.ts))
- [ ] Refuse to send to an HTTP endpoint when the friend has a node CA on file ([outbound.ts](outbound.ts) sends plain HTTP to an `http:` endpoint)
- [x] Percent-encode `x-peer-nickname` before the inbound router sets it, so a friend's name with an emoji no longer makes the call fail. The guestbook decodes it; the messenger reads only `x-peer-publickey`.
- [x] Route the owner's `<service>.<own hash>.idknet` requests to local services on the admin door (see [Owner access](../../../../docs/features/owner-access.md "owner-access"))
- [x] Route the owner's requests for a service's stored public name on the admin door the same way, and refuse it on the friends' door ([owner-host.ts](owner-host.ts), [idknet-host.ts](idknet-host.ts) `publicNameCandidate`)
- [x] Answer your apps' public names on the public apps door, for your trusted devices only, with a cookie for each app name ([public-apps-door.ts](public-apps-door.ts); the rest of the work is on [Owner access](../../../../docs/features/owner-access.md "owner-access"))
- [x] Serve the road screen and its signed calls at the bare Duck DNS name on the public apps door, with no admin API ([public-apps-door-road.ts](public-apps-door-road.ts))
