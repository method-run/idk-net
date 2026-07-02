# idk-net — Structural Cleanup Plan

_Deep review, 2026-07-02. Author: Claude (Fable). This is the execution plan for the
findings in `2026-07-02-01-review-synthesis.md`. It's sequenced so **every phase is
independently landable with the full test suite green**, and so the cheap, low-risk work
comes first and makes the riskier work safer to verify. Each phase ends at a git checkpoint
tag you can diff against._

## Boundaries & how to review

- **Before-state:** tag `review-before-2026-07-02` at commit `82b3069` (baseline: 348 + 30
  tests green, all builds clean).
- **Work happens on branch `review-cleanup`** (not `main`). Each phase is one or a few
  commits ending in a checkpoint tag `review-phaseN-<name>`.
- **To review a phase:** `git diff review-phase{N-1}..review-phaseN`. To see everything:
  `git diff review-before-2026-07-02..review-cleanup`.
- **Invariant every phase:** `npm test` (348+30) stays green, all four `tsc` builds stay
  clean, and no project value from `docs/reviews/2026-07-02-00-intent-and-priorities.md` is
  eroded (especially P1 — anti-centralization — and P2 — real, quality increments).
- **Items marked ⚠️ NEEDS YOUR CALL** I will *not* land unilaterally — they change wire
  protocol or the plug-and-play UX contract. I'll stage them behind the phase and leave them
  for your decision, taking the conservative default noted.

---

## Progress (live)

Landed autonomously on `review-cleanup`, tests green at every tag. Baseline
`review-before-2026-07-02` (348+30) → now **385+30** green; lint + typecheck + all
four builds clean throughout.

| Item | Status | Tag |
| --- | --- | --- |
| Review docs | ✅ landed | — |
| Phase 0 — guardrails (typecheck, lint, CI, debug/dead-code) | ✅ landed | `review-phase0-guardrails` |
| Phase 1 — A1 default-secret takeover (fail-closed guard) | ✅ landed | `review-phase1-critical` |
| Phase 1 — A1 auto-generate (two independent secrets, foundation) | ✅ landed | `review-phase1-critical` |
| Phase 1 — A2 binary / uncapped proxy | ✅ landed | `review-phase1-critical` |
| Phase 2 — A6 hash-domain verification (peer shadowing) | ✅ landed | `review-phase2-hardening` |
| Phase 2 — A4 replay-guard TOCTOU | ✅ landed | `review-phase2-hardening` |
| Phase 2 — A7 webhook redirect refusal | ✅ landed | `review-phase2-hardening` |
| Phase 2 — A9 internal-guard gateway exclusion | ✅ landed | `review-phase2-hardening` |
| Phase 2 — A8 (partial) setup min-password | ✅ landed | `review-phase2-hardening` |
| Phase 2 — A5/B4 IPv6/CGNAT SSRF classifier | ✅ landed | `review-phase2-hardening` |
| Phase 3 — B2 auth-helper consolidation | ✅ landed | `review-phase3-dedup` |
| Phase 3 — B5 unified `.idknet` host parser | ✅ landed | `review-phase3-dedup` |
| Phase 3 — B6 extract proxy network-call steps | ✅ landed | `review-phase3-dedup` |
| Phase 5 — docs truth (C2/C3/C4) | ✅ landed | — |
| UX — D1 first-boot hang, D2 peer confirm, D3 Peers states | ✅ landed | — |
| Phase 2 — A3 audience binding (signature wire-format) | ⏸ deferred — needs a coordinated peer-upgrade rollout | — |
| Phase 4 — B1 identity-service split + migration | ⏸ pending — table split needs a real DB to verify | — |
| Phase 4 — B3 full Settings.tsx decomposition + Settings-side UX polish | ⏸ pending — needs the running UI | — |

**Landed:** all guardrails, both critical fixes, every concrete Phase-2 security
hardening item, all of Phase-3 dedup, the doc-truth pass, and the UX correctness
fixes (including the first-boot hang). 386+30 tests green throughout.

**Deliberately still open:**
- **A3** (audience binding) — the backward-compatible "accept both formats" version
  doesn't actually close cross-node replay until old-format signatures are *rejected*,
  which is a coordinated peer-upgrade rollout. It touches the crypto core, so it's a
  decision + staged rollout, not a quiet refactor.
