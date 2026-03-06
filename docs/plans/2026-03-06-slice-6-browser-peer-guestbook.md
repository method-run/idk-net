# Slice 6: Browser Peer Guestbook

**Goal:** A logged-in user can write in a trusted peer's guestbook from the browser. No CLI required.

**Key principle:** The guestbook service talks to peers the same way any federated service (Mastodon, etc.) would — by making HTTP requests to `<service>.<peer-hash>.idknet`. The gateway handles signing transparently via the outbound proxy. One path for all services.

## Flow

1. Browser loads guestbook page. Fetches trusted peer list from gateway's internal API.
2. User picks a peer from a dropdown, writes a message, submits.
3. Browser sends `POST /entries` to the guestbook service (via gateway proxy) with `{ body, targetDomain }`.
4. Guestbook sees `targetDomain`, makes HTTP POST to `http://guestbook.<targetDomain>.idknet:3001/entries` with `{ body }`.
5. DNS resolves `*.idknet` to the local gateway IP.
6. Gateway outbound proxy intercepts: Host is `.idknet` and not own hash domain. Looks up peer, signs request, forwards to peer's real endpoint.
7. Peer's gateway verifies signature. Host header contains `guestbook.<peer's-own-hash>.idknet`. Inbound router recognizes own hash domain, extracts service name `guestbook`, proxies to local guestbook container.
8. Peer's guestbook creates the entry. Response flows back.

## Request categories

Two categories of outbound peer requests, same signing path:

- **Service-originated:** A service container (guestbook, Mastodon, etc.) makes an HTTP request to `<service>.<peer-hash>.idknet`. DNS resolves to gateway, outbound proxy signs and forwards. The service knows nothing about idk-net signing.
- **Browser-originated (this slice):** The browser tells a service to act on a peer's behalf. The service then makes a service-originated request. From the gateway's perspective, it's identical.

Both converge at the receiving gateway's signature verification and inbound routing.

## Implementation tasks

### Task 1: Internal peer list endpoint

**File:** `gateway/server/src/trust-store/routes.ts`

Add `GET /internal/peers` — returns trusted peers with fields services need:

```json
[
  { "nickname": "alice", "hashDomain": "3f8a1c2b", "status": "trusted" }
]
```

No auth (Docker-internal only, same pattern as `/internal/resolve`). Filtered to trusted peers only.

### Task 2: Inbound Host routing

**File:** `gateway/server/src/proxy/inbound.ts` (new)

When the gateway receives a request with `Host: <service>.<own-hash>.idknet`:
1. Recognize own hash domain — pass to inbound router (outbound proxy already skips these).
2. Extract service name from subdomain.
3. Look up service URL (for now, hardcoded map: `guestbook` -> `GUESTBOOK_URL` env var).
4. Proxy request to the local service container, preserving `x-peer-*` headers injected by `dualAuthMiddleware`.

This is the receiving side. Without it, signed peer requests arrive at the gateway but have nowhere to go.

**File:** `gateway/server/src/app.ts`

Register the inbound routing plugin. It should run after `dualAuthMiddleware` has verified the signature and injected peer headers.

### Task 3: Guestbook server proxy-to-peer

**File:** `services/guestbook/server/src/routes.ts`

Modify `POST /entries`:
- Accept optional `targetDomain` in the request body.
- If `targetDomain` is present, forward the request to `http://guestbook.<targetDomain>.idknet:3001/entries` with `{ body }` (strip `targetDomain` from forwarded body).
- Return the peer's response to the caller.
- If `targetDomain` is absent, existing behavior (store locally).

The guestbook needs the gateway URL for the internal peers API. Pass `GATEWAY_URL` as an env var (e.g., `http://gateway:8080`).

### Task 4: Guestbook client peer selector

**File:** `gateway/client/src/pages/Guestbook.tsx` (or equivalent)

- On mount, fetch `GET /internal/peers` (proxied through gateway at `/guestbook/internal/peers` or directly at `/internal/peers`).
  - Actually: the browser hits the gateway, not the guestbook. The gateway's `/internal/peers` endpoint is what we use. But it's "internal" (no auth). We should either: (a) make the browser call `/peers` (the auth-protected version) and filter to trusted, or (b) add a lightweight auth-protected endpoint that returns just what the dropdown needs.
  - Decision: Use the existing auth-protected `GET /peers` endpoint. The browser already has the session cookie. Filter client-side to `status === 'trusted'`.
- Dropdown: "My Guestbook" (default) + each trusted peer by nickname.
- When peer is selected, form POST includes `targetDomain: peer.hashDomain`.
- Show success/error feedback.

## Docker Compose changes

- Add `GATEWAY_URL=http://gateway:8080` env var to the guestbook service (for fetching internal peer list, if needed server-side).
- Ensure guestbook has `dns: [10.10.0.2]` so `*.idknet` resolves correctly (already configured).

## What this does NOT include

- Reading a peer's guestbook entries (GET from peer) — future slice.
- Inbound routing for arbitrary services (only guestbook for now).
- TLS within Docker (HTTP is fine for dev).
- Service registry / dynamic service discovery (hardcoded service map for now).

## Testing

### Automated
- Unit test: internal peers endpoint returns trusted peers only.
- Unit test: inbound router parses Host header and routes correctly.
- Unit test: guestbook forwards to peer when `targetDomain` is present.

### Manual (two-node setup)
1. Both nodes running (ports 8082, 8083).
2. Log into Node A, go to guestbook page.
3. Select Node B from peer dropdown.
4. Submit a guestbook entry.
5. Log into Node B, check guestbook — entry from Node A should appear with source "peer".
