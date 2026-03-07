# Slice 6 Review Panel Findings

> Review conducted 2026-03-07 by 6 parallel reviewer personas: Security Expert, UX Advocate, Clean Code Advocate, Software Architect, DX-focused Sr Dev, Technical Writer.

## Scope

Files reviewed from the Slice 6 Browser Peer Guestbook implementation:
- `gateway/server/src/proxy/inbound.ts`
- `gateway/server/src/proxy/outbound.ts`
- `services/guestbook/server/src/routes.ts`
- `services/guestbook/client/src/App.tsx`
- `gateway/server/src/app.ts`
- `gateway/server/src/auth/middleware.ts`

Plus supporting files: `crypto/verification.ts`, `identity/service.ts`, `db/guestbook-db.ts`, entry points.

---

## Critical Issues

### C1. Inbound router forwards unsigned requests to services
**File:** `gateway/server/src/proxy/inbound.ts:77-106`
**Flagged by:** Security, Architect, DX

When `x-idk-signature`/`x-idk-publickey` headers are absent, the inbound router skips verification but still proxies the request to the local service. Any request with the right `.idknet` Host header but no signature reaches the downstream service unauthenticated. The guestbook's own `authHook` falls back to JWT cookies, but this is defense-in-depth at the wrong layer — the inbound router should reject unsigned requests.

**Recommendation:** Add an `else` branch after line 106 that returns `401 { error: 'Missing peer signature' }` for requests without signature headers.

### C2. Guestbook `fetch()` silently drops Host header (peer posting may fail)
**File:** `services/guestbook/server/src/routes.ts:97`
**Flagged by:** Architect

The guestbook calls `fetch(\`http://guestbook.${targetDomain}.idknet:8080/entries\`)`. Node's `fetch` (undici) silently drops custom Host headers — the exact bug we fixed in the outbound proxy by switching to `http.request`. DNS resolves `.idknet` to the gateway, but the gateway's outbound proxy matches on the `Host` header. If undici strips it, the outbound proxy won't intercept the request. This works in Docker because DNS resolves directly, but the signing path depends on the Host header being preserved.

**Recommendation:** Verify this path end-to-end. The guestbook's `fetch` doesn't set a custom Host header — it uses the URL's hostname, which undici should send correctly as the default Host. But document the assumption and add an integration test.

### C3. Proxy hook functions are 80-90 lines with 5-6 responsibilities
**File:** `inbound.ts:45-135`, `outbound.ts:52-143`, `middleware.ts:57-82`
**Flagged by:** Clean Code

Each proxy `onRequest` hook handles host parsing, body collection, signature verification, trust store lookup, header assembly, HTTP proxying, and response streaming in a single function. Violates SRP.

**Recommendation:** Extract shared utilities: `collectRequestBody(request)`, `verifyAndAuthorizePeer(...)`, `forwardResponseHeaders(...)`. Decompose hooks into orchestration of named steps.

---

## Important Issues

### I1. No request body size limit on proxy body accumulation
**File:** `inbound.ts:66-73`, `outbound.ts:78-85`
**Flagged by:** Security

Both proxies read the entire body into memory via `Buffer.concat(chunks)` on `request.raw`, bypassing Fastify's content-length checks. No upper bound on memory usage.

**Recommendation:** Add a max body size check (e.g., 1MB) before accumulating chunks.

### I2. Body collection code duplicated across 3+ files
**File:** `inbound.ts:66-73`, `outbound.ts:78-85`, `middleware.ts:65-71`
**Flagged by:** Clean Code, DX

Nearly identical chunk-buffering code appears in three files with subtle differences in stream access (`request.raw` vs `request.body`).

**Recommendation:** Extract a shared `collectRequestBody()` utility.

### I3. JWT_SECRET reused as private key encryption secret
**File:** `gateway/server/src/index.ts:18,31`
**Flagged by:** Security

Same secret used for JWT signing and Ed25519 private key encryption. Compromise of one compromises the other. Default fallback value ships in source code.

**Recommendation:** Use separate environment variables. Refuse to start if JWT_SECRET is not set.

### I4. `(request as any).user` bypasses type safety
**File:** `middleware.ts:37,119`
**Flagged by:** Clean Code, DX, Architect

