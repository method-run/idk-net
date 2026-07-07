> **SUPERSEDED — implemented, kept for history (moved here 2026-07-02).**
> This was the plan that migrated idk-net from a single-package layout to the
> current npm-workspaces monorepo (gateway/server + gateway/client, per-service
> databases, env-var service map, port 8080). **Part 1's "critique of the current
> architecture" describes the *old* pre-refactor code, which no longer exists** —
> do not read it as a description of the codebase today. Part 2's plan is what
> shipped. For the current architecture see `README.md` and `docs/at-a-glance/`.

# IDK-Net v2 Architecture

## Part 1: Critique of Current Architecture

### 1. Everything Is One Monolith Pretending to Be Microservices

The current codebase is a single `package.json` with a single `tsconfig.json` and a single `node_modules/`. The "gateway" and "services" live in the same repo and share the same database connection code, schema, and ORM. The guestbook "service" in `services/guestbook/app.ts` directly imports from `../../src/db/schema/guestbook` -- it reaches back into the gateway's source tree for its own schema.

This is the worst of both worlds: the complexity of service boundaries (separate processes, JWT handoff, proxy routing) without the independence benefits (separate deployments, isolated failures, independent dependencies). You cannot run the guestbook without also having the gateway's entire `src/` tree available.

### 2. Docker Compose Is Cosmetic

The `docker-compose.yml` defines only two services: `app` and `db`. The `app` service runs `npm run dev` which starts the gateway (port 3000). The guestbook service is started manually via `npx tsx services/guestbook/index.ts` in a separate terminal. There is no container for the guestbook, no container for the identity service, no container for the management UI.

The `Dockerfile` builds one image that runs the gateway. The guestbook is not containerized. The architecture diagrams in the docs show 4-5 separate Docker containers, but the reality is 1 app container + 1 postgres container.

### 3. Shared Database Without Boundaries

All services share a single PostgreSQL instance and a single database (`idk_dev`). The gateway's identity tables, trust store tables, guestbook tables, and owner credential tables all live in the same schema, managed by the same Drizzle migration pipeline. There is no database-per-service isolation.

The guestbook service creates its own `postgres` connection in `services/guestbook/app.ts` using `postgres(options.databaseUrl)`, but connects to the same database. If you want to run two copies of the guestbook, they would fight over the same tables.

### 4. The Gateway Is Doing Too Much

`src/index.ts` shows the gateway is also:
- The identity service (registers identity routes directly)
- The peer management service (registers peer routes directly)
- The auth service (registers auth routes directly)
- The reverse proxy for external services

The "identity-service" from the architecture diagrams does not exist as a separate process. It is a set of functions imported into the gateway process. Same for the trust store. The gateway monolith handles everything: crypto, identity, trust, auth, proxying, and database migrations.

### 5. No Client/Server/Shared Separation

Within each functional area (identity, crypto, trust-store, gateway), there is no distinction between client-side code, server-side code, and shared types. The `src/identity/` directory contains both the server-side identity management and the contact card parsing logic that a client would also need. The `src/crypto/` directory contains both the signing code (used by senders) and verification code (used by receivers).

When a React frontend needs to parse a contact card or verify a signature, it has to import from the server source tree. There is no shared library boundary.

### 6. No Multi-Instance Support

The config system in `src/config.ts` reads from environment variables, which is good. But the service config files in `config/services/guestbook/config.yaml` hardcode `internal_url: http://localhost:3002`. The database URL defaults to a single database name. There is no mechanism to parameterize the service discovery, database names, or port assignments for running multiple copies on the same machine.

Running two IDK-Net instances on one machine for development would require manually editing config files, managing port conflicts, and creating separate databases. The `.env.example` shows a single `PORT=3000` with no instance disambiguation.

### 7. Auth Architecture Is Incomplete and Fragmented

There are two auth paths that evolved separately:
- **S2S (server-to-server):** Ed25519 request signing, fully implemented in `src/crypto/`
- **C2S (client-to-server):** Session cookies with argon2id passwords, partially implemented in `src/routes/auth.ts` and `src/auth/password.ts`

The gateway auth middleware in `src/gateway/auth-middleware.ts` only handles the S2S path. The session handoff document (`docs/plans/2026-01-01-session-handoff.md`) describes adding cookie auth to the gateway, but it is not implemented yet. There is no OAuth, no single-sign-on between gateway and services, and no way for a user who is logged in to the gateway to be automatically authenticated with the guestbook.