- **B1** (identity god-object) — the *interface-level* split is doable now, but the
  real payoff (satellite tables) is a **DB migration** that needs a live database to
  verify; landing it blind risks existing data.
- **B3 full** — the critical UX bug (D1) is fixed; the remaining Settings.tsx
  decomposition + per-section success/error polish is maintainability work best
  verified against the running UI.

---

## Phase 0 — Boundaries & guardrails
_Closes: C1, C5, the dead-code half of B2. Risk: very low. Why first: nothing here changes
behavior, and it gives every later phase an automated backstop + a way to catch regressions._

1. **Typecheck scripts.** Add `"typecheck": "tsc --noEmit"` to all four workspaces
   (gateway server+client, guestbook server+client) and a root aggregator script. All four
   `tsconfig.json` already exist, so this is ~5 lines.
2. **Minimal CI.** Add a Gitea Actions workflow (the repo is on Codeberg) that runs
   `npm ci` → typecheck → `npm test` → `npm run build` on push/PR. This alone would have
   caught the `348 ≠ 197` test-count drift, and makes NON_DOCKER_SETUP's "tested in CI" claim
   true instead of aspirational.
3. **Remove leftover debug.** Delete `console.log({identity})` and the stray `console.error`
   in `gateway/client/src/context.tsx:52,63` (C5). Fix the `checkAuth` state-shadow + wrong
   `useCallback` dep while I'm there.
4. **Remove dead code.** Delete `createAuthMiddleware` + its now-orphaned import in `app.ts`
   and its three tests (the app uses `createDualAuthMiddleware`). This is the dead-code half
   of B2; the extraction half lands in Phase 3.
5. **Lint decision.** Add a *minimal* ESLint flat config (typescript-eslint recommended +
   `no-console` scoped to `src/`, `no-unused-vars`) and a Prettier config matching the
   existing style — then fix exactly what they flag, scoping rules down if the first run is
   noisy. Rationale: CLAUDE.md already encodes a real house style; a small linter enforces the
   *specific* slop classes this review found (stray console, unused imports) without a
   giant reformat. If it balloons, I'll fall back to the DX agent's cheaper option: drop the
   dead `eslint-disable` directives and delete CONTRIBUTING's tooling claims (handled in
   Phase 5). Kept in scope but bounded.
- **Verify:** typecheck clean, `npm test` green, build clean, workflow YAML validates.
- **Checkpoint:** `review-phase0-guardrails`.

## Phase 1 — Critical correctness & security
_Closes: A1, A2. Risk: medium (touches boot + the proxy hot path). Why here: these are the
two findings that are exploitable/broken in realistic use, and Phase 0 now lets me verify them._

1. **A1 — kill the default-secret takeover.**
   - Boot guard: refuse to start if `JWT_SECRET`/`ENCRYPTION_SECRET` is missing, equals a known
     default, or is < 32 bytes — *unless* `IDK_DEV=1` is set (keeps the dev path frictionless).
   - Zero-friction secure default: when no secret is supplied and not in dev, **generate a
     strong random secret and persist it** (e.g. to a secret file / volume) so first boot is
     both secure *and* plug-and-play — no default to leak, nothing for the owner to do. This is
     the resolution to the security-vs-plug-and-play tension (see synthesis Conflicts).
   - Drop the `gateway-db` `5482:5432` host port mapping from docker-compose (unneeded; it
     exposed the DB with default creds).
   - Update `.env.example` + README so the documented flow is the secure one.
   - ⚠️ NEEDS YOUR CALL (deferred, not blocking): per-node random salt in `encryption.ts`
     (currently a fixed salt). With a strong secret this is defense-in-depth, but changing it
     needs a migration so existing ciphertext still decrypts. I'll leave the fixed salt in
     place this phase and note the migration path rather than risk your stored keys.
   - **Verify:** new unit tests for the boot guard (default/short/missing → refuse; dev flag →
     allow; auto-generate path → persists + boots); full suite green.
