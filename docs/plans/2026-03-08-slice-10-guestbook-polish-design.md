# Slice 10: Guestbook Polish Design

> **Status: COMPLETED** — Implemented and merged. Kept for historical context.

## Goal

Make the guestbook a complete, usable service: view peer entries, navigate between guestbooks via routes, show loading/success states, and rate-limit entry creation.

## Route Structure

| Route | Content |
|-------|---------|
| `/guestbook/` | Own entries, own posting form, list of peer guestbook links |
| `/guestbook/peers/:hashDomain` | Peer's entries (fetched via signing path), posting form targeting that peer, back link |

## Peer Entry Viewing

New server endpoint: `GET /entries/peer/:hashDomain`. The guestbook server fetches entries from `guestbook.<hashDomain>.idknet:8080/entries` using the existing `.idknet` DNS/signing path. The peer's inbound router verifies the signature and the peer's guestbook `authHook` accepts peer signatures — no changes needed on the receiving side.

## UI Changes

- **Remove peer selector dropdown** from the posting form entirely
- **Index page** shows a list of trusted peers as links to `/guestbook/peers/<hashDomain>`
- **Peer page** has a posting form that automatically targets the peer (no dropdown needed — URL determines the target)
- **Loading state** shown while fetching entries (own or peer)
- **Success message** after local posts (peer posts already have this from Slice 6)
- **Browser refresh** works naturally for getting new entries (no refresh button needed)

## Rate Limiting

- One entry per author per 2 seconds, enforced server-side
- Author identity: JWT username for local posts, `x-peer-publickey` for peer posts
- In-memory `Map<string, number>` — no persistence, resets on restart
- Returns 429 `{ error: 'Too many requests' }` when exceeded
- Client displays the error via existing error handling

## What Doesn't Change

- `POST /entries` with `targetDomain` — same endpoint, peer page sets it automatically
- Guestbook server SPA fallback — already handles new client routes
- Peer signing infrastructure — reused as-is
- Gateway proxy — no changes
