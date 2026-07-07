# idk-net

A decentralized peer-to-peer network where each person runs their own node. Nodes communicate directly — no central servers, no accounts on someone else's platform.

Each node runs a **gateway** (handles identity, trust, and routing) and one or more **services** (apps that peers can interact with). Currently ships with a **guestbook** service.

## Quick Start (Local)

```bash
git clone https://codeberg.org/pixelbandito/idk-net.git
cd idk-net
cp .env.example .env

# Set a strong session secret — the node refuses to start without one:
echo "IDK_JWT_SECRET=$(openssl rand -hex 32)" >> .env

docker compose build
docker compose up -d
```

Open http://localhost:8080/admin/ and create your owner password.

Can't or don't want to use Docker? See **[docs/NON_DOCKER_SETUP.md](docs/NON_DOCKER_SETUP.md)** for running the node directly on the host. Slower path, expects familiarity with Node.js and PostgreSQL.

## Cross-Network Setup

Want to connect two nodes on different home networks? See **[docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md)** for a step-by-step guide you can follow with a friend.

## Architecture

Each node is a Docker Compose stack:

- **Gateway** — Fastify server handling identity (Ed25519 keypair), peer trust store, request signing/verification, and routing
- **Services** — Independent apps (currently: guestbook) that peers access through the gateway
- **CoreDNS** — Resolves `.idknet` hostnames within the Docker network
- **PostgreSQL** — Separate databases for gateway and each service

Peers authenticate via Ed25519 request signatures. No passwords are exchanged between nodes — trust is established by exchanging **contact cards** (JSON containing public key and endpoint).

For detailed architecture docs, see [docs/at-a-glance/](docs/at-a-glance/).

## Project Structure

```
gateway/
  server/    # Gateway API (Fastify + TypeScript)
  client/    # Admin dashboard (React + TanStack Router)
services/
  guestbook/
    server/  # Guestbook API (Fastify + TypeScript)
    client/  # Guestbook UI (React + TanStack Router)
docs/        # Architecture docs, design specs, plans
dns/         # CoreDNS config for .idknet resolution
```

## Tech Stack

- TypeScript, Fastify, React 19, TanStack Router
- PostgreSQL + Drizzle ORM
- Ed25519 cryptography (@noble/ed25519)
- Docker Compose, CoreDNS
- Vitest for testing

## Status

Active development. Core peer-to-peer communication works. See [HANDOFF.md](HANDOFF.md) for current implementation status.