2. **A2 — stop corrupting binary/compressed bodies; bound the outbound proxy.**
   - Stream raw `Buffer`s through both proxies instead of `toString('utf-8')` + re-send; stop
     mis-forwarding `Content-Encoding`/`Content-Length` (pass through by streaming the raw body,
     or strip them when re-serializing).
   - Give the outbound proxy the timeout + response-size-cap discipline `pinnedRequest` already
     has (currently it has neither → hang / OOM).
   - **Verify:** new tests — a binary (non-UTF-8) body round-trips byte-identical; a slow peer
     hits the timeout; an oversize response is capped. Full suite green.
   - Scope note: minimal correctness fix only. A full streaming rework (backpressure, range
     requests) waits until a media service actually lands.
- **Checkpoint:** `review-phase1-critical`.

## Phase 2 — Security hardening
_Closes: A4, A5, A6, A7, A9 + the small suggestions. Stages A3 and A8 for your call.
Risk: low–medium per item; each is small and independently testable._

1. **A4 — replay-guard TOCTOU.** Reserve the signature key synchronously (check-and-set)
   before the async verify. Purely local, low risk.
2. **A5 + B4 — SSRF classifier.** Introduce `net/ip-classify.ts` (IPv6- and numeric-aware
   building blocks); rebuild the contact-card SSRF check on it (closing the IPv6/`[::1]`,
   decimal/hex, and CGNAT `100.64/10` bypasses); have the webhook policy and public-IP checks
   compose the *same* primitives with their *own* (legitimately different) policies.
3. **A6 — verify hash-domain derivation** on every ingested card (one helper used by invite,
   admin-add, and update); add the missing uniqueness/ordering guard on `hashDomain`.
4. **A7 — webhook redirect + rebinding.** `redirect: 'error'`; resolve the hostname and
   validate/pin the resolved IP at fire time.
5. **A9 — internal-guard range.** Stop allowlisting a CIDR that contains the Docker bridge
   gateway; document the deployment check.
6. **Small hardening batch:** `Secure` cookie on the HTTPS path + HTTP→HTTPS redirect (keeping
   the LAN HTTP path usable during setup); a login rate limiter; require the current password on
   change; fail-closed when an HTTP endpoint has a stored fingerprint.
- ⚠️ NEEDS YOUR CALL (staged, not landed):
  - **A3 — audience binding in the signature payload.** Correct fix for cross-node replay, but
    it's a wire-format change; peers must agree. I'll prepare it behind a version flag with a
    compatibility window (mirroring the v2/v3 contact-card handling) and leave the cutover to
    you.
  - **A8 — first-boot land-grab.** Binding `/auth/setup` to loopback (or a log-printed token)
    conflicts with "plug in and open a page from your phone." I'll implement the min-password-
    length half now and leave the loopback/token decision to you, since it changes the
    onboarding UX.
- **Verify:** a test per item; full suite green.
- **Checkpoint:** `review-phase2-hardening`.

## Phase 3 — Structural de-duplication (behavior-preserving)
_Closes: B2 (extraction half), B5, B6, and the silent-catch / rate-limit-naming suggestions.
Risk: low–medium. The existing 348 tests are the safety net — behavior is preserved, so a
green suite is strong evidence. New helpers get their own tests._

1. **B2 — auth helpers.** `requireSession(app)` (redirect) + `requireSessionJson(app)` (401)
   hook factories, and one `authenticatePeer(request, trustStoreDb)` helper. Adopt across
   identity/trust-store/auth routes and the inbound/dual-auth paths. (Leave the three peer-rpc
   copies — their status semantics genuinely differ.)
2. **B5 — one host parser + one signed-body helper.** `parseIdknetHost(host)` in
   `proxy/idknet-host.ts` (inbound requires `service` present); `getSignedBody(request)` so a
   future body-encoding change can't break signatures on one path only.
3. **B6 — split the oversized handlers** into named steps (`resolvePeerEndpoint`,
   `buildOutboundHeaders`, `proxyToPeer`, `verifyPeerSignature`, `forwardToService`,
   `forwardToPeerGuestbook`, `notifyAdminOfIpChange`).
4. Add the missing `log.warn` to the silent 502 catches; rename `_checkRateLimit` →
   `tryRecordPost`; add the missing `@complexity` doc to `maybeAutoUpdateAndBroadcast`.
- **Verify:** full suite green + new helper tests; a quick manual diff-read to confirm no
  endpoint lost its auth check.
- **Checkpoint:** `review-phase3-dedup`.

