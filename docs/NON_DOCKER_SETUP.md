---
id: non-docker-setup
title: Non-Docker setup
summary: Run a node directly on the host, without Docker. Use it only when Docker is not available.
parent: guides
kind: guide
order: 3
aliases: [Non-Docker setup]
tags: [system/guides/non-docker-setup]
---
# Non-Docker Setup

Run an idk-net node directly on the host, without Docker. This is **not the recommended path** — the Docker Compose setup in [the README](../README.md) is faster to get going and matches what's tested in CI. Use this guide if Docker isn't available or isn't building cleanly on your system (e.g., bare-metal NixOS, restricted environments, or as a debugging step when isolating a Docker-specific failure).

The node is three Node.js processes (a gateway, a guestbook, and a messenger) and three PostgreSQL databases. Database migrations run automatically at server startup.

## Prerequisites

- **Node.js 24+** (`node --version`). A node needs ML-DSA, which Node 22 does not have.
- **PostgreSQL 14+** running locally and reachable on `localhost:5432`
- **git**
- **A C toolchain** — required to install the `argon2` package, which has no prebuilt binary for every platform combination. See [Troubleshooting](#troubleshooting) below if `npm install` fails on `argon2`.

## 1. Clone

```bash
git clone https://github.com/method-run/idk-net.git
cd idk-net
```

## 2. Create the databases

As a Postgres superuser (commonly `psql -U postgres`):

```sql
CREATE USER idk WITH PASSWORD 'idk';
CREATE DATABASE idk_gateway OWNER idk;
CREATE DATABASE idk_guestbook OWNER idk;
CREATE DATABASE idk_messenger OWNER idk;
```

Migrations apply automatically the first time each server starts.

## 3. Install dependencies

The server packages are npm workspaces, installable from the repo root. The three client packages are not workspaces and install independently.

```bash
# From repo root — installs the server workspaces.
npm install

# Clients install separately.
( cd gateway/client && npm install )
( cd services/guestbook/client && npm install )
( cd services/messenger/client && npm install )
```

## 4. Build

```bash
# The servers (runs tsc in each workspace).
npm run build

# Each client (runs vite build, output goes to client/dist).
( cd gateway/client && npm run build )
( cd services/guestbook/client && npm run build )
( cd services/messenger/client && npm run build )
```

Each server statically serves its sibling client's `dist/` directory.

## 5. Run

Three terminals (or a process manager — `tmux`, `systemd`, `pm2`, whatever you prefer).

All three servers must share the same `JWT_SECRET`. Pick a strong one:

```bash
export IDK_JWT_SECRET="$(openssl rand -hex 32)"
```

### Terminal A — guestbook (start first; the gateway will proxy to it)

```bash
cd services/guestbook/server
export GUESTBOOK_PORT=3001
export DATABASE_URL="postgres://idk:idk@localhost:5432/idk_guestbook"
export JWT_SECRET="$IDK_JWT_SECRET"
node dist/index.js
```

Expect: `Guestbook listening at http://0.0.0.0:3001`.

### Terminal B — messenger (start before the gateway, too)

```bash
cd services/messenger/server
export MESSENGER_PORT=3002
export DATABASE_URL="postgres://idk:idk@localhost:5432/idk_messenger"
export JWT_SECRET="$IDK_JWT_SECRET"
# The gateway calls the messenger from this address. Only its friend headers count.
export GATEWAY_IP=127.0.0.1
export GATEWAY_URL="http://localhost:8080"
node dist/index.js
```

Expect: `Messenger listening at http://0.0.0.0:3002`. The messenger reaches a friend at `messenger.<hash>.idknet`, so that name must reach the gateway (see [DNS](../dns/README.md "dns")).

### Terminal C — gateway

```bash
cd gateway/server
export GATEWAY_PORT=8080
export DATABASE_URL="postgres://idk:idk@localhost:5432/idk_gateway"
export JWT_SECRET="$IDK_JWT_SECRET"
export GUESTBOOK_URL="http://localhost:3001"
export MESSENGER_URL="http://localhost:3002"
# Leave as localhost for local-only. Override for cross-network — see below.
export NODE_URL="https://localhost:8443"
node dist/index.js
```

Expect: `Gateway listening at http://0.0.0.0:8080` followed by `Node hash domain: <hash>.idknet`.

## 6. Open the admin UI

Visit https://localhost:8444/admin/ and create the owner password. Click through the certificate warning; the node made the certificate itself. You're in.

## Environment variables

Most are optional with sensible defaults. The full set the gateway reads:

| Variable | Default | Purpose |
| --- | --- | --- |
| `GATEWAY_PORT` | `8080` | HTTP port for the home network and legacy v2 peers. |
| `GATEWAY_HTTPS_PORT` | `8443` | HTTPS port for inter-node peer traffic (pinned to each friend's node CA). |
| `GATEWAY_ADMIN_HTTPS_PORT` | `8444` | HTTPS port for the admin UI and the owner API. Keep it **un-forwarded** on your router, so the admin surface stays on your home network. |
| `GATEWAY_HTTPS_ENABLED` | `true` | Set to `false` to skip both HTTPS listeners (e.g., terminating TLS at a reverse proxy). |
| `DATABASE_URL` | `postgres://idk:idk@localhost:5432/idk_gateway` | Gateway DB. |
| `JWT_SECRET` | dev placeholder (32+ chars required) | Signs session tokens. **Must match the guestbook's and the messenger's `JWT_SECRET`.** |
| `ENCRYPTION_SECRET` | falls back to `JWT_SECRET` | Encrypts the node's private key at rest. Set separately for stronger isolation. |
| `NODE_URL` | `https://localhost:$GATEWAY_HTTPS_PORT` | Public URL seeded into the contact card on first boot. Can be overridden later from Settings. |
| `GUESTBOOK_URL` | `http://localhost:3001` | Where the gateway proxies guestbook traffic. |
| `MESSENGER_URL` | `http://localhost:3002` | Where the gateway proxies messenger traffic. |
| `INTERNAL_CIDRS` | `10.10.0.0/24` | CIDRs allowed to call `/internal/*` endpoints. Loopback (`127.0.0.0/8`) is always allowed regardless of this setting, so leaving the default is fine when everything's on localhost. |

The guestbook reads `GUESTBOOK_PORT`, `DATABASE_URL`, and `JWT_SECRET`. The messenger reads `MESSENGER_PORT` (default 3002), `DATABASE_URL`, `JWT_SECRET`, `GATEWAY_IP` (default `10.10.0.10`), and `GATEWAY_URL` (default `http://gateway:8080`).

The gateway adds the guestbook and messenger rows to its services table on the first boot. It keeps a row that exists, so a later change to `GUESTBOOK_URL` or `MESSENGER_URL` counts only after you change the row's upstream (`PUT /services/<name>`, see [Service registry](../gateway/server/src/services/README.md "service-registry")).

## Cross-network

The Docker-specific concern is the build/run; the *networking* steps (port forwarding, public endpoint detection, contact card exchange, peering) work the same way regardless of how the node is running. Once you have a node running locally:

1. Set `NODE_URL` to your public HTTPS URL before starting the gateway — e.g., `export NODE_URL="https://<your-public-ip>:8443"`. You can also change this later from the admin Settings page (the DB value wins over the env var after first boot).
2. Forward your router's external port 8443 to the host machine's `GATEWAY_HTTPS_PORT`. This is the peer-to-peer port. Do NOT forward `GATEWAY_ADMIN_HTTPS_PORT` (8444); the admin surface stays on your home network. `GATEWAY_PORT` (8080) is optional and only needed for legacy v2 peers; most admins should leave it closed too.
3. From step 5 onward, follow [CROSS_NETWORK_SETUP.md](CROSS_NETWORK_SETUP.md) — the steps for finding your public IP, setting up port forwarding, exchanging contact cards, and testing with a peer are platform-agnostic.

CoreDNS is **not** required for cross-network operation. Peers route via endpoints stored in each other's contact cards, not DNS.

## Troubleshooting

### `npm install` fails on `argon2`

Most common bare-metal blocker. The `argon2` npm package is a native Node addon wrapping the reference C implementation of the [Argon2](https://en.wikipedia.org/wiki/Argon2) password hashing algorithm (used to hash the admin owner password). It ships prebuilt binaries for common platform/Node/libc combinations and falls back to compiling from source via `node-gyp` when no prebuilt matches.

The compile fallback needs:

- a C/C++ compiler (`gcc` or `clang`)
- `make`
- `python3` (for node-gyp's build scripts)

Setups that frequently fall into the compile path:

- **Alpine / musl-libc** — prebuilts target glibc.
- **NixOS** — non-standard dynamic linker paths. `nix-shell -p gcc gnumake python3 nodejs_22` before `npm install` usually unblocks it.
- **Uncommon ARM variants** or very new Node versions.

If the install fails, the full `node-gyp` error usually points at the specific missing tool.

### `Failed to start gateway: ... migrate` / permission denied

The `idk` user can connect but can't create tables. Re-run the `CREATE DATABASE ... OWNER idk` step, or grant explicitly:

```sql
GRANT ALL ON SCHEMA public TO idk;
```

### Postgres connection refused

Confirm `pg_isready -h localhost` succeeds and that the `idk` user can log in:

```bash
psql -U idk -d idk_gateway -h localhost
```

If you're on a fresh Postgres install, check `pg_hba.conf` allows password auth for `localhost`.

### Guestbook posts fail with 502 from the gateway

`GUESTBOOK_URL` doesn't match where the guestbook is actually listening, or the guestbook process isn't running. Confirm Terminal A is still up and that `curl http://localhost:3001/` responds.