`__verifiedPeer` has proper Fastify module augmentation (lines 14-18), but `user` is set via `any` cast. Inconsistent within the same file.

**Recommendation:** Add `user?: { username: string }` to the `FastifyRequest` module augmentation.

### I5. Two overlapping proxy paths to guestbook are undocumented
**File:** `app.ts:58-68` and `app.ts:86-104`
**Flagged by:** Architect, DX

The inbound router handles peer requests (`Host: guestbook.<hash>.idknet`). The prefix proxy handles local browser requests (`/guestbook`). Both reach the same service with different auth flows. No comment explains this.

**Recommendation:** Add a comment block in `app.ts` documenting the two paths and their intended traffic sources.

### I6. Guestbook re-implements JWT verification independently
**File:** `services/guestbook/server/src/routes.ts:31-58`
**Flagged by:** Architect, DX

The guestbook has its own `authHook` with `SESSION_COOKIE` and `app.jwt.verify`, duplicating gateway auth. Must stay in sync with gateway JWT handling.

**Recommendation:** Add a comment explaining why re-verification is needed (Docker network requests could bypass gateway). Long-term, consider gateway-only auth with trusted identity headers.

### I7. Client error handling: `response.json()` can throw on non-JSON errors
**File:** `App.tsx:79-81`
**Flagged by:** UX, DX

If the server returns non-JSON (HTML error page, empty 502), `response.json()` throws. The error message never reaches the user.

**Recommendation:** Wrap in try/catch, fall back to a human-readable message.

### I8. Client `fetchEntries` has no try/catch — misleading empty state
**File:** `App.tsx:30-40`
**Flagged by:** UX

If the network is down, `fetch()` throws and the user sees "No entries yet" — implying an empty guestbook when actually the request failed.

**Recommendation:** Add try/catch, show an error state distinct from empty state.

### I9. Textarea missing accessible label
**File:** `App.tsx:122-128`
**Flagged by:** UX

`<textarea id="body">` has a placeholder but no `<label>` or `aria-label`. Fails WCAG 2.1 SC 1.3.1.

**Recommendation:** Add `<label htmlFor="body">Your message</label>` or `aria-label`.

### I10. Error/success messages use color-only communication
**File:** `App.tsx:102-103`
**Flagged by:** UX

Red for errors, green for success — no other indicator. Fails WCAG 1.4.1 (Use of Color).

**Recommendation:** Add "Error:" / "Success:" prefix or an icon.

### I11. Missing doc comments on exported interfaces
**File:** `app.ts:16-25` (`GatewayOptions`), `routes.ts:13-16` (`GuestbookDb`), `middleware.ts:9-12` (`VerifiedPeer`)
**Flagged by:** Tech Writer

Key exported interfaces lack JSDoc explaining their purpose and `@complexity` context.

**Recommendation:** Add doc comments per CLAUDE.md conventions.

### I12. `@complexity` annotation incorrect on outbound proxy
**File:** `outbound.ts:47-48`
**Flagged by:** Tech Writer

Says "O(1) per request" but collects full body into memory — should be O(n) like inbound.

**Recommendation:** Fix to "O(n) where n is body length, plus network round-trip".

---

## Suggestions

### S1. Extract `IDKNET_SUFFIX` to shared constants
**File:** `inbound.ts:6`, `outbound.ts:7`
**Flagged by:** Architect, DX, Tech Writer

Duplicated in both proxy files.

### S2. Extract `GuestbookEntry` type from inline return types
**File:** `routes.ts:14-16`
**Flagged by:** Clean Code, DX, Tech Writer

Same 6-field object type inlined in two method signatures.

### S3. `targetDomain` validation skipped when override is set
**File:** `routes.ts:90`
**Flagged by:** Security, Clean Code

Validation should always run. Tests should supply valid-format domains.

### S4. Outbound proxy only supports HTTP, not HTTPS
**File:** `outbound.ts:105-108`
**Flagged by:** Security, Architect

`http.request` can't negotiate TLS. If peer endpoints use HTTPS, requests silently fail.

### S5. No rate limiting on guestbook entry creation
**Flagged by:** Security