## Phase 4 — God-object decomposition
_Closes: B1, B3, and folds in D1/D2/D3. Risk: medium (B1 needs a data migration; B3 is broad
but client-only). Highest-effort phase; deliberately last among code changes so it sits on top
of the deduped, guardrailed base._

1. **B1 — split network-state out of identity.** Extract webhook + Duck DNS + connectivity
   state into their own module(s) + satellite table(s) keyed by `identityId` FK, mirroring the
   existing `notificationProvider` precedent. Add the Drizzle migration (backfilling existing
   rows). Slim `IdentityService` to {keypair, contact card, signing, nickname, nodeUrl, TLS}.
   Do it behind the current `IdentityService` interface first, then split the table, so tests
   move in small steps.
2. **B3 — decompose `Settings.tsx`** into `<NameSettings>`, `<HostSettings>`,
   `<WebhookSettings>`, `<EmailSettings>`, `<ChangePassword>` with a shared `postJson`/`loadJson`
   helper. This is also the natural place to land the UX fixes:
   - **D1** — wrap `/auth/status` (context.tsx) in try/catch with an error + retry (kills the
     first-boot "Loading…" hang).
   - **D3** — loading/error/empty states + success confirmation on the gateway pages, using the
     guestbook as the template; per-section error placement.
   - **D2** — `window.confirm()` + visual danger separation on Peers Remove/Block.
- **Verify:** full suite green; the B1 migration tested (fresh DB + upgrade-from-existing-row);
  if Docker is available, a manual smoke of the admin UI (setup → settings → peers) to confirm
  the decomposition didn't regress the flows.
- **Checkpoint:** `review-phase4-decompose`.

## Phase 5 — Docs truth & remaining UX polish
_Closes: C2, C3, C4, and any UX suggestions not folded into Phase 4. Risk: negligible (docs)._

1. **C2** — archive `ARCHITECTURE.md` to `docs/plans/` with a `SUPERSEDED — implemented`
   header (it's the completed v2 plan, not current architecture). Write a short, accurate
   `ARCHITECTURE.md` (or point README at `docs/at-a-glance/` once those are fixed).
2. **C3** — rewrite `CONTRIBUTING.md` against the accurate `NON_DOCKER_SETUP.md`, or reduce it
   to a thin, correct pointer. Delete every `db:*`/lint/`SERVER_SECRET`/`3000`/`idk_net`
   reference that no longer matches code (unless Phase 0 actually added the tool, in which case
   document the real command).
3. **C4** — refresh `HANDOFF.md` counts + known-issues; promote `docs/epics/00-overview.md` (or
   add a repo-root table) as the single canonical "what exists vs planned" map and link to it;
   fix `docs/at-a-glance/01-discovery.md` (8080→8443 for peering) and the stale
   `docs/security-backlog.md` path.
4. Fix the Node-version conflict (CONTRIBUTING 20+ → ≥22 to match `engines`).
- **Verify:** re-run every command a doc tells a contributor to run; confirm it works.
- **Checkpoint:** `review-phase5-docs`.

## Phase 6 — Pre-merge ritual (your established workflow)
_Per your memory'd ritual and CLAUDE-adjacent practice._

1. Full suite green + all four builds clean + typecheck clean + lint clean.
2. Run the multi-agent review panel again against the `review-cleanup` diff (Security, DX, UX,
   Uncle Bob, Architect), address findings one-by-one, escalating only what needs your input.
3. Write a final summary mapping each landed change back to its finding ID, with the
   `git diff` ranges per phase, ready for your review.
- **Checkpoint:** `review-cleanup` branch ready; no auto-merge to `main` — that's your call.

---

## What I will and won't do autonomously

**Will do** (reversible, follows from the review, tests green at each step): Phases 0–5 as
written, on the `review-cleanup` branch, with checkpoint tags.

**Won't do without your say-so:** merge to `main`; the ⚠️ items (A3 wire-format audience
binding cutover; A8 loopback/token setup binding; the per-node-salt migration); anything that
touches the anti-centralization values. These are staged and documented, not landed.

**Order of value if you want to stop early:** Phase 0 (guardrails) and Phase 1 (the default-
secret takeover + binary-proxy bug) are by far the highest value — if you only take two
phases, take those.
