# idk-net — Intent & Priorities (as I read them)

_Deep review, 2026-07-02. Author: Claude (Fable). This document is my independent
read of what this project is trying to be and what you actually prioritize —
triangulated from the code's behavior, not just the prose in the docs. It's the
lens the rest of the review and the cleanup plan are written through. If I've
misread you here, correct me and the downstream conclusions shift with it._

---

## 1. What this project is

A **decentralized, access-controlled personal internet.** Every person runs their
own **node** (a small always-on computer). A node runs a **gateway** (identity,
trust, routing, admin UI) and one or more **services** (today: a guestbook; the
vision: Mastodon/Peertube/Pixelfed/Syncthing-class federated apps). People become
reachable to each other by exchanging **contact cards** — signed JSON carrying a
public key, an endpoint, and a TLS fingerprint. Only accepted friends can reach
your services. There is no central directory, no account on someone else's
platform, no company in the middle.

The concrete architecture that exists today:

- **Identity** = an Ed25519 keypair, generated on first boot, private key encrypted
  at rest. Your `hash_domain` (first 8 hex of SHA-256 of your public key) is your
  name on the network: `<hash>.idknet`.
- **Trust** = a peer table with an explicit lifecycle (`invited` → `trusted`,
  `pending_inbound` → `trusted`, `trusted` ↔ `blocked`). Adding a peer sends a
  signed invite; acceptance is mutual and signed both ways.
- **Transport** = every inter-node request is Ed25519-signed (method + path +
  body-hash + timestamp), replay-guarded, and sent over HTTPS with the peer's
  self-signed cert **pinned by fingerprint** — so encryption doesn't depend on a
  public CA. v2 (pre-fingerprint) peers still work over plain HTTP with a warning.
- **Routing** = two transparent proxies. Outbound: a local service addresses
  `guestbook.<peer-hash>.idknet`, the gateway intercepts it, signs it, and forwards
  to the peer's real endpoint. Inbound: a signed request to
  `guestbook.<own-hash>.idknet` is verified, stamped with `x-peer-*` identity
  headers, and handed to the local service container.
- **Reachability** = the hard part of self-hosting from a residential connection,
  handled with a stack of **strictly optional** helpers: admin-set public endpoint,
  Duck DNS dynamic DNS, STUN-based IP detection, UPnP port-forwarding, and
  webhook/email alerts when your address changes.

## 2. Where the vision and the build diverge (honestly)

ABOUT.md paints the full picture: buy hardware, plug it in, pick services from a
list, share a contact card IRL, federate with friends' Mastodon instances. What's
**actually built** is the hard cryptographic and networking foundation plus one
proof-of-concept service (guestbook). The federation of real third-party apps is
still ahead.