### 8. Over-Planned, Under-Built

The docs directory contains 13 epics, 5+ stories per epic, detailed design documents, security backlogs, and architecture diagrams. The actual codebase implements roughly epics 1-5 plus partial epic 6. The gap between the documented architecture and the running code is large.

The design documents describe features like gossip protocols, mDNS discovery, UPnP port forwarding, PWA with camera APIs, and backup/restore. None of these exist in code. The elaborate planning creates an illusion of progress that makes the real state of the project hard to assess.

### 9. No Thin Slices

There is no point in the commit history where a non-developer could demo the product. The guestbook works only via curl with manually signed requests. There is no UI. The session handoff document shows that basic login (password to cookie) was just implemented, but the gateway does not yet accept those cookies for proxying. The minimum "show it to someone" demo requires running multiple terminal processes and using curl.

---

## Part 2: Revised Architecture Plan

### Design Principles

1. **Containerized from day one.** Every service runs in its own Docker container. No "run this in a separate terminal" instructions.
2. **Thin demoable slices.** Every commit should produce something a person can interact with in a browser.
3. **KISS.** Fewer services, less abstraction, less planning. Build what you need right now.
4. **Multi-instance by default.** Every path, port, database name, and container name is parameterized via a single instance prefix.
5. **Clear folder boundaries.** Each service has `client/`, `server/`, and `shared/` directories.

### Service Inventory

Four containers to start. Every service brings its own database.

| Container | What It Does | Why It Is Separate |
|-----------|-------------|-------------------|
| **Gateway** | Reverse proxy, user login (cookies), service routing | Single entry point. Owns authentication. The only container that exposes a port to the outside world. |
| **Gateway DB** | Postgres for gateway (identity, trust store, credentials) | Gateway owns its own data. |
| **Guestbook** | First hosted service. Starts as a trivial allow/deny endpoint; grows into a real app. | Proves the architecture works. Has its own container, its own database, zero imports from gateway code. |
| **Guestbook DB** | Postgres for guestbook | Each service brings its own database. This is the pattern from day one. |

No separate "identity-service." No separate "management-ui" service. No "network-service." The gateway handles identity, trust store, and admin UI because they are all part of "who can access this node" -- a single concern.

**Why separate databases from the start:** The future of this project depends on making it easy to integrate third-party open source services (Gitea, Nextcloud, Mastodon, etc.). Those services will bring their own containers _and their own databases_. If we start with a shared Postgres and "split later," we are not paving the path we actually need. Every service gets its own database container from commit one, even if the service doesn't use it yet. The cost is one extra container definition in docker-compose. The payoff is that adding a third-party service later looks exactly like adding the guestbook did.

Future services (file sharing, social, etc.) follow the guestbook pattern: independent containers with their own database, their own client/server/shared code.

### Folder Structure

```
idk-net/
  docker-compose.yml
  .env                          # Instance-specific config
  .env.example
  shared/                       # Cross-service shared code (npm workspace)
    package.json
    src/
      crypto/                   # Ed25519 signing, verification, hashing
      types/                    # Shared TypeScript interfaces
      contact-card/             # Contact card parsing/generation
  gateway/                      # Gateway service (npm workspace)
    Dockerfile
    package.json
    server/
      src/
        index.ts                # Entry point
        auth/                   # Login, sessions, OAuth provider
        proxy/                  # Reverse proxy to services
        trust-store/            # Peer management, permissions
        identity/               # Key management, contact cards
        db/                     # Gateway database schema + migrations
    client/
      src/
        pages/
          Login.tsx
          Admin.tsx             # Peer management, identity, settings
        App.tsx
      index.html
      vite.config.ts
  services/
    guestbook/                  # Guestbook service (npm workspace)
      Dockerfile
      package.json
      server/
        src/
          index.ts
          routes.ts
          db/                   # Guestbook-specific schema + migrations
      client/
        src/
          pages/
            Guestbook.tsx
          App.tsx
        index.html
        vite.config.ts
      shared/
        src/
          types.ts              # Guestbook-specific shared types
```

