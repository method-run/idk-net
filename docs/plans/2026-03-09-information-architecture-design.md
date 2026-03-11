# Information Architecture Design

## Status: Draft / Mental Model

This captures the emerging IA patterns as of Slice 10. Not a build plan — a reference for future UI work.

## Core Principle

Every resource (apps, peers) eventually gets two views:
- **Use view** — user-facing, focused on doing things ("open guestbook," "visit peer's stuff")
- **Manage view** — admin-facing, focused on configuring things ("enable app," "remove peer," "change settings")

Build the manage side first (that's where functionality lives). Let the use side emerge when there's enough to browse.

## Proposed Structure

### Home (`/`)

User-focused landing page. Shows contact card (for sharing with people in person — "scan this to add me"), quick-add peer via pasted contact card. This is the "I'm using my node" root.

### Apps (user-facing, future location TBD)

Links to _use_ services. Each opens in a new tab (apps are quasi-independent).

- Guestbook (`/guestbook/`)
- Future third-party apps

Could include shortcuts to each app's admin page for convenience, but the primary purpose is "open and use."

### Admin (`/admin/`)

The "I'm configuring my node" section.

- **Settings** — Node identity (nickname, contact card), reset password (future)
- **Peers** — Manage peer invites, remove peers, peer permissions (future). This is the admin/manage view of peers.
- **Apps** (future) — Enable/disable apps, configure complex apps (e.g., Mastodon). Could include shortcuts to open apps, but primary purpose is configuration. Deferred until there's a second service or real config surface.

### Peers (user-facing, future)

Browse who's in your network, visit their stuff across multiple apps. Currently implicit in guestbook's peer links section. A dedicated page makes sense once there are multiple apps per peer to navigate to.

## What Exists Today (post-Slice 10)

| Route | Role | Status |
|-------|------|--------|
| `/` | Redirects to `/admin/` | Temporary — will become user-facing home |
| `/admin/` | Admin root with services list | Built |
| `/admin/settings` | Node identity, peer management | Built |
| `/guestbook/` | Own guestbook + peer links | Built |
| `/guestbook/peers/:hashDomain` | Peer guestbook view | Built |

## Key Decisions Deferred

- **When to split Settings into Settings + Peers admin pages** — currently peers are managed in Settings. Split when the page gets too long or peer permissions arrive.
- **When to build admin/apps** — when a second service exists or guestbook gains enable/disable.
- **When to build user-facing peers page** — when there are multiple apps per peer worth browsing.
- **Where the user-facing apps list lives** — could be part of Home, could be its own nav item. Depends on how many apps exist.
- **Home page contact card UX** — QR code display, copy button, quick-add form. Needs design when we build it.
