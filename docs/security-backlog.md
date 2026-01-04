# Security Backlog

Low-priority security improvements to consider before production deployment.

---

## Rate Limiting

**Location:** Gateway

**Issue:** No rate limiting on API endpoints. A malicious or misconfigured client could overwhelm the server.

**Recommendation:** Add `@fastify/rate-limit` plugin with sensible defaults:
- 100 requests per minute per IP for public endpoints
- Higher limits for authenticated peers

**When to address:** Before exposing the gateway to untrusted networks.

---

## Service Config URL Validation

**Location:** `src/gateway/service-config.ts`

**Issue:** Service configuration URLs (`internalUrl`) are trusted without validation. A malicious config could point to external URLs, potentially leaking internal requests.

**Recommendation:** Validate that `internalUrl` resolves to:
- `localhost` / `127.0.0.1`
- Private network ranges (10.x.x.x, 172.16-31.x.x, 192.168.x.x)

**When to address:** Before accepting user-provided service configurations.

---

## JWT Secret Validation

**Location:** Production entry point (not yet implemented)

**Issue:** No minimum length or entropy check on `jwtSecret`. Weak secrets could be brute-forced.

**Recommendation:** When wiring up the production bootstrap:
- Require `JWT_SECRET` environment variable
- Validate minimum 32 characters
- Consider entropy check (reject all-same-character, sequential patterns)

**When to address:** When implementing production configuration loading.

---

## Trust Store Authorization

**Location:** Trust store HTTP endpoints (not yet implemented)

**Issue:** `addPeer()`, `updatePeer()`, `removePeer()` have no authorization checks at the service layer.

**Recommendation:** When exposing trust store mutations via HTTP:
- Require owner authentication (separate admin key or local-only access)
- Consider: Only allow mutations from localhost or via authenticated owner session

**When to address:** When building Trust Store HTTP Endpoints (Epic 5 remaining work).

---

## Identity Key Rotation

**Location:** Identity system, gossip protocol, trust store

**Issue:** No mechanism to rotate cryptographic keys. If a key is compromised, the owner must create a new identity and manually re-add all peers.

**Challenges:**
- Peers have old public key in their trust store
- Signed rotation announcements are vulnerable to race conditions (attacker could rotate first if they have the compromised key)
- Need transition period where both keys are valid

**Recommendation:** Design a key rotation protocol:
1. Support multiple active keys per identity (primary + backup)
2. Rotation announcements signed by old key, containing new key
3. Transition period where peers accept both keys
4. Owner deprecates old key after confirming all peers updated
5. Consider requiring out-of-band verification for high-security peers
6. Peer UI: "Alice rotated keys - verify?" prompt

**MVP fallback:** Document manual recovery:
1. Owner creates new identity
2. Shares new contact card with all peers (out-of-band: QR, email)
3. Peers manually remove old entry, add new one

**When to address:** Before production deployment or when users report key compromise scenarios.

---

## Nickname Updates

**Location:** Identity service, contact cards

**Issue:** No way to update nickname after identity creation.

**Impact:** Low - nickname is just a label, public key is the real identity. Old contact cards would have old nickname, but peers identify by public key.

**Recommendation:** Add `updateNickname()` to identity service. Consider:
- Signed nickname change announcements to peers
- Or just let it be a local-only change (peers keep whatever nickname they first saw)

**When to address:** When building Management UI (Epic 7) - currently no UI displays nicknames.