Key points:
- **npm workspaces** for dependency management across the monorepo.
- Each service is a workspace with its own `package.json` and `Dockerfile`.
- `shared/` at the root is a workspace that others depend on.
- Each service has `client/` and `server/` directories. The gateway serves the client build as static files.
- Database schemas are per-service. The gateway owns identity/trust tables. The guestbook owns entry tables.

### Docker Architecture

```
                       HOST MACHINE
  ==========================================================
  |                                                        |
  |   docker-compose.yml                                   |
  |                                                        |
  |   +-----------+            +------------------+        |
  |   |           |            |                  |        |
  |   |  Gateway  |----------->|    Guestbook     |        |
  |   |  :8080    |            |    :3001         |        |
  |   |           |            |  (internal only) |        |
  |   +-----+-----+            +--------+---------+        |
  |         |                           |                  |
  |   +-----+------+            +-------+--------+        |
  |   | Gateway DB |            | Guestbook DB   |        |
  |   | :5432      |            | :5432          |        |
  |   +------------+            +----------------+        |
  |                                                        |
  ==========================================================
          |
          | Port 8080 exposed
          v
     INTERNET / LAN
```

Docker Compose sketch:

```yaml
services:
  gateway:
    build:
      context: .
      dockerfile: gateway/Dockerfile
    ports:
      - "${IDK_PORT:-8080}:8080"
    environment:
      - DATABASE_URL=postgres://idk:idk@gateway-db:5432/${IDK_GATEWAY_DB:-idk_gateway}
      - JWT_SECRET=${IDK_JWT_SECRET}
      - GUESTBOOK_URL=http://guestbook:3001
    depends_on:
      gateway-db:
        condition: service_healthy

  gateway-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GATEWAY_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GATEWAY_DB:-idk_gateway}
    volumes:
      - gateway_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5

  guestbook:
    build:
      context: .
      dockerfile: services/guestbook/Dockerfile
    environment:
      - DATABASE_URL=postgres://idk:idk@guestbook-db:5432/${IDK_GUESTBOOK_DB:-idk_guestbook}
      - JWT_SECRET=${IDK_JWT_SECRET}
    depends_on:
      guestbook-db:
        condition: service_healthy
    # No ports exposed -- only reachable via gateway on Docker network

  guestbook-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GUESTBOOK_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GUESTBOOK_DB:-idk_guestbook}
    volumes:
      - guestbook_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  gateway_postgres_data:
  guestbook_postgres_data:
```

To run two instances on the same machine:

```bash
# Instance A
IDK_PORT=8080 docker compose -p idk-a up

# Instance B
IDK_PORT=8081 docker compose -p idk-b up
```

The `-p` flag gives each instance its own project namespace, so volumes, networks, and container names are automatically isolated. Each instance gets its own ports, databases, and Docker volumes. Zero config file editing.

### Authentication Flow

#### Owner Login (Browser to Gateway)

```
  Browser                          Gateway                      Guestbook
    |                                |                              |
    |  GET /                         |                              |
    |------------------------------->|                              |
    |  <--- 302 /login (no cookie)   |                              |
    |                                |                              |
    |  GET /login                    |                              |
    |------------------------------->|                              |
    |  <--- Login page HTML          |                              |
    |                                |                              |
    |  POST /auth/login              |                              |
    |  { password: "..." }           |                              |
    |------------------------------->|                              |
    |  <--- Set-Cookie: idk_session  |                              |
    |       302 /                    |                              |
    |                                |                              |
    |  GET /guestbook                |                              |
    |  Cookie: idk_session=xyz       |                              |
    |------------------------------->|                              |
    |       Validate cookie          |                              |
    |       Add Authorization: Bearer JWT                           |
    |                                |  GET /entries                 |
    |                                |  Authorization: Bearer JWT   |
    |                                |----------------------------->|
    |                                |  <--- entries JSON           |
    |  <--- Guestbook page HTML      |                              |
```

#### Multi-User Support

The gateway supports multiple user accounts. The node owner creates accounts for family members who cannot self-host. Each user gets:
- A username + password
- A role: `owner` (full admin) or `member` (can use services, cannot manage peers/settings)
- Their own peer identity in the trust store (so services know who they are)

#### OAuth (Deferred)

Initially, the gateway issues a JWT that it injects as an `Authorization: Bearer` header when proxying to services. The gateway is the sole authentication authority.

