# IDK-Net MVP: Epic Breakdown

**Created:** 2025-01-01
**Source:** `docs/plans/2025-12-31-idk-net-design.md`

---

## Philosophy

This breakdown follows the principles established in the session handoff:

1. **Achievable chunks with demo-ability** - Each epic ends with something you can show
2. **Test-driven development** - Stories are written to be testable
3. **De-risk early** - Validate assumptions before building on them
4. **Incremental environments** - Localhost first, then LAN, then cross-network
5. **Modular services** - Loosely coupled components with explicit dependencies

---

## Service Architecture

IDK-Net is composed of these deployable services and shared libraries:

### Services (Deployable Units)

| Service            | Description                                                 | Epics        |
| ------------------ | ----------------------------------------------------------- | ------------ |
| `identity-service` | Node identity, trust store, peer management, gossip, backup | 2, 4, 10, 13 |
| `auth-gateway`     | Reverse proxy, signature verification, JWT generation       | 5, 12        |
| `guestbook`        | Hello-world demo service                                    | 6            |
| `management-ui`    | React web frontend, PWA, setup wizard                       | 7, 11, 12    |
| `network-service`  | mDNS, UPnP, public IP detection                             | 9            |

### Shared Libraries

| Library                | Description                                  | Epics |
| ---------------------- | -------------------------------------------- | ----- |
| `@idk-net/crypto`      | Ed25519 signing, verification, encryption    | 3     |
| `@idk-net/peer-client` | HTTP client for signed peer-to-peer requests | 8     |
| `@idk-net/types`       | Shared TypeScript types and interfaces       | 1     |

### Service Dependency Graph

```
                    ┌──────────────────┐
                    │  management-ui   │
                    └────────┬─────────┘
                             │ uses APIs
            ┌────────────────┼────────────────┐
            ▼                ▼                ▼
    ┌───────────────┐ ┌─────────────┐ ┌───────────────┐
    │ auth-gateway  │ │  guestbook  │ │network-service│
    └───────┬───────┘ └──────┬──────┘ └───────┬───────┘
            │                │                │
            │ verifies       │ validates      │ updates
            │ signatures     │ message sigs   │ endpoints
            ▼                ▼                ▼
    ┌───────────────────────────────────────────────┐
    │              identity-service                 │
    │  (identity, trust store, gossip, backup)      │
    └───────────────────────────────────────────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │  @idk-net/crypto │
                    └──────────────────┘
```

---

## Epic Map

```
Phase 1: Core Primitives (Localhost)
├── Epic 1: Project Foundation
├── Epic 2: Identity System
├── Epic 3: Request Signing & Verification
└── Epic 4: Trust Store

Phase 2: Gateway & Access Control (Localhost)
├── Epic 5: Auth Gateway
└── Epic 6: Guestbook Service

Phase 3: User Interface (Localhost)
└── Epic 7: Management UI

Phase 4: Multi-Node Communication (LAN → WAN)
├── Epic 8: Peer-to-Peer Requests
├── Epic 9: Network Connectivity
└── Epic 10: Gossip Protocol

Phase 5: Full Experience
├── Epic 11: Mobile PWA
├── Epic 12: First-Boot Setup
└── Epic 13: Backup & Restore
```

---

## Dependency Graph

```
[1: Project Foundation]
         │
         ▼
[2: Identity System]
         │
         ▼
[3: Request Signing] ──────┐
         │                 │
         ▼                 ▼
[4: Trust Store]    [6: Guestbook]
         │                 │
         ▼                 │
[5: Auth Gateway] ◄────────┘
         │
         ▼
[7: Management UI]
         │
         ▼
[8: Peer-to-Peer Requests]
         │
    ┌────┴────┐
    ▼         ▼
[9: Network] [10: Gossip]
    │         │
    └────┬────┘
         ▼
[11: PWA] ←── [12: First-Boot]
         │
         ▼
[13: Backup & Restore]
```

---

## Milestone Alignment

| Milestone | Demo Moment                        | Epics Required |
| --------- | ---------------------------------- | -------------- |
| M1        | "I can generate an identity"       | 1, 2           |
| M2        | "I can sign and verify a request"  | 1, 2, 3        |
| M3        | "Gateway blocks unsigned requests" | 1-5            |
| M4        | "Two nodes can talk to each other" | 1-8            |

---

## Environment Progression

| Phase | Environment                   | What It Proves                   |
| ----- | ----------------------------- | -------------------------------- |
| 1-3   | Localhost (two processes)     | Crypto, gateway logic, UI basics |
| 4     | Mac + Raspberry Pi (same LAN) | Real mDNS, local routing         |
| 4+    | Two separate networks         | Public IP connectivity           |

---

## Epic Index

| #   | Epic                  | Service(s)                       | Est. Complexity | Key Risk                |
| --- | --------------------- | -------------------------------- | --------------- | ----------------------- |
| 1   | Project Foundation    | `@idk-net/types`, infrastructure | Low             | None                    |
| 2   | Identity System       | `identity-service`               | Low             | Crypto library choice   |
| 3   | Request Signing       | `@idk-net/crypto`                | Medium          | Signature format design |
| 4   | Trust Store           | `identity-service`               | Medium          | Schema flexibility      |
| 5   | Auth Gateway          | `auth-gateway`                   | High            | Proxy complexity        |
| 6   | Guestbook Service     | `guestbook`                      | Low             | None (hello world)      |
| 7   | Management UI         | `management-ui`                  | Medium          | UX design               |
| 8   | Peer-to-Peer Requests | `@idk-net/peer-client`           | High            | Full flow integration   |
| 9   | Network Connectivity  | `network-service`                | High            | External dependencies   |
| 10  | Gossip Protocol       | `identity-service`               | Medium          | Distributed state       |
| 11  | Mobile PWA            | `management-ui`                  | Medium          | Camera API limitations  |
| 12  | First-Boot Setup      | `management-ui`, `auth-gateway`  | Medium          | Hardware quirks         |
| 13  | Backup & Restore      | `identity-service`               | Low             | Encryption UX           |

---

## Reading the Epic Documents

Each epic document contains:

- **Description** - What this epic accomplishes
- **Demo** - What you can show when it's done
- **Services** - Which service(s) this epic implements or extends
- **Dependencies** - Specific services and APIs required (not just epic numbers)
- **Stories** - Individual deliverable chunks of work
- **Acceptance Criteria** - How you know the epic is done
- **Technical Notes** - Implementation considerations
- **Open Questions** - Decisions to be made during implementation

### Dependency Format

Dependencies are expressed as:

- **Service dependencies**: `identity-service` (the whole service must exist)
- **API dependencies**: `identity-service.getPeerByPublicKey()` (specific function required)
- **Library dependencies**: `@idk-net/crypto` (shared library required)

This makes it clear exactly what's needed before starting an epic, enabling flexible reordering when priorities change.
