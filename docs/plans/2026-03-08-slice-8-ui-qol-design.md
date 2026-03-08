# Slice 8: UI QoL — Route-Based Navigation & Node Name Display

## Goal

Add route-based navigation to the gateway admin and guestbook clients so pages survive browser refresh, and display the node name in page titles and headings for easier multi-node differentiation.

## Requirements

1. **Route-based navigation** — Replace manual `useState` page switching with TanStack Router. Clean URLs, refresh-surviving.
2. **Node name in titles and headings** — Format: `Page — nodename — IDK-Net`. Fetched from `GET /identity`.

## Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Router library | TanStack Router | Smaller bundle than React Router (~38kB vs ~60kB gzipped), better TypeScript integration, no framework lock-in |
| Routing style | Code-based (not file-based) | Only ~5 routes total across both apps; file-based plugin is overkill |
| Gateway admin path | `/admin/` prefix | Keeps `/` free for a future public-facing page / mobile PWA contact card |
| Guestbook path | `/guestbook/` (unchanged) | Already a separate service with its own Vite app |
| SPA fallback | Fastify wildcard catch-all | Serves `index.html` for unmatched paths under `/admin/*` and `/guestbook/*` |
| Title format | `Page — nodename — IDK-Net` | Shows page, node identity, and brand. Falls back to `Page — IDK-Net` if identity fetch fails |

## Route Structure

### Gateway Admin Client (`/admin/`)

| Route | Purpose | Auth |
|-------|---------|------|
| `/admin/` | Dashboard (default) | Protected |
| `/admin/settings` | Identity + peer management | Protected |
| `/admin/login` | Login form | Public |
| `/admin/setup` | First-time setup | Public |

### Guestbook Client (`/guestbook/`)

| Route | Purpose | Auth |
|-------|---------|------|
| `/guestbook/` | Entry list + post form | Per existing auth flow |

## Architecture

### TanStack Router Setup (both clients)

- Root route with layout component: fetches identity, renders title + header with node name
- Child routes for each page
- Code-based route definitions (no file-based plugin)

### Node Name Display

- Root layout fetches `GET /identity` on load
- Sets `document.title` dynamically: `Page — nodename — IDK-Net`
- Renders node name in a header/banner at the top
- Gateway admin header doubles as nav (Dashboard, Settings links)
- Guestbook client fetches `/identity` from the same origin (no CORS — served through gateway proxy)
- Fallback: if identity fetch fails, omit node name from title (`Page — IDK-Net`)

### SPA Fallback in Fastify

- Gateway server adds wildcard catch-all routes
- `GET /admin/*` that doesn't match a static file → serves gateway client `index.html`
- `GET /guestbook/*` that doesn't match a static file → serves guestbook client `index.html`
- Small change in `app.ts` where static file serving is configured

### Gateway Client Vite Config

- Change `base` from `'/'` to `'/admin/'`
- All asset paths automatically prefixed correctly

### Auth Flow with Routes

- Root route loader checks auth state
- Unauthenticated users hitting protected routes → redirect to `/admin/login`
- `setup` and `login` are public routes
- `dashboard` and `settings` are protected routes

## What Doesn't Change

- Peer-to-peer routing, inbound/outbound proxy, DNS
- Guestbook or gateway server APIs
- Docker networking
- Service path routing strategy for future third-party services (path-prefix for local access, subdomain for peer access via `.idknet` DNS)
