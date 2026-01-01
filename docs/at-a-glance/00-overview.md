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
- Setup detects CGNAT and warns you if detected

## Core Concepts

| Concept            | What It Is                                   | Why It Matters                               |
| ------------------ | -------------------------------------------- | -------------------------------------------- |
| **Node**           | Your personal server (Raspberry Pi-scale)    | Hosts your services at home                  |
| **Identity**       | Ed25519 key pair + nickname                  | Proves who you are cryptographically         |
| **Trust Store**    | List of peers you trust                      | Controls who can access your services        |
| **Gateway**        | Reverse proxy with auth                      | Single entry point, validates all requests   |
| **Contact Card**   | QR code with your identity                   | Share to add friends (QR scan or copy/paste) |
| **Share Tracking** | Metadata about when/how you shared your card | Correlate peer requests to share events      |

## How It Works (One Sentence Each)

1. **Setup**: Plug in device, connect via mDNS or ad-hoc WiFi, create account, get your identity key pair
2. **Add Friends**: Exchange contact cards via QR scan or copy/paste (with share tracking for provenance)
3. **Access Control**: Your gateway only lets trusted peers reach your services
4. **Stay Connected**: Gossip protocol + exponential backoff + optional email keeps everyone's IP addresses updated

## Inside a Node

```
┌─────────────────────────────────────────────────────────────┐
│                         YOUR NODE                           │
│                                                             │
│  ┌────────────────────────────────────────────────────────┐ │
│  │                    GATEWAY (:8080)                     │ │
│  │  • Receives all incoming requests                      │ │
│  │  • Validates signatures against Trust Store            │ │
│  │  • Issues JWTs for authorized requests                 │ │
│  │  • Routes to internal services                         │ │
│  └──────────────┬────────────────────────────┬────────────┘ │
│                 │                            │              │
│     ┌───────────▼──────────┐     ┌──────────▼───────────┐   │
│     │   Identity Service   │     │    Your Services     │   │
│     │  • Key management    │     │  ┌─────────────────┐ │   │
│     │  • Trust store       │     │  │   Guestbook     │ │   │
│     │  • Contact cards     │     │  │   Files         │ │   │
│     └──────────────────────┘     │  │   Social        │ │   │
│                                  │  │   ...           │ │   │
│     ┌──────────────────────┐     │  └─────────────────┘ │   │
│     │   Management UI      │     └──────────────────────┘   │
│     │  • Web dashboard     │                                │
│     │  • Peer management   │     ┌──────────────────────┐   │
│     │  • Service config    │     │      PostgreSQL      │   │
│     └──────────────────────┘     └──────────────────────┘   │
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
- **Discovery**: mDNS (local), UPnP (port forwarding), Dynamic DNS (optional fallback)
- **TLS**: Self-signed with TOFU (Trust On First Use)
