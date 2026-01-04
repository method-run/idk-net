# Epic 5: Auth Gateway

**Phase:** 2 - Gateway & Access Control
**Estimated Complexity:** High

---

## Services

**Implements:**
- `auth-gateway` - Reverse proxy with authentication

**Public APIs Created:**
- Proxied routes to backend services (configurable)
- Internal JWT generation for backend service authorization

**Depends On:**
- `@idk-net/crypto.verifySignature()` - To verify incoming request signatures
- `identity-service.getPeerByPublicKey()` - To lookup peer in trust store
- `identity-service.canAccessService()` - To check service-level permissions

---

## Description

Implement the authentication gateway - a reverse proxy that sits in front of all services, verifies peer signatures, checks trust store permissions, and issues internal JWTs for backend services.

---

## Demo

"Unsigned requests are rejected with 401. Signed requests from unknown peers are rejected with 403. Signed requests from trusted peers are proxied to the backend with a JWT."

---

## Stories

### 5.1 Reverse Proxy Foundation

**As a** gateway
**I want** to proxy requests to backend services
**So that** I can intercept and authenticate them

**Tasks:**
- Set up Fastify with `@fastify/http-proxy` or custom proxy logic
- Configure routing table from service config
- Forward requests to internal service URLs
- Preserve headers, method, body

**Acceptance Criteria:**
- [x] Requests to `/guestbook/*` proxy to guestbook service
- [x] All HTTP methods work (GET, POST, PUT, DELETE)
- [x] Request body is forwarded correctly
- [x] Response from backend is returned to client
- [x] Custom headers are preserved

---

### 5.2 Service Configuration Loading

**As a** gateway
**I want** to load service routing configuration
**So that** I know where to route requests

**Tasks:**
- Define service config schema (matching design doc)
- Load from `/config/services/` directory or database
- Support hot reload (optional for MVP)
- Validate config on load

**Acceptance Criteria:**
- [x] Gateway reads service configs on startup
- [x] Invalid config fails fast with clear error
- [x] Config specifies: path_prefix, internal_url, auth_required
- [x] Public endpoints can be configured per-service

**Config Example:**
```yaml
name: guestbook
routing:
  path_prefix: /guestbook
  internal_url: http://localhost:3001
  auth_required: true
  public_endpoints:
    - GET /guestbook/health
```

---

### 5.3 Request Interception and Signature Verification

**As a** gateway
**I want** to verify signatures on incoming requests
**So that** only authenticated peers can access services

**Tasks:**
- Integrate signature verification from Epic 3
- Extract public key and signature from headers
- Verify signature before proxying
- Return 401 if signature missing or invalid

**Acceptance Criteria:**
- [x] Missing signature headers → 401 Unauthorized
- [x] Invalid signature → 401 Unauthorized
- [x] Expired timestamp → 401 Unauthorized
- [x] Valid signature → proceed to trust check
- [x] Error responses include reason (for debugging)

---

### 5.4 Trust Store Integration

**As a** gateway
**I want** to check if the requester is trusted
**So that** unknown peers are rejected

**Tasks:**
- Look up public key in trust store
- Check peer status (must be 'trusted')
- Return 403 if peer unknown or not trusted
- Log access attempts (for later audit)

**Acceptance Criteria:**
- [x] Unknown public key → 403 Forbidden
- [x] Pending peer → 403 Forbidden
- [x] Blocked peer → 403 Forbidden
- [x] Trusted peer → proceed to service check

---

### 5.5 Service Permission Check

**As a** gateway
**I want** to verify the peer can access the requested service
**So that** per-service permissions are enforced

**Tasks:**
- Extract target service from request path
- Use `canAccessService()` from trust store
- Return 403 if service access denied
- Include service name in error response

**Acceptance Criteria:**
- [x] Peer with `allow_all` accesses any service
- [x] Peer with exception for service gets 403
- [x] Peer with `allow_specific` only accesses listed services
- [x] Error message indicates which service was denied

---

### 5.6 JWT Generation for Backend Services

