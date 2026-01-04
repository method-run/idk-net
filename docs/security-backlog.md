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