When a third-party service (like Mastodon or Gitea) needs its own login flow, implement OAuth 2.0 with the gateway as the authorization server:
1. User visits the service directly.
2. Service redirects to gateway `/oauth/authorize`.
3. User logs in at gateway (or is already logged in via cookie).
4. Gateway redirects back with authorization code.
5. Service exchanges code for access token.

This is deferred. In the early slices, all service UIs are served through the gateway proxy, so the gateway session cookie + injected JWT is sufficient. OAuth becomes necessary when we integrate services that have their own web frontends and expect to handle auth redirects themselves.

#### Peer-to-Peer (S2S) Auth

No changes from the current design. Ed25519 request signing works well. The gateway verifies signatures, looks up the sender in the trust store, and proxies with a JWT.

### Implementation Order: Thin Demoable Slices

Each slice is a commit (or small PR) that a person can demo in a browser.

#### Slice 1: All containers running, gateway proxies to guestbook

**Demo:** `docker compose up`, open browser to `localhost:8080`, see "Hello, IDK-Net" page with a link to `/guestbook`. Click it, see "Hello from Guestbook" served by the guestbook container through the gateway proxy.

What to build:
- `docker-compose.yml` with all 4 containers (gateway, gateway-db, guestbook, guestbook-db)
- Gateway and guestbook Dockerfiles
- Gateway `server/src/index.ts`: Fastify serves static files + proxies `/guestbook/*`
- Gateway `client/`: Vite + React, single hello page with nav link
- Guestbook `server/src/index.ts`: Fastify, single GET endpoint returning 200 with "Hello from Guestbook"
- npm workspaces configured

No auth, no crypto, no real guestbook logic. The guestbook's database container exists in docker-compose but the guestbook doesn't connect to it yet. This proves: container builds, Docker networking, gateway proxy, and the full container shape that every future service will follow.

#### Slice 2: Owner login and auth gating

**Demo:** Open browser, get redirected to login page. Enter password, see dashboard. Navigate to `/guestbook`, see the guestbook's response. Log out, try `/guestbook` again, get denied.

What to build:
- Password setup endpoint (first boot)
- Login/logout endpoints with session cookies
- Gateway client: login page, dashboard with nav
- Gateway-db migration for owner credentials
- Auth middleware: unauthenticated requests to proxied services get denied
- Gateway injects `Authorization: Bearer` JWT when proxying authenticated requests

The guestbook still just returns 200 -- but now it's a _protected_ 200. The gateway decides who gets through.

#### Slice 3: Guestbook stores and displays entries

**Demo:** Log in, navigate to `/guestbook`, see entries page (empty). Submit an entry via a form. See it appear. Refresh, it persists.

What to build:
- Guestbook-db migration for entries table
- Guestbook server: GET `/entries`, POST `/entries`
- Guestbook client: entries list + submission form
- Guestbook connects to its own database

Now the guestbook is a real service with its own data. The database-per-service pattern is proven.

#### Slice 4: Identity and peer trust

**Demo:** Log in, go to Settings, see your node's public key and contact card QR code. Copy the contact card JSON. Add a peer by pasting their contact card.

What to build:
- Ed25519 key pair generation on first boot
- Identity storage in gateway-db
- Contact card generation
- Admin UI: Settings page showing identity and QR code
- Trust store: add/remove/list peers (admin UI)

#### Slice 5: Peer signs guestbook via curl

**Demo:** Two instances running (`docker compose -p idk-a` and `docker compose -p idk-b`). Instance A signs a request and POSTs to Instance B's guestbook. Instance B's owner logs in and sees the entry.

What to build:
- Request signing (port from existing `src/crypto/`)
- Gateway signature verification middleware
- Trust store permission checking
- Guestbook POST endpoint accepts signed peer requests
- A CLI script or curl instructions for the demo

#### Slice 6: Peer signs guestbook via browser

**Demo:** Owner of Instance A logs into their gateway, navigates to "Write in peer's guestbook," types a message, and it appears on Instance B.

What to build:
- Gateway admin UI: peer list with "write in guestbook" action
- Gateway server-side: endpoint that signs and sends request to peer's guestbook on behalf of the logged-in owner
- Guestbook client: display entries with peer nicknames

#### Slices 7+: Growth

From here, slices tackle: multi-user accounts (member role), network connectivity (UPnP, mDNS, DDNS), OAuth (for third-party service integration), gossip protocol, mobile PWA polish, backup/restore. Each follows the same pattern: containerized, with a demoable UI change.

