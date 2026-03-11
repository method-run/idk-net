# Slice 11: Blocked Peers Design

> **Status: COMPLETED** — Implemented and merged. Kept for historical context.

## Goal

Allow node owners to block peers, preventing them from accessing any services. Blocking is node-wide and persists across all current and future services.

## State Machine

The peer `status` field gains `blocked` as a new value. Valid transitions:

| From | To | Action | Who |
|------|----|--------|-----|
| `pending_inbound` | `trusted` | Accept invite | Local user |
| `pending_inbound` | `blocked` | Block peer | Local user |
| `trusted` | `blocked` | Block peer | Local user |
| `blocked` | `trusted` | Unblock peer | Local user |
| `invited` | `trusted` | Remote accepts | Remote peer (via RPC) |
| `invite_failed` | `invited`/`trusted` | Retry | Local user |

`invited` and `invite_failed` cannot transition to `blocked` — you initiated those, and the peer never had access. Use "remove" instead.

Blocking is silent. The blocked peer receives no notification. Their side sees no change.

## Inbound Router

No changes needed. The inbound router already rejects any peer whose status is not `trusted` with 403 Forbidden.

## API Changes

Two new endpoints, following the existing action-endpoint pattern (`/accept`, `/retry`):

- **`POST /peers/:id/block`** — Transitions `trusted` or `pending_inbound` to `blocked`. Returns 400 for any other status.
- **`POST /peers/:id/unblock`** — Transitions `blocked` to `trusted`. Returns 400 if not blocked.

No changes to internal endpoints. `GET /internal/peers` already returns only trusted peers, so blocked peers are automatically excluded from service-level peer lists (e.g., guestbook peer links).

## UI Changes

On the Settings page peer list:

- **Trusted peers:** "Block" button added (alongside existing "Remove")
- **Pending inbound peers:** "Block" button added (alongside existing "Accept")
- **Blocked peers:** "Unblock" button added (alongside existing "Remove")
- **Invited / invite_failed:** No block button (existing "Retry" and "Remove" only)

No new pages, no filtering, no confirmation dialogs. Existing error display handles API errors.

## What Doesn't Change

- Inbound router — already enforces trusted-only access
- Internal peer endpoints — already filter to trusted
- Peer RPC — no rejection notification
- Guestbook — blocked peers disappear from peer links automatically
