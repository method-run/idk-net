# IDK-Net: At a Glance

A private, peer-to-peer internet where only trusted friends can access your services.

## The Big Picture

```
    ┌────────────────────────────────────────────────────────────────┐
    │                        THE INTERNET                            │
    │                                                                │
    │   ┌─────────────────────┐         ┌─────────────────────┐      │
    │   │     ALICE'S NODE    │         │      BOB'S NODE     │      │
    │   │                     │  HTTPS  │                     │      │
    │   │  ┌───────────────┐  │◄───────►│  ┌───────────────┐  │      │
    │   │  │    Gateway    │  │ signed  │  │    Gateway    │  │      │
    │   │  │  (port 8080)  │  │requests │  │  (port 8080)  │  │      │
    │   │  └───────┬───────┘  │         │  └───────┬───────┘  │      │
    │   │          │          │         │          │          │      │
    │   │    ┌─────┴─────┐    │         │    ┌─────┴─────┐    │      │
    │   │    ▼     ▼     ▼    │         │    ▼     ▼     ▼    │      │
    │   │ ┌───┐ ┌───┐ ┌───┐   │         │ ┌───┐ ┌───┐ ┌───┐   │      │
    │   │ │Svc│ │Svc│ │Svc│   │         │ │Svc│ │Svc│ │Svc│   │      │
    │   │ └───┘ └───┘ └───┘   │         │ └───┘ └───┘ └───┘   │      │
    │   │                     │         │                     │      │
    │   │  [Trust Store]      │         │  [Trust Store]      │      │
    │   │   - Bob ✓           │         │   - Alice ✓         │      │
    │   │   - Carol ✓         │         │   - Carol ✓         │      │
    │   └─────────────────────┘         └─────────────────────┘      │
    │                                                                │
    └────────────────────────────────────────────────────────────────┘
```

## Requirements

- Internet connection with a **public IP address** (can be dynamic)
- Connections behind carrier-grade NAT (CGNAT) won't work for remote access
- Docker and Docker Compose installed

## Core Concepts

| Concept            | What It Is                                   | Why It Matters                               |
| ------------------ | -------------------------------------------- | -------------------------------------------- |
| **Node**           | Your personal server (Raspberry Pi-scale)    | Hosts your services at home                  |
| **Identity**       | Ed25519 key pair + nickname                  | Proves who you are cryptographically         |
| **Trust Store**    | List of peers you trust                      | Controls who can access your services        |
| **Gateway**        | Reverse proxy with auth                      | Single entry point, validates all requests   |
| **Contact Card**   | JSON with your identity + endpoints          | Share to add friends (QR scan or copy/paste) |

## How It Works (One Sentence Each)

1. **Setup**: Run `docker compose up`, open the admin UI, create your owner password
2. **Add Friends**: Exchange contact cards via QR scan or copy/paste in the admin UI
3. **Access Control**: Your gateway only lets trusted peers reach your services
4. **Stay Connected**: Update your public endpoint in settings when your IP changes

## Inside a Node

```
┌─────────────────────────────────────────────────────────────┐
│                         YOUR NODE                           │
│                                                             │
│  ┌────────────────────────────────────────────────────────┐ │
│  │                    GATEWAY (:8080)                     │ │
│  │  • Receives all incoming requests                      │ │
│  │  • Validates signatures against Trust Store            │ │
│  │  • Injects peer identity headers for services         │ │
│  │  • Routes to internal services                         │ │
│  └──────────────┬────────────────────────────┬────────────┘ │
│                 │                            │              │
│     ┌───────────▼──────────┐     ┌──────────▼───────────┐   │
│     │   Admin Dashboard    │     │      Services        │   │
│     │  • Peer management   │     │  ┌─────────────────┐ │   │
│     │  • Settings          │     │  │   Guestbook     │ │   │
│     │  • Contact card      │     │  │   (more later)  │ │   │
│     └──────────────────────┘     │  └─────────────────┘ │   │
│                                  └──────────────────────┘   │
│     Gateway includes:                                       │
│     • Identity (key management, contact cards)              │
│     • Trust store (peer lifecycle)    ┌──────────────────┐  │
│     • Proxy (signing, verification)   │    PostgreSQL    │  │
│                                       └──────────────────┘  │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

## Key Flows

| Flow                           | See Document                                 |
| ------------------------------ | -------------------------------------------- |
| How peers find each other      | [01-discovery.md](01-discovery.md)           |
| How requests are authenticated | [02-authentication.md](02-authentication.md) |
| How requests reach services    | [03-routing.md](03-routing.md)               |

## Technology Stack

- **Runtime**: Node.js + TypeScript
- **Framework**: Fastify (backend), React (frontend)
- **Database**: PostgreSQL
- **Crypto**: Ed25519 key pairs, SHA-256 body hashing
- **Deployment**: Docker Compose
- **Networking**: Manual endpoint configuration, optional STUN-based IP detection
