# Slice 5 Design: Peer Signs Guestbook via curl

## Goal

Two IDK-Net instances running on the same machine. Instance A signs a request with Ed25519 and POSTs to Instance B's guestbook. Instance B's owner logs in and sees the entry from Instance A.

## Architecture Overview

```
Instance A                                    Instance B
+-----------+                                +-----------+
|  Gateway  |                                |  Gateway  |
|  :8080    |                                |  :8081    |
+-----+-----+                                +-----+-----+
      |                                            |
      | (CLI script reads private key)             |
      v                                            |
+-----+-----+     Signed POST /entries      +-----+-----+
|   CLI     |------------------------------>| Guestbook |
|  Script   |  X-IDK-Signature              |  Service  |
+-----------+  X-IDK-PublicKey              +-----+-----+
                                                  |
                                            Query trust store
                                                  |
                                            +-----+-----+
                                            |  Gateway  |
                                            |  :8081    |
                                            +-----------+
```

## Design Decisions

### 1. Signature Verification Location

**Decision:** Signature verification happens at the guestbook service, not the gateway.

**Rationale:**
- The guestbook is the service that needs to know "who signed this request"
- The gateway proxy doesn't need to intercept peer-to-peer requests
- Matches v1's architecture: services verify signatures themselves
- Keeps the gateway simple: it only handles local user auth

### 2. Trust Store Lookup

**Decision:** Guestbook queries gateway's trust store API to check if a peer is trusted.

**Rationale:**
- Simplest to implement for Slice 5
- Single source of truth for trust store (gateway owns it)
- Slight latency cost (internal network call), acceptable for now
- Can optimize later (gateway injects trust info, or services cache trust data)

### 3. Private Key Access for CLI Demo

**Decision:** CLI script reads private key directly from Instance A's database.

**Rationale:**
- Simplest approach for demo purposes
- Gateway can add a signing endpoint in Slice 6 when the browser UI needs it
- The CLI script is a demo tool, not production code

## Components

### Request Signing (gateway/server/src/crypto/)

Port from v1 with minimal changes:

**signing.ts**
- `signRequest(method, path, body, privateKey, publicKey)` → `{ signature, publicKey }`
- Signature payload format: `<timestamp>:<method>:<path>:<body-hash>`
- Returns headers: `X-IDK-Signature: <timestamp>:<base64-sig>`, `X-IDK-PublicKey: ed25519:<base64-key>`

**hash.ts**
- `hashBody(body: string | null)` → SHA-256 hex hash
- Empty/null body → hash of empty string
- Used in both signing and verification

**verification.ts**
- `verifySignature(method, path, body, signatureHeader, publicKeyHeader, timeWindowSeconds?)` → `VerificationResult`
- Time window: 5 minutes max age, 60 seconds clock skew tolerance
- Returns `{ valid: true, publicKey, timestamp }` or `{ valid: false, error: 'reason' }`

### Signature Middleware (guestbook/server/src/)

**signature-middleware.ts**
- Fastify preHandler hook
- Checks for `X-IDK-Signature` and `X-IDK-PublicKey` headers
- Calls `verifySignature()`
- On success: attaches `request.peer = { publicKey, timestamp }`
- On failure: returns 401 with error code

### Trust Store Client (guestbook/server/src/)

**trust-client.ts**
- `createTrustClient(gatewayUrl: string)` → `{ getPeerByPublicKey(key) }`
- Calls `GET {gatewayUrl}/internal/peers/{publicKey}`
- Returns peer info (nickname, status) or null if unknown

### Gateway Trust Store API Addition

**trust-store/routes.ts**
- Add `GET /internal/peers/:publicKey` endpoint
- Returns peer info if found, 404 if not
- Internal-only (no auth required, Docker network isolation)

### Guestbook Dual Auth

**routes.ts** changes:
```
onRequest hook →
  if has X-IDK-Signature header:
    verify signature
    query gateway trust store
    if trusted: request.peer = { publicKey, nickname }
    if blocked: 403 Forbidden
    if unknown: 403 Forbidden (must be explicitly trusted)
  else if has idk_session cookie:
    verify JWT → request.user = { username }
  else:
    401 Unauthorized
```

**Entry creation:**
- Local user: `author = username`, `source = 'local'`, `peerPublicKey = null`
- Trusted peer: `author = peer.nickname`, `source = 'peer'`, `peerPublicKey = peer.publicKey`

### Database Schema

**guestbook_entries migration:**
```sql
ALTER TABLE guestbook_entries ADD COLUMN peer_public_key TEXT;
```

### CLI Demo Script

**scripts/sign-guestbook-entry.ts**
- Reads private key from Instance A's database (via DATABASE_URL)
- Signs a POST request to the target guestbook
- Sends the request with signature headers
- Reports success/failure

Usage:
```bash
DATABASE_URL=postgres://... npx tsx scripts/sign-guestbook-entry.ts \
  --target http://localhost:8081/guestbook/entries \
  --message "Hello from Instance A!"
```

## Demo Flow

1. Start two instances:
   ```bash
   IDK_PORT=8080 docker compose -p idk-a up
   IDK_PORT=8081 docker compose -p idk-b up
   ```

2. Set up both instances (create owner passwords via browser)

3. On Instance A: Settings → copy contact card JSON

4. On Instance B: Settings → paste contact card → Add Peer

5. Run CLI script:
   ```bash
   docker compose -p idk-a exec gateway \
     npx tsx scripts/sign-guestbook-entry.ts \
       --target http://idk-b-gateway-1:8080/guestbook/entries \
       --message "Hello from Instance A!"
   ```

6. On Instance B: Navigate to guestbook, see entry from Instance A

## File Structure

**New files:**
```
gateway/server/src/crypto/
  signing.ts          # signRequest()
  verification.ts     # verifySignature()
  hash.ts             # hashBody()

services/guestbook/server/src/
  signature-middleware.ts   # Signature verification middleware
  trust-client.ts           # Client to query gateway trust store

scripts/
  sign-guestbook-entry.ts   # CLI demo script
```

**Modified files:**
```
gateway/server/src/trust-store/routes.ts  # Add internal peer lookup
services/guestbook/server/src/routes.ts   # Dual auth
services/guestbook/server/src/db/schema.ts # Add peer_public_key
```

## Security Considerations

1. **Replay protection:** Signatures expire after 5 minutes via timestamp validation
2. **Trust verification:** Unknown peers are rejected (must be explicitly trusted)
3. **Internal API security:** `/internal/*` endpoints rely on Docker network isolation
4. **Clock skew:** 60-second tolerance for clock differences between instances

## Future Improvements (Slice 6+)

1. Gateway signing endpoint (browser UI can request signed outbound messages)
2. Gateway injects trust status header (avoid guestbook→gateway API call)
3. Nonce store for strict replay prevention within time window