A trusted peer or authenticated user could flood the guestbook.

### S6. `SESSION_COOKIE` duplicated across 6+ files
**File:** `routes.ts:4`, `middleware.ts:7`, etc.
**Flagged by:** Tech Writer

Each has slightly different comments. Should reference canonical source.

### S7. Client: no loading state for initial fetch
**File:** `App.tsx:55-58`
**Flagged by:** UX

Empty state shown during loading is misleading.

### S8. Client: success feedback inconsistent between local and peer posts
**File:** `App.tsx:87-92`
**Flagged by:** UX

Peer posts show success message; local posts show nothing.

### S9. `GATEWAY_PORT` hardcoded in guestbook service
**File:** `routes.ts:11`
**Flagged by:** DX, Tech Writer

Should be injected via environment variable.

### S10. Document `request.__verifiedPeer` origin in `app.ts`
**File:** `app.ts:98`
**Flagged by:** DX

Reader of `app.ts` has no indication where this property comes from.

---

## What's Strong (Consensus Across Reviewers)

- **`stripPeerHeaders`** correctly prevents header spoofing before auth (Security, Architect)
- **Trust store checks** (peer exists AND status `trusted`) enforced at 3 layers — defense in depth (Security)
- **`_test` export pattern** follows CLAUDE.md precisely across all files (Clean Code, DX, Tech Writer)
- **Doc comments** consistently follow the three-question format with `@complexity` (Tech Writer, DX)
- **`peerGuestbookUrlOverride`** is a clean test seam with proper inline doc (Clean Code, DX, Tech Writer)
- **Named constants** extracted throughout: `IDKNET_SUFFIX`, `SESSION_COOKIE`, `HASH_DOMAIN_PATTERN`, etc. (Clean Code)
- **React JSX auto-escaping** prevents XSS from peer-submitted content (Security)
- **Drizzle ORM** with parameterized queries eliminates SQL injection risk (Security)
- **`buildApp` factory** separating construction from startup — excellent testability (Clean Code)

---

## Consolidated TODO List

Priority order. Items marked `[slice 7]` can wait for the next feature slice. Items marked `[now]` should be addressed before merging.

### Must Fix (before merge or as immediate follow-up)
- [x] **C1:** Reject unsigned requests in inbound router *(Slice 7, commit 14909c9)*
- [x] **I7:** Wrap `response.json()` in try/catch in client error path *(Slice 7, commit 0f89744)*
- [x] **I8:** Add try/catch to `fetchEntries`, show error vs empty state *(Slice 7, commit 0f89744)*
- [x] **I9:** Add accessible label to textarea *(Slice 7, commit 880bb02)*

### Should Fix (next slice)
- [x] **C3/I2:** Extract shared `collectRequestBody()`, decompose proxy hooks *(Slice 7, commit 8499c4e)*
- [x] **I1:** Add body size limits to proxy body accumulation *(Slice 7, commit 8499c4e)*
- [x] **I4:** Add `user` to FastifyRequest module augmentation *(Slice 7, commit 3337c33)*
- [x] **I5:** Add routing comment block in `app.ts` *(Slice 7, commit 3337c33)*
- [x] **I10:** Add text prefix to error/success messages for accessibility *(Slice 7, commit 880bb02)*
- [x] **I11/I12:** Fix doc comments on exported interfaces and complexity annotation *(Slice 7, commit 3337c33)*

### Nice to Have (backlog)
- [ ] **I3:** Separate JWT_SECRET from encryption secret
- [ ] **I6:** Document why guestbook re-verifies JWT
- [ ] **S1:** Extract `IDKNET_SUFFIX` to shared constants
- [ ] **S2:** Extract `GuestbookEntry` type
- [ ] **S3:** Always validate `targetDomain` regardless of override
- [ ] **S4:** Add HTTPS support to outbound proxy
- [ ] **S5:** Add rate limiting
- [ ] **S6:** Deduplicate `SESSION_COOKIE`
- [ ] **S7-S8:** Client loading state and consistent success feedback
- [ ] **S9:** Make `GATEWAY_PORT` configurable
- [ ] **S10:** Document `__verifiedPeer` origin
