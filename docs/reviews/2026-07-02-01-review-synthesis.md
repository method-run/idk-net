# idk-net — Review Panel Synthesis

_Deep review, 2026-07-02. Author: Claude (Fable). Method: I read the codebase
top-to-bottom myself, then ran an eight-lens review panel (Security, Architecture,
Clean Code / Uncle Bob, DX + Technical Writer, UX, Devil's Advocate + Performance)
as parallel agents, then verified the load-bearing claims against the source
directly. Findings below are **deduplicated** (one entry even when four lenses
flagged it, with consensus noted), **severity-ordered within each track**, and
carry `file:line` references I confirmed._

Baseline at review time (tag `review-before-2026-07-02`, commit `82b3069`):
**348 gateway + 30 guestbook tests pass; all four TypeScript projects build clean.**
The tests are fully mock-based and need no database.

---

## Executive summary

The core is better than "vibe coded" implies. The Ed25519 signing, replay guarding,
TLS fingerprint pinning, AEAD-at-rest, argon2id, and SSRF/log-injection defenses are
careful, consistent, and well-tested — every lens said so independently. **The problems
cluster in four places, and none of them is the crypto core:**

1. **A handful of real security bugs** concentrated in *secret management*, *what gets
   bound into a signature*, and *SSRF/identity validation edges* — including one that
   is a remote admin takeover in the default `docker compose up` configuration.
2. **A few genuine correctness bugs** — most importantly, both proxies silently corrupt
   any non-UTF-8 (binary/compressed) response and request body, which directly blocks the
   Mastodon/Peertube federation the project is aiming at.
3. **Structural accretion** — the project grew one feature-branch at a time and no pass
   ever consolidated, leaving one god-object (`identity`), one god-component
   (`Settings.tsx`), and security-relevant logic copy-pasted 2–6× with subtle drift.
4. **Doc drift and missing guardrails** — the top-level docs describe a codebase that no
   longer exists, and there is no linter / formatter / typecheck script / CI to catch any
   of the above. This last one is the *root cause* of how the other three accumulated.

The tracks below are ordered the way I'd act on them. The sibling
`2026-07-02-02-cleanup-plan.md` sequences them into landable phases.

---

## Track A — Security & Correctness (bugs)

### CRITICAL

**A1. Default secret → remote admin takeover in the out-of-the-box config.**
`gateway/server/src/index.ts:24,26`, `docker-compose.yml:25-26,42-43`, `.env.example:26`
_(Security; independently confirmed.)_
`JWT_SECRET` falls back to `'change-me-in-production-minimum-32-chars!!'`; docker-compose
bakes in `change-me-in-production-minimum-32-chars` whenever `IDK_JWT_SECRET` is unset;
`.env.example` ships that line **commented out**; and the README quick-start
(`cp .env.example .env` → `docker compose up`) has no "set a secret" step. `@fastify/jwt`
signs sessions HS256 with it. **An attacker computes `jwt.sign({username:'owner'},
'<the known default>')`, sets it as the `idk_session` cookie, and has full admin** — add/
remove peers, set webhook/SMTP/nodeURL, change the password — with zero interaction, on
any node exposed with default config. Compounding it: `ENCRYPTION_SECRET` falls back to
the same value and `encryption.ts` derives the AES key via scrypt with a **fixed salt**,
so when the default is in play the at-rest key protecting the Ed25519 signing key, TLS
key, Duck DNS token, webhook URL, and SMTP password is fully known; and `gateway-db`
publishes `5482:5432` with default password `idk`.
- **Fix:** fail-closed at boot — refuse to start if the secret is missing, the known
  default, or < 32 bytes, *unless* an explicit `IDK_DEV=1` escape hatch is set. Better:
  generate a random secret on first boot and persist it if the operator supplied none.
  Require `ENCRYPTION_SECRET` to be set (or auto-generated) distinctly; move to a per-node
  random salt stored beside the ciphertext. Drop the `5482` DB port mapping. _(This is the
  single most important finding in the review.)_

**A2. Both proxies corrupt binary / compressed bodies, and the outbound path has no
timeout or size cap.** `gateway/server/src/proxy/outbound.ts:120-155`,
`gateway/server/src/proxy/inbound.ts:117-131`, `gateway/server/src/proxy/body.ts:30`
_(Devil's Advocate + Clean Code; independently confirmed.)_
Both proxies do `Buffer.concat(chunks).toString('utf-8')` on the response and re-`send` a
string. UTF-8 text round-trips losslessly, so today's guestbook JSON is fine — but **any
non-UTF-8 byte collapses to U+FFFD**, and `http.request` does not auto-decompress, so a
`Content-Encoding: gzip` response is mangled *and* the peer's `Content-Encoding` /
`Content-Length` are forwarded unchanged (only `transfer-encoding` is stripped), so the
client is told "gzip, N bytes" and handed a longer garbage string. `collectBody` returns a
string too, so **binary request bodies (file uploads to a peer) are corrupted on the way
out** as well. It is **silent** — the signature is computed over the already-mangled
string on both ends, so nothing errors. Separately, unlike `pinnedRequest` (10 s timeout +
64 KB cap), the outbound proxy calls `createPinnedHttpRequest` directly with **no upstream
timeout** (a peer that accepts the connection and never responds hangs the handler forever)
and **no response size cap** (a hostile trusted peer streams a multi-GB body → unbounded
`chunks` array → OOM). Fastify is built with `requestTimeout: 0`.
- **Fix:** stream raw `Buffer`s end-to-end; never decode/re-encode; strip
  `content-encoding`/`content-length` when re-serializing (or, better, pass them through
  untouched by streaming the raw body); apply the timeout + size-cap discipline
  `pinnedRequest` already has to the outbound path.
- **Why it's Critical despite being latent:** the entire point of the product is to host
  federated media services (Mastodon images, Peertube video). This bug guarantees they'll
  break the first time a non-text asset is served. It's foundational, not cosmetic.

### IMPORTANT

**A3. Signatures have no audience/host binding → a peer you trust can mirror your actions
to every other node that trusts you.** `gateway/server/src/crypto/signing.ts:28`,
`crypto/verification.ts:150-151`, `proxy/outbound.ts:89-92` _(Security.)_
The signed payload is `` `${timestamp}:${method}:${path}:${bodyHash}` `` — the target node
identity / `Host` is not included (Host is sent unsigned). If peer M is trusted by both A
and B, a malicious A (or an on-path attacker) captures M's signed `POST /guestbook/entries`
and replays the exact bytes to B with `Host: guestbook.<B-hash>.idknet` inside the 5-minute
window; B verifies M's signature, sees M is trusted, and applies M's action.
- **Fix:** include an audience identifier (own hash domain, or the `Host`) in
  `createSignaturePayload`, and verify it. This is a versioned wire-format change — plan a
  compatibility window like the v2/v3 contact-card handling already models.

**A4. Replay guard TOCTOU + non-persistence.** `gateway/server/src/crypto/verification.ts:134,164`,
`crypto/replay-guard.ts` _(Devil's Advocate + Security.)_
`isDuplicate()` is checked at line 134 but `record()` doesn't run until line 164 — after
`await ed.verifyAsync(...)`. N concurrent copies of one captured signature all pass the
duplicate check before any records, so a burst of replays within the window all succeed.
The guard is also in-memory and per-process, so it's empty after a restart (one-shot replay
window for any signature still inside its 5-minute timestamp window). _(Confirmed the two
listeners do **share** one guard — it's a module singleton in one process — so that
specific worry is unfounded; the TOCTOU and restart gaps are the real ones.)_
- **Fix:** reserve the signature key synchronously (check-and-set) *before* the async verify;
  consider persisting recent signatures or shrinking the window. Pairs naturally with A3.

**A5. SSRF allowlist is IPv4-string-only → IPv6, DNS-rebinding, and numeric encodings
bypass it; a self-proving invite turns Accept into one-click SSRF.**
`gateway/server/src/crypto/contact-card.ts:130-140` _(Security.)_
The private-range check is a regex over the literal hostname. It misses IPv6 literals
(`http://[::1]/`, `http://[::ffff:169.254.169.254]/`), hostnames that *resolve* to private
IPs (never resolved), and decimal/hex IPv4 (`http://2130706433/`, `http://0x7f000001/`).
`POST /peer-rpc/invite` is self-proving and unauthenticated, so an attacker submits a card
with `endpoints:["http://[::1]:5432/"]`, it stores as `pending_inbound`, and when the admin
clicks **Accept**, `trust-store/routes.ts:272` POSTs a signed body to that internal
address. Once trusted, every `<hash>.idknet` browser request is proxied there too.
- **Fix:** parse and classify the resolved address, not the string. This overlaps the "four
  divergent IP regexes" structural item (B4) — fix them together with a shared
  `net/ip-classify.ts` that handles IPv6 and numeric forms.

**A6. Invite/admin-add store a caller-supplied `hash_domain` without verifying it derives
from the public key, and `hash_domain` isn't unique → peer shadowing / confused deputy.**
`gateway/server/src/peer-rpc/routes.ts:70-78`, `db/schema.ts:74`, `db/trust-store-db.ts`
(`getPeerByHashDomain`) _(Security.)_
`validateContactCard` checks only the 8-hex *format*, never that
`computeHashDomain(public_key) === hash_domain`. The contact-card-*update* path
(`peer-rpc/routes.ts:119`) does check consistency, but invite and admin-add don't. The
`hashDomain` column isn't `.unique()` (only `publicKey` is), and `getPeerByHashDomain` does
`.limit(1)` with no ordering. An attacker invites with *their own* key but sets
`hash_domain`/`nickname` to shadow a trusted peer P; the admin accepts thinking P
reconnected; now two trusted rows share P's hash domain and outbound `P.idknet` requests may
resolve to the attacker.
- **Fix:** assert hash-domain derivation on every ingested card (one helper, used by invite,
  admin-add, and update); consider a uniqueness constraint or deterministic ordering.

**A7. Webhook URL safety is bypassed by redirects, and the fire-time "DNS-rebinding"
re-check is a no-op.** `gateway/server/src/net/webhook-sender.ts:99,128`,
`net/url-safety.ts:47-49` _(Security.)_
`defaultFetcher` uses `fetch()`, which follows redirects by default, so only the initial URL
is validated — a benign receiver can 302 to `http://169.254.169.254/latest/meta-data/...`.
And `validateWebhookUrl` never resolves DNS, so calling it again at fire time re-parses the
same hostname string and provides none of the DNS-rebinding protection its own comment
claims.
- **Fix:** `redirect: 'error'` on the fetch; resolve the hostname and validate/pin the
  resolved IP (and pass that pinned IP to the request).

**A8. First-boot land-grab + no password strength on setup.** `gateway/server/src/auth/routes.ts:59-78`
_(Security.)_
Before setup, `POST /auth/setup` is open to anyone and auto-issues a session; unlike
`PUT /auth/password` (≥8 chars) it enforces no password rules. A node port-forwarded before
the owner finishes setup can be claimed by whoever POSTs `/auth/setup` first.
- **Fix:** bind setup to loopback, or gate it behind a token printed to the container logs;
  enforce a minimum password length. _(Note the tension with the plug-and-play goal — see
  Conflicts.)_

**A9. `/internal/*` guard trusts the whole compose /24, which contains the Docker bridge
gateway IP.** `gateway/server/src/trust-store/routes.ts:131-135`, `index.ts:29` _(Security.)_
`/internal/resolve`, `/internal/peers`, `/internal/peers/:pk` allow `127.0.0.0/8` +
`INTERNAL_CIDRS` (default `10.10.0.0/24`), which includes `10.10.0.1` — the bridge gateway.
With Docker's userland proxy (Docker Desktop, and common on Linux), published-port traffic
can arrive **sourced from the bridge gateway IP**, so an internet client could hit
`/internal/peers` and enumerate the trust graph.
- **Fix:** don't allowlist a range that contains the bridge gateway; verify the observed
  `request.ip` for published-port traffic in the target deployment before relying on the CIDR.
  _(Deployment-dependent — verify before treating as exploitable, but the safe fix is cheap.)_

### SUGGESTIONS (security defense-in-depth)
- Session cookie lacks `Secure`; an HTTP listener (8080) runs alongside HTTPS — a session set
  over/leaked to `http://` travels cleartext. Add `secure`, redirect HTTP→HTTPS, consider HSTS.
  `auth/routes.ts:30-36`. _(Trade-off: `Secure` breaks the plain-HTTP admin path — see Conflicts.)_
- No rate limiting on `/auth/login` (`auth/routes.ts:80`) — argon2id slows but doesn't stop
  credential stuffing.
- `PUT /auth/password` doesn't require the current password (`auth/routes.ts:99-123`) — any
  live session can rotate the credential.
- Outbound proxy with an HTTP endpoint + a stored fingerprint silently sends plaintext instead
  of failing closed (`proxy/outbound.ts:113-118`).
- Connectivity loop acts on an *unconfirmed* single-provider public IP when auto-rewriting the
  broadcast `nodeUrl` (`net/public-ip.ts:94`, `connectivity-loop.ts:184-198`).
- Guestbook trusts `x-peer-*` with only the Docker network as the boundary — safe today, latent
  footgun if the port is ever exposed or a sidecar is compromised. Consider a gateway↔service
  shared secret.

---

## Track B — Structure & Maintainability (the "AI-slop" cleanup)

_This is the track your #3 concern points at. The recurring shape: each feature was landed by
a scoped session that re-implemented what it needed locally, and no pass consolidated. Ranked
by leverage._

**B1. The `identity` god-object: one service (~20 methods) and one 25-column table fusing six
concerns.** `gateway/server/src/identity/service.ts:88-107`, `db/schema.ts:24-61`,
`db/identity-db.ts:53-192` _(Architecture + Clean Code + DX — strong consensus.)_
`IdentityService` and the `node_identity` row fold identity/signing, TLS, Duck DNS,
connectivity, webhook, and notification-testing into one type. `identity-db.ts` repeats the
`select id → guard → update where id` dance ~12 times; `service.ts:370` does a dynamic
`import('../net/webhook-sender.js')` to reach outside its layer. **The fix is already
prescribed in your own code**: `schema.ts:50-53` says "migrate to a dedicated webhook_provider
table mirroring notification_provider," and `notificationProvider` (schema.ts:91) is the
correct precedent — a satellite table keyed by `identityId` FK, owned by a self-contained
`notification/service.ts`. Extract network-state (webhook + Duck DNS + connectivity) into its
own module + satellite table(s) the same way, leaving a lean `IdentityService` = {keypair,
contact card, signing, nickname, nodeUrl, TLS}.
- **Risk:** medium — needs a data migration and touches the connectivity loop, identity routes,
  and Settings wiring. Do it behind the existing `IdentityService` interface first, then split
  the table.

**B2. Security-critical auth logic duplicated 2–6× with drift; `createAuthMiddleware` is dead.**
`gateway/server/src/auth/middleware.ts:39` (dead), and the inline "verify `SESSION_COOKIE` →
`jwt.verify` → 401/redirect" block at `identity/routes.ts:54-66`, `trust-store/routes.ts:184-197`,
`auth/routes.ts:44-53` & `101-111` (+ a magic-string copy in the guestbook); plus the peer
"verify signature → `getPeerByPublicKey` → require `trusted`" sequence duplicated across
`proxy/inbound.ts:80-107` and `auth/middleware.ts:95-118` _(Architecture + Clean Code — strong
consensus.)_ `createAuthMiddleware` is imported in `app.ts:7` but only its own tests call it;
the app uses `createDualAuthMiddleware` everywhere. Two session-check variants have already
drifted (redirect vs 401-JSON). **Duplicated security code is how one endpoint silently loses
its check.**
- **Fix:** ship `requireSession(app)` (redirect) + `requireSessionJson(app)` (401) hook
  factories and one `authenticatePeer(request, trustStoreDb)` helper; adopt everywhere; delete
  the dead function + its tests. **Risk: near-zero, fully covered by existing tests — do this
  first.** (Leave the three `peer-rpc` copies alone; their status semantics are genuinely
  different.)

**B3. `Settings.tsx` is a 535-line god-component: 22 `useState` hooks, six unrelated features,
eight handlers, and a fetch→setState→error block repeated ~7×.**
`gateway/client/src/pages/Settings.tsx` _(Clean Code + Architecture + UX + DX — consensus.)_
The `// Name` / `// Host` / `// Recovery` section comments are the extract signal. The initial
`useEffect` (113-146) fires four fetches with **no `.catch` on any** (a failed `/identity`
throws unhandled).
- **Fix:** split into `<NameSettings>`, `<HostSettings>`, `<WebhookSettings>`, `<EmailSettings>`,
  `<ChangePassword>`, each owning its own state + save handler; extract a `postJson`/`loadJson`
  helper. Parent keeps only `identity`/`error`. **Risk: low** (client-only, and it fixes several
  UX bugs in Track D at the same time).

**B4. Four subtly different private-IP/SSRF regexes — and the policies are legitimately
different, so this is "shared primitives, separate policies," not "one function."**
`crypto/contact-card.ts:137` (blocks RFC1918 — peer endpoints must be public),
`net/url-safety.ts:11-29` (deliberately *allows* RFC1918 — a webhook may target a LAN NAS),
client `Settings.tsx:39` (the only one covering CGNAT `100.64/10`), `net/public-ip.ts:22` +
`connectivity-loop.ts:13` (verbatim-identical `IPV4_PATTERN`) _(Architecture + Clean Code.)_
- **Fix:** extract `net/ip-classify.ts` building blocks (`isLoopback`, `isLinkLocal`,
  `isRfc1918`, `isCgnat`, `isMetadataHost`, IPv6-aware) and have each policy *compose* them —
  do **not** collapse into one predicate. This also closes A5 (IPv6/numeric bypass) and a
  latent **CGNAT gap**: `contact-card.ts` doesn't reject `100.64/10`, so a peer behind
  carrier-grade NAT can advertise an unroutable endpoint that passes validation.

**B5. `.idknet` host parsing and "exact signed bytes" capture each exist in multiple divergent
copies.** `proxy/outbound.ts:25` vs `proxy/inbound.ts:22` (near-identical parsers +
`IDKNET_SUFFIX` declared twice); raw-body capture done three ways at `peer-rpc/routes.ts:26`
(local `addContentTypeParser`), `inbound.ts:69` (`collectBody`), `middleware.ts:70-91` (a branchy
string/Readable/`JSON.stringify` dance) _(Architecture + Clean Code.)_
- **Fix:** one `parseIdknetHost(host): { hashDomain, service? }` (inbound requires `service`
  present); one `getSignedBody(request)` helper so a future body-encoding change can't silently
  break signatures on one path only. **Risk:** low for host-parse; medium for body capture (auth
  hot path) — pair with B2's tests.

**B6. Oversized request handlers fuse 3+ responsibilities.** The proxy `onRequest` hooks
(`outbound.ts:55-159` ~104 lines; `inbound.ts:46-136` ~90 lines), `dualAuthMiddleware`
(`middleware.ts:64-134`), `sendInvite` (`trust-store/routes.ts:60-114`),
`maybeAutoUpdateAndBroadcast` (`connectivity-loop.ts:153-219`, also the file's lone function
missing its `@complexity` doc — a CLAUDE.md violation), and guestbook `POST /entries`
(`routes.ts:158-211`, which embeds peer-forwarding in the create handler) _(Clean Code.)_
- **Fix:** extract named steps (`resolvePeerEndpoint`, `buildOutboundHeaders`, `proxyToPeer`,
  `verifyPeerSignature`, `forwardToService`, `forwardToPeerGuestbook`, `notifyAdminOfIpChange`)
  so each top-level handler reads as ~6 named steps. Folds together with B5.

### Structural suggestions
- Silent boundary catches drop diagnostics — `outbound.ts:156`, `inbound.ts:133`,
  `guestbook/routes.ts:153,191` `catch { return 502 }` with no log, making peer/service
  connectivity failures undebuggable. Contrast `trust-store/routes.ts:46-49`, which logs. Add a
  `log.warn`.
- `_checkRateLimit` (`guestbook/routes.ts:98-112`) is a query that mutates — rename `tryRecordPost`
  or split predicate/record.
- `context.tsx`: `checkAuth` shadows the `identity` state var (line 47 vs 33) and lists a wrong
  `useCallback` dep (`[refreshIdentity]`, never used); `_getIdentityAsync` misuses the `_`
  convention and has a double-await + stray semicolon.
- `serviceMap` is a hardcoded `{ guestbook }` (`app.ts:137`, `index.ts:97`). Don't build the
  manifest system speculatively, but know this + the trust-store's lack of change-eventing are
  the two seams the Mastodon/Peertube work will push on.
- `rawBody` isn't globally typed (inline `as` cast at `peer-rpc/routes.ts:14,27`) while
  `__verifiedPeer` is properly declared — make the augmentation consistent.

### The `shared/` package question — firm recommendation: **not now.**
The entire cross-service shared surface is *two* values: `SESSION_COOKIE` (a magic string in the
guestbook) and `HASH_DOMAIN_PATTERN`. Guestbook does zero crypto and never handles contact cards
— it trusts gateway-forwarded `x-peer-*` headers — so the boundary is clean *by design*. A shared
workspace adds a third tsconfig, build wiring, and versioning to couple two things you
deliberately decoupled. Treat those two as documented wire-protocol contracts instead. Revisit
only when the shared surface crosses ~5 protocol items (when Mastodon needs the contact-card
shape + `x-peer-*` names + the manifest format), and make it a zero-dependency
`@idk-net/protocol` types-and-constants package then. Fix the *within-gateway* duplication
(B2/B4/B5) first — it has zero build cost.

---

## Track C — Docs & Tooling (drift + the missing guardrails)

**C1. There is no linter, formatter, typecheck script, or CI — and the docs claim otherwise.**
_(DX + Security + my verification.)_ No ESLint/Prettier config or dependency exists anywhere;
no `lint`/`format`/`typecheck`/`db:*` scripts exist in any `package.json`; there is no
`.github`/`.gitea`/Woodpecker/Drone config. Yet `eslint-disable` comments sit in the source
(`index.ts:85` + two tests) as dead directives, and CONTRIBUTING documents all of it as real.
**This is the root cause of how the other tracks accumulated** — nothing catches the debug
line, the unused import, the fourth IP regex, or the doc that no longer matches code.
- **Fix (cheapest-first ROI):** (1) add `"typecheck": "tsc --noEmit"` per workspace + a root
  aggregator (~4 lines; all four tsconfigs already exist); (2) add a minimal CI (Gitea Actions
  or Woodpecker — the repo is on Codeberg) running `npm test` + `npm run build` + typecheck on
  push (this alone would have caught the 348≠197 drift and makes NON_DOCKER's "tested in CI"
  claim true); (3) *then* decide on ESLint/Prettier — either add a flat config or delete the
  dead directives and the CONTRIBUTING section. Don't document tools you haven't installed.

**C2. `ARCHITECTURE.md` is historically inverted and actively misleading.** _(DX + Architecture.)_
Its "Critique of Current Architecture" describes a pre-monorepo layout (`src/index.ts`,
`config/services/*.yaml`, a single `idk_dev` DB, port 3000) — I confirmed all five cited paths
are **missing** — and its "Revised Plan" is *exactly what shipped*. So a 25 KB root doc reads as
"here's what's wrong with the code" when it's really "here's what we already fixed."
- **Fix:** archive it — move to `docs/plans/` with a `SUPERSEDED — implemented` header, or
  delete. Don't leave it at repo root reading as current.

**C3. `CONTRIBUTING.md` will break a new contributor on nearly every command.** _(DX; full
accuracy matrix in the agent output.)_ `lint`/`format`/`typecheck`/`db:*` scripts don't exist;
`npm run dev` (no root script) with `SERVER_SECRET` (unused env var) pointed at `idk_net` (wrong
DB); `PORT=3000` (it's `GATEWAY_PORT=8080`); `src/db/schema/*.ts` (it's a single file); the
whole "test database / truncate / skipped without DB" model (tests are mocked, need no DB); Node
20+ (engines say ≥22).
- **Fix:** rewrite against `docs/NON_DOCKER_SETUP.md`, which the panel found *accurate and
  exemplary*, or reduce CONTRIBUTING to a thin pointer (prereqs, `npm install`, `npm test`,
  `npm run build`, Docker quick-start, "migrations run at boot").

**C4. `HANDOFF.md` is stale and self-contradictory.** _(DX.)_ Says "197/30" (line 42) and "250"
(line 104) tests — both wrong (348/30); "Known issues: None" (line 55) contradicts its own
NixOS+ZFS note (line 127). Older `docs/at-a-glance/01-discovery.md` still says "forward port 8080
for peering" (it's 8443 since the HTTPS work) and `docs/security-backlog.md:23` references the cut
YAML `service-config.ts`.
- **Fix:** refresh counts + known-issues; add one canonical "what exists vs planned" table
  (promote `docs/epics/00-overview.md`, which the panel found honest) and have HANDOFF link to it
  instead of restating numbers that go stale.

**C5. Leftover debug in production client code.** `gateway/client/src/context.tsx:52`
(`console.log({identity})` — ships the public key to the browser console on every auth check) and
`:63` (a stray `console.error`) _(Clean Code + UX + my verification.)_ **Fix:** delete.

---

## Track D — UX (the admin surface for a non-technical owner)

**D1. First-boot race hangs the entire admin UI on "Loading…" with no retry.**
`gateway/client/src/context.tsx:44-45`, `App.tsx:27-29` _(UX; matches a race I flagged.)_
`fetch('/auth/status')` has no try/catch; if it rejects (the box still booting on first plug-in
— exactly the plug-and-play moment), `auth` stays `null` and the app is stuck forever. A
non-technical user can only power-cycle. **Fix:** catch, render an error + retry.

**D2. Destructive peer actions have no confirmation, while Settings confirms everything.**
`gateway/client/src/pages/Peers.tsx:66-77` (Remove/Block fire immediately) _(UX.)_ Contact cards
are exchanged IRL, so a deleted peer can only be rebuilt in person — yet Remove/Block are
unconfirmed, unstyled, and adjacent (easy phone mis-tap), whereas every Settings disconnect uses
`window.confirm()`. Sharpest inconsistency in the app. **Fix:** confirm + visual danger separation.

**D3. No loading/error state on Peers; no success feedback on any gateway save.**
`Peers.tsx:15,22-30` (empty `[]` renders "None" on both first paint and fetch failure — looks like
data loss); Settings save/test handlers show nothing on success (`handleTestEmail:285-292` shows
nothing even on success, so the user assumes failure) _(UX.)_ The guestbook is the gold standard
(loading/error/empty + `role="alert"`/`role="status"` + success messages) — **use it as the
template.** **Fix:** add the three states + success confirmation to the gateway pages.

### UX suggestions
- Single shared error at the top of the 535-line Settings page is off-screen for bottom-section
  failures; some errors discard the server's `data.error`; jargon (SMTP, Duck DNS token, STUN)
  with no help links (your own memory says prefer doc links); inconsistent `role="alert"` (Setup,
  Settings, Peers use plain `<p>`, silent to screen readers); after setup the brand-new user is
  dropped into the most overwhelming page (Settings) instead of a guided Home; missing mobile
  input types. _(These largely dissolve when B3 splits Settings up.)_

---

## Conflicts & trade-offs

- **Fail-closed security vs. plug-and-play (A1, A8, Secure-cookie suggestion).** Refusing to boot
  without a secret, binding setup to loopback, and forcing `Secure` cookies all add friction to
  the "plug it in and open a page" goal. **Resolution I recommend:** auto-*generate* and persist a
  strong secret on first boot when none is supplied (secure *and* zero-friction — no default to
  leak, nothing for the user to do), rather than either shipping a default or hard-failing. For
  the cookie, redirect HTTP→HTTPS and set `Secure` on the HTTPS path while keeping the LAN HTTP
  admin path usable during setup. This honors P1/P2 without keeping the takeover.
- **More abstraction (dedup) vs. less indirection.** B2/B4/B5 add helpers/modules. The panel and I
  agree these are net-negative-complexity because they *remove* drift in security code — but keep
  them as small, named, obvious functions, not a framework. The `shared/` package is where I draw
  the "not yet" line.
- **Binary-proxy fix scope (A2).** The minimal fix (stream raw buffers) is behavior-preserving for
  today's JSON traffic and low-risk. A full streaming rework (backpressure, ranges) is a bigger
  job — do the minimal correctness fix now, defer the rest until a media service actually lands.

---

## What's strong (please don't refactor these away)

- **The cryptographic core is careful and consistent** — Ed25519 with enforced signature length
  and base64 canonicalization, fail-closed reason codes, a replay guard that records only after a
  valid verify (can't be poisoned), past+future timestamp bounds, correct AES-256-GCM (random IV,
  verified tag), thoughtful TLS pinning (single-use agent that genuinely fixes the pooled-socket
  skip, verify-on-`secureConnect`, destroy-before-send), argon2id, and control-char/log-injection
  rejection in both validators. Every lens said so independently.
- **The dependency-injection / adapter pattern is consistent and genuinely testable** (interface +
  `createXDb` + Drizzle across auth/identity/trust-store/notification) — it's what makes 348 fast,
  DB-free tests possible and the refactors above safe.
- **`notification/service.ts` is the model** the identity service should imitate: self-contained,
  single concern, injectable transport, own satellite table. Several good abstractions already
  exist (`primaryEndpoint`, `pinned-fetch`'s shared primitive, `effective-address`, `webhook-tick`).
- **The guestbook boundary is real** — own DB, own schema, no cross-imports, trust terminating at
  the gateway — a correct, defensible decision, and the guestbook client is the UX gold standard.
- **`README.md`, `docs/NON_DOCKER_SETUP.md`, `docs/epics/00-overview.md`, and `.env.example` are
  accurate and honest** (NON_DOCKER even flags the argon2 toolchain gotcha). The doc drift is
  confined to the older top-level tier.
- **The values hold in code** — every centralized convenience (Duck DNS, STUN, UPnP, tunnels) is
  opt-in and removable, and the trade-offs are documented honestly. The cleanup must preserve this.