This gap is not a criticism — it's the correct order to build in, and you clearly
know it (HANDOFF.md tracks exactly what's real vs. planned). I flag it only because
it explains a real problem covered in the quality review: **the docs blend shipped,
in-progress, and aspirational states**, and a reader can't tell which is which.
The code is ahead of some docs and behind others.

## 3. Your priorities, triangulated from behavior

I weighted these by what the code and history *do*, not what the docs *say*. In
rough order of how load-bearing they are:

### P1 — Anti-centralization is a real constraint, not a slogan
Every convenience that could sneak in a dependency is opt-in and removable: Duck
DNS, STUN, UPnP, tunnels. The system runs fully without any of them. TUNNEL_OPTIONS.md
reasons honestly about the trade-off (TCP-passthrough preserves your pinning; an
HTTP-terminating tunnel means trusting the relay operator — Tor named as the
strongest values match despite its latency cost). Your own memory encodes it: _"free
options exist, we may support them, but only at the admin's choice; the same ethical
bar for all."_ **This is the value I'd least want a refactor to erode**, so the
cleanup plan treats it as invariant.

### P2 — "Demoable slice" = real, end-to-end, quality software
Not "MVP", not "demo-quality". Each increment ships whole: encryption, Duck DNS, and
the address-change webhook each landed with schema migration + service + client +
tests + docs + an "accepted trade-offs" note. You build in small provable steps but
you don't cut the quality of each step. The cleanup plan mirrors this: every phase is
independently landable with tests green, not a big-bang rewrite.

### P3 — Security and correctness are taken seriously
For a self-described "vibe coded" project the security core is genuinely careful, and
consistently so: replay guard with an eviction sweep, timestamp windows with future-skew
rejection, fingerprint pinning **with the pooled-socket footgun found and documented**,
SSRF validation that rejects control characters before URL parsing (to stop log
injection), spoofed-header stripping, per-secret AEAD encryption at rest, `/internal/*`
locked to loopback + Docker CIDR. The security-backlog.md and the review-fix commits
(SSRF, rate-limit eviction) show this is an ongoing discipline. **The slop is not here.**

### P4 — Testing discipline
348 gateway + 30 guestbook tests, all green. A deliberate convention for testable
internals (`_test` exports) and fixtures (`test-helpers.ts`). Tests are treated as
part of "done".

### P5 — Craft conventions matter to you
CLAUDE.md is unusually specific — doc-comment shape (`@complexity` on every function,
skip `@param`/`@returns`), the `_test` pattern, blank-line rules. You care about a
consistent, readable house style. **The catch (see below): nothing enforces it.**

### P6 — Honest self-documentation of decisions
You record not just what you did but what you rejected and why (app-layer encryption
considered and rejected; TLS-terminating tunnels supported but caveated). That
intellectual honesty is a real asset and worth preserving as the docs get cleaned up.

## 4. The "AI slop" concern — where it actually is

You named this as your growing worry. My finding: **the slop is not in the core; it's
in the connective tissue and the docs.** The distinction matters because it tells us
where to cut.

The core (crypto, signing, trust lifecycle, pinning) reads like carefully
hand-guided work. But the project grew one feature-branch at a time, each landed by a
scoped session, and **no pass ever stepped back to consolidate.** That accretion shows
up as four recurring smells:

1. **Duplication of shared concepts.** Each feature re-implemented what it needed
   locally instead of reaching for a shared home that didn't exist yet:
   - `.idknet` host parsing — two near-identical copies (`outbound.ts`, `inbound.ts`).
   - Private/internal-IP detection — **four** subtly different regexes
     (`contact-card.ts`, `net/url-safety.ts`, client `Settings.tsx`, `net/public-ip.ts`).
     Subtle divergence in a security check is worse than duplication; it's a latent bug.
   - Session cookie name — a shared constant in the gateway, a re-declared magic string
     in the guestbook.
   - Peer "verify signature → look up peer → check status" — three copies
     (`auth/middleware.ts`, `proxy/inbound.ts`, `peer-rpc/routes.ts`).

2. **God-objects grown by accretion.** `identity/service.ts` began as "manage the
   keypair" and absorbed TLS, Duck DNS, connectivity, webhook, and notification-testing
   — ~20 methods on one factory. `node_identity` is a 25-column single row spanning six
   distinct concerns. `Settings.tsx` is a 535-line component with ~20 `useState` hooks
   and six unrelated config sections.

3. **Leftover debug and dead code.** `console.log({identity})` and a stray
   `console.error` in `context.tsx`; `createAuthMiddleware` imported into `app.ts` but
   used only by its own tests (the app uses the dual-auth variant everywhere).

4. **Missing guardrails — the root cause.** There is **no linter, no formatter, no
   typecheck script, and no CI**, even though CONTRIBUTING.md documents `npm run lint`,
   `lint:fix`, `format`, and `typecheck` as if they exist. CLAUDE.md lays down a
   detailed house style that nothing checks. This is *why* the drift accumulates: every
   session optimizes locally and there's no automated backstop to catch the debug line,
   the unused import, the fourth copy of the IP regex, or the doc that no longer matches
   the code.

The most actively misleading artifacts are the **top-level docs**. ARCHITECTURE.md and
CONTRIBUTING.md describe a *pre-monorepo* codebase (`src/index.ts`, `config/services/*.yaml`,
a single shared database, port 3000, `SERVER_SECRET`) — the layout from *before* the very
refactor they propose, which you then actually implemented. So the docs are now
historically inverted: the "future plan" is the past, and a new reader following
CONTRIBUTING's commands hits errors on step one. HANDOFF.md still says "197 tests" (it's
348) and "Known issues: None."

## 5. What this implies for the cleanup

The through-line: **consolidate the connective tissue, tell the truth in the docs, and
add the guardrails that stop the next round of slop** — without touching the values (P1)
or regressing the careful core (P3, P4).

Concretely, that orders the work as:
1. **Guardrails first** (typecheck + lint + format scripts, CI, kill leftover debug/dead
   code) — cheap, high-leverage, and it makes every later change safer to verify.
2. **De-duplicate the security-sensitive logic** (one IP-safety module, one host parser,
   one peer-auth helper) — this is where duplication is a *correctness* risk, not just a
   tidiness one.
3. **Right-size the god-objects** where it buys real clarity (split the identity service
   along its seams; decompose Settings.tsx) — done as behavior-preserving refactors with
   tests green at each step.
4. **Make the docs match reality** — archive the inverted ARCHITECTURE/CONTRIBUTING,
   regenerate an accurate contributor guide, and add a single honest "what's real vs.
   planned" map.

Everything is sequenced so each step is independently reviewable and leaves the suite
green — matching your "real, provable increments" bar. Details, ranked findings, and the
phased plan are in the sibling documents in this folder.