### Configuration Strategy for Multi-Instance Deployment

All instance-specific configuration lives in environment variables. The `.env` file provides defaults for a single-instance developer setup.

```bash
# .env.example
IDK_PORT=8080                           # External port
IDK_JWT_SECRET=change-me                # JWT signing secret
IDK_NODE_NICKNAME=my-node               # This node's human-readable name

# Per-service database config (defaults work out of the box)
IDK_GATEWAY_DB=idk_gateway              # Gateway database name
IDK_GATEWAY_DB_PASSWORD=idk             # Gateway database password
IDK_GUESTBOOK_DB=idk_guestbook          # Guestbook database name
IDK_GUESTBOOK_DB_PASSWORD=idk           # Guestbook database password
```

Services discover each other via Docker Compose service names (e.g., `http://guestbook:3001`). The gateway's service routing config is environment-variable-driven instead of YAML files:

```bash
# Service discovery via env vars
GUESTBOOK_URL=http://guestbook:3001
# Future services:
# FILES_URL=http://files:3002
# SOCIAL_URL=http://social:3003
```

This is simpler than the current YAML-based service config system (`config/services/*/config.yaml`). YAML configs are fine for a plugin ecosystem, but IDK-Net is not there yet. Start with env vars, add YAML plugin configs when there are actual plugins.

### What Gets Cut

| Current Plan | Decision | Reason |
|-------------|----------|--------|
| 13 epics with detailed stories | Cut. Build slice by slice. | Over-planning stalls momentum. |
| Separate identity-service process | Merged into gateway. | Not enough logic to justify a separate container. |
| Separate management-ui service | Merged into gateway client. | The admin UI is the gateway's UI. |
| Separate network-service | Deferred. | Build when you need mDNS/UPnP, not before. |
| YAML service config files | Replaced with env vars. | KISS. Add YAML when you have plugins. |
| @idk-net/crypto shared library | Moved to shared/ workspace. | Same code, simpler packaging. |
| @idk-net/peer-client library | Deferred. | Build when slice 5 needs it. |
| @idk-net/types library | Moved to shared/ workspace. | Same code, simpler packaging. |
| Gossip protocol | Deferred to slice 7+. | Not needed until you have multiple real nodes. |
| PWA with camera API | Deferred. | Get the web app working first. |
| Backup/restore | Deferred. | Build when there is data worth backing up. |

### Summary

The current architecture has good ideas (Ed25519 identity, trust-based access control, gateway pattern) but is drowning in premature abstraction and planning. The code that exists is solid -- the crypto, signing, and trust store implementations are well-tested and well-structured.

The fix is not to rewrite everything. It is to:
1. Containerize properly -- every service gets its own container and its own database, because that is the pattern third-party services will follow.
2. Add a browser UI so humans can use it.
3. Stop planning services that do not exist yet.
4. Make every commit demoable.
5. Pave the path for third-party integration from the start. If adding a new service means "add a container + a database container to docker-compose," then adding Gitea or Nextcloud later is the same shape of work.

The crypto, identity, and trust store code ports directly into the new structure. The gateway becomes the single entry point with its own client and its own database. The guestbook becomes the first independent service -- starting as a trivial allow/deny endpoint, growing into a real app with its own database, its own UI, and its own container. Everything else is future work that earns the right to exist by being needed.

---

## High-Level Plan

### Phase 1: Prove the shape

Get all containers running and talking to each other. Gateway proxies to a trivial guestbook. No auth, no crypto. A person can open a browser and see something.

### Phase 2: Lock the door

Owner login. Cookie-based sessions. The gateway decides who gets through to services behind it. The guestbook is now a protected resource, even though it doesn't do anything interesting yet.

### Phase 3: Make the guestbook real

The guestbook connects to its own database, stores entries, renders them. First real proof that the service-per-database pattern works end to end.

### Phase 4: Identity and trust

The node has a key pair. It can generate contact cards. The owner can add peers to a trust store. This is the foundation for everything federated.

### Phase 5: Federation

Peers can sign requests and write in each other's guestbooks. First via curl, then via browser UI. Two instances on one machine, talking to each other.

### Phase 6: Harden and grow

Multi-user accounts. OAuth for third-party services. Network features (UPnP, DDNS). Each new capability follows the same container pattern that already works.