**As a** gateway
**I want** to issue JWTs for verified requests
**So that** backend services trust gateway-authenticated requests

**Tasks:**
- Generate short-lived JWT on successful auth
- Include peer identity and permissions in payload
- Sign with internal secret (gateway ↔ services)
- Add JWT to proxied request as header

**Acceptance Criteria:**
- [x] JWT added as `Authorization: Bearer <token>` header
- [x] JWT expires in 60 seconds (short-lived)
- [x] JWT payload includes: peer nickname, public key, service access
- [x] Backend can verify JWT with shared secret

**JWT Payload:**
```json
{
  "peer": "bob.home",
  "publicKey": "ed25519:XYZ...",
  "services": { "guestbook": true },
  "iat": 1704067200,
  "exp": 1704067260
}
```

---

### 5.7 Public Endpoint Bypass

**As a** gateway
**I want** to allow public endpoints without authentication
**So that** health checks and public APIs work

**Tasks:**
- Match request against public endpoint patterns
- Skip auth for matching requests
- Still proxy to backend (no JWT added)

**Acceptance Criteria:**
- [x] `GET /guestbook/health` works without signature
- [x] Public endpoints defined in service config
- [x] Pattern matching supports wildcards if needed
- [x] Public requests don't get JWT header

---

### 5.8 Error Response Formatting

**As a** gateway
**I want** consistent error responses
**So that** clients can handle errors appropriately

**Tasks:**
- Define standard error response format
- Include error code, message, details
- Use consistent HTTP status codes
- Add request ID for debugging

**Acceptance Criteria:**
- [x] All errors return JSON with consistent structure
- [x] 401 for auth issues (signature problems)
- [x] 403 for authorization issues (trust/permission)
- [x] 502 for backend service unavailable
- [x] Error includes machine-readable code

**Error Format:**
```json
{
  "error": {
    "code": "SIGNATURE_INVALID",
    "message": "Request signature verification failed",
    "requestId": "abc123"
  }
}
```

---

### 5.9 Request Logging

**As an** operator
**I want** requests to be logged
**So that** I can debug issues and audit access

**Tasks:**
- Log all incoming requests (path, method, peer if known)
- Log auth decisions (success/failure with reason)
- Log proxy outcomes (success, backend error)
- Use structured logging (JSON)

**Acceptance Criteria:**
- [x] Every request generates log entry
- [x] Peer identity included when available
- [x] Sensitive data (signatures) not logged in full
- [x] Log level configurable (debug, info, warn, error)

---

## Technical Notes

### Request Flow

```
Client Request
      │
      ▼
┌─────────────────┐
│ Check if public │──── yes ──→ Proxy directly
└────────┬────────┘
         │ no
         ▼
┌─────────────────┐
│ Verify signature│──── fail ──→ 401 Unauthorized
└────────┬────────┘
         │ pass
         ▼
┌─────────────────┐
│ Lookup in trust │──── not found ──→ 403 Forbidden
│ store           │
└────────┬────────┘
         │ found
         ▼
┌─────────────────┐
│ Check service   │──── denied ──→ 403 Forbidden
│ permission      │
└────────┬────────┘
         │ allowed
         ▼
┌─────────────────┐
│ Generate JWT    │
│ Proxy to backend│
└─────────────────┘
```

### JWT Secret Management

For MVP:
- Single `JWT_SECRET` env var shared by gateway and all backends
- Backends validate JWT signature on every request
- 60-second expiry prevents stolen token abuse

Future: Per-service secrets, key rotation.

### Proxy Libraries

Options:
- `@fastify/http-proxy` - simple, built for Fastify
- `http-proxy-middleware` - flexible, Express-style
- Custom implementation - full control, more work

Recommend `@fastify/http-proxy` for MVP.

---

## Open Questions

1. **Rate limiting?** - Out of MVP scope, but gateway is the right place
2. **Request size limits?** - Add reasonable defaults (1MB body)
3. **Timeout handling?** - Proxy timeout config needed
4. **WebSocket support?** - Out of MVP scope
5. **CORS?** - Needed for browser requests; add basic support
