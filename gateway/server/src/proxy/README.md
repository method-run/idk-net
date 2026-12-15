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

<!-- idk-plans:progress:start (generated) -->
◐ 10% (3/29)
<!-- idk-plans:progress:end -->

Your services do not need to know about keys or signatures. A service on your node asks for a friend's service by name, such as `guestbook.a1b2c3d4.idknet`. The gateway catches that request, signs it, and sends it to your friend's node. Your friend's gateway checks the signature and passes the request to their service, with a note that says who sent it.

The proxy only talks to friends that you trust. A request for any other node fails.

<details>
<summary>How it works</summary>

### Which way a request goes

The `Host` header decides the direction. [idknet-host.ts](idknet-host.ts) `parseIdknetHost` reads `<hash>.idknet` or `<service>.<hash>.idknet` (a port is ignored; more labels mean "not .idknet").

| Host                            | Direction                                       | Module                                          |
| ------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `*.<peer hash>.idknet`          | Outbound: sign and forward to the trusted peer. | [outbound.ts](outbound.ts)                      |
| `<service>.<own hash>.idknet`   | Inbound: verify and route to a local service.   | [inbound.ts](inbound.ts)                        |
| Other host, path `/<service>/…` | Service prefix proxy, dual auth.                | `registerServiceProxies` in [app.ts](../app.ts) |

```mermaid
flowchart LR
  svcA[Alice's service] -->|Host: guestbook.bob-hash.idknet| outA[Alice gateway: outbound]
  outA -->|signed, HTTPS, pinned| inB[Bob gateway: inbound]
  inB -->|x-peer-publickey, x-peer-nickname| svcB[Bob's guestbook]
```

### Outbound

1. Look up the hash domain in the [Trust store](../trust-store/README.md "trust-store"). Not found or not `trusted`: 502.
2. Read the body (non-GET/HEAD), at most 1 MB ([body.ts](body.ts)); larger: 413.
3. Sign method, URL and body with both node keys ([Identity](../identity/README.md "identity"), format on [Crypto](../crypto/README.md "crypto")).
4. Send to `endpoints[0]` + the same path with `createPinnedHttpRequest` ([Network helpers](../net/README.md "net")). It trusts only the friend's node CA, and asks for the friend's `<hash>.idknet` name (see [TLS certificates](../tls/README.md "tls")). An HTTPS friend with no node CA on file gets 502.
5. Give up if the peer does not connect within 5 seconds. A node that is off fails fast. Wait at most 30 seconds in all, and read at most 10 MB of response.
6. Relay the raw bytes. Drop hop-by-hop headers, `content-length` and `set-cookie` (a peer must not set cookies on your gateway's origin). Keep `content-encoding`, because the bytes are still encoded.

The outbound proxy uses `http.request`, not `fetch`, because Node's `fetch` (undici) drops a custom `Host` header (commit d1775d4).

### Inbound

1. Host must be `<service>.<own hash>.idknet`, and `service` must be in the service map (else 502). The map is built at boot from the enabled rows of the [Service registry](../services/README.md "service-registry") in [index.ts](../index.ts).
2. Read the body (1 MB limit).
3. Require `X-IDK-Signature` and `X-IDK-PublicKey` (else 401).
4. Look up the key in the [Trust store](../trust-store/README.md "trust-store"), and verify both signatures, `X-IDK-Signature` and `X-IDK-Signature-PQ`, with the friend's two keys ([Crypto](../crypto/README.md "crypto")). An unknown key has no ML-DSA-87 key on file, so it gets 401, the same as a bad signature. A known friend that is not `trusted` gets 403.
5. Build new request headers from nothing: `x-peer-publickey`, `x-peer-nickname`, and `Content-Type`. No header from the caller is copied, so a caller cannot spoof `x-peer-*`.
6. Forward to `<service upstream><path>` and relay the response as raw bytes, without `transfer-encoding`, `content-encoding` and `content-length` (fetch already decompressed it).

### Service prefix proxy

For each service, `/<name>/*` is proxied to the upstream URL with the full path kept (`GET /guestbook/entries` → `http://guestbook:3001/guestbook/entries`). Its pre-handler first deletes every incoming `x-peer-*` header, then runs dual auth (see [Owner authentication](../auth/README.md "owner-auth")), then adds `x-peer-*` headers only for a verified peer. It runs on both the peer and admin listeners.

### Owner `.idknet` routing

Today a request for `<service>.<own hash>.idknet` without a peer signature gets 401. Routing the owner's own devices by `.idknet` host is planned; see [Owner access](../../../../docs/features/owner-access.md "owner-access").

</details>

<details>
<summary>Why it works this way</summary>

- The outbound proxy dials only trusted peers. This is a network invariant: a local service cannot use the gateway to sign requests to arbitrary hosts.
- The outbound proxy serves only callers on this node: loopback and the Docker network in `INTERNAL_CIDRS`, but not the bridge gateway address, where published-port traffic can appear. The door that carries it is open to the internet, and the proxy signs as your node, so any other caller gets 403. The check runs before the friend lookup, so a stranger can not learn who your friends are. A service on its own network outside `INTERNAL_CIDRS` (planned for managed apps) needs its own allow rule on the planned egress listener.
- Services trust `x-peer-*` headers because only the gateway can set them, after it verifies the signature. This depends on services being reachable only on the Docker network (see [Security](../../../../docs/concerns/security.md "security")).
- Timeouts and size limits exist because a slow or hostile peer could otherwise hold a handler open forever or use up the gateway's memory.

</details>

## Tasks

- [x] Refuse outbound proxy calls from outside the node, so a stranger can not make your node sign a request to a friend ([outbound.ts](outbound.ts), [internal-guard.ts](../internal-guard.ts))
- [ ] Refuse to send to an HTTP endpoint when the friend has a node CA on file ([outbound.ts](outbound.ts) sends plain HTTP to an `http:` endpoint)
- [ ] Protect `x-peer-*` headers with a secret shared between the gateway and each service
- [ ] Route the owner's `<service>.<own hash>.idknet` requests to local services (see [Owner access](../../../../docs/features/owner-access.md "owner-access"))
