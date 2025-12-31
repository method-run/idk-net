# IDK-Net Design Document

**Date:** 2025-12-31
**Status:** Draft
**Scope:** MVP - Identity Foundation + Guestbook Hello World

---

## Overview

IDK-Net is a self-hosted personal internet platform running on low-cost hardware (Raspberry Pi-scale devices). It enables users to run federated services (social media, file sharing, backups) accessible only to trusted peers through a cryptographic identity and trust system.

### Goals

- Enable non-technical users to run their own social infrastructure
- Privacy-first: only trusted peers can access your services
- Plug-and-play setup via phone companion app
- No dependency on centralized systems
- Low-cost, open-source hardware

### MVP Scope

The MVP focuses on proving the core identity and networking concepts:

1. **Identity Service** - Cryptographic identity management and trust store
2. **Auth Gateway** - Reverse proxy with peer authentication
3. **Guestbook Service** - Simple "hello world" to prove authenticated data exchange
4. **Management UI** - Web interface for configuration and peer management
5. **Phone PWA** - Companion app for setup and identity sharing

---

## System Architecture

### Container Layout (Docker Compose)

```
├── gateway (Node.js/Fastify)
│   ├── Reverse proxy + auth
│   ├── Reads service configs from /config/services/
│   └── Exposes port 8080 (main entry point)
│
├── identity-service (Node.js/Fastify)
│   ├── Key management, trust store API
│   └── Internal only (accessed via gateway)
│
├── management-ui (Node.js serving React build)
│   └── Internal only (accessed via gateway)
│
├── guestbook (Node.js/Fastify)
│   └── Internal only (accessed via gateway)
│
├── postgres (PostgreSQL 15+)
│   ├── Shared by: identity, guestbook, gateway
│   └── Volume: ./data/postgres
│
└── [future: third-party services]
    └── Each with own DB container if needed
```

### Technology Stack

- **Backend:** TypeScript + Fastify (Node.js)
- **Frontend:** TypeScript + React + Vite
- **Database:** PostgreSQL (shared for core services, separate for third-party)
- **Containerization:** Docker Compose
- **Gateway:** Custom Node.js reverse proxy (full control over auth logic)

### Service Configuration

Each service has a config file at `/config/services/<service>/config.yaml`:

```yaml
name: guestbook
display_name: Guestbook
description: Leave signed messages for the server owner
icon: guestbook.svg
category: social

routing:
  path_prefix: /guestbook
  internal_url: http://guestbook:3000
  auth_required: true
  public_endpoints:
    - GET /guestbook/health

docker:
  image: idk-net/guestbook:latest
  environment:
    DATABASE_URL: postgres://...
  depends_on:
    - postgres
```

### Volumes

- `./data/postgres` - Database persistence
- `./config/` - Service configurations
- `./data/keys/` - Encrypted private key storage (or in DB)

### Networking

- Internal Docker network for service-to-service communication
- Only gateway exposes external port (8080)
- Services reference each other by container name (e.g., `http://guestbook:3000`)

---

## Identity & Trust System

### Node Identity

Each node generates an Ed25519 key pair on first boot. The identity consists of:

- **Nickname** - Human-readable name (e.g., `alice.home`)
- **Public Key** - `ed25519:ABC123...` for cryptographic verification
- **Endpoints** - Array of connection methods: public IP, local mDNS name, optional domain

### Contact Card Format

JSON structure encoded in QR codes for peer exchange:

```json
{
  "version": 1,
  "nickname": "alice.home",
  "public_key": "ed25519:ABC123...",
  "endpoints": ["203.0.113.45:8080", "alice-server.local"]
}
```

> **Future consideration:** Add W3C DID format (`did:key`) support for interoperability.

### Trust Store Schema

Each trusted peer record contains:

| Field | Type | Description |
|-------|------|-------------|
| nickname | string | Human-readable name |
| public_key | string | Ed25519 public key |
| endpoints | string[] | Known connection methods |
| access_policy | enum | `allow_all` or `allow_specific` |
| service_exceptions | string[] | Services to block (if allow_all) or allow (if allow_specific) |
| allow_sharing | boolean | Consent to share updates via gossip |
| added_at | timestamp | When peer was added |
| last_seen | timestamp | Last successful connection |
| notes | string | User-provided notes |

### Adding a Peer (Friend Request Flow)

1. Alice and Bob meet IRL, scan each other's QR codes
2. Alice's phone PWA sends Bob's contact info to Alice's server
3. Alice's server stores Bob as pending (or auto-accepts based on settings)
4. Alice configures Bob's service permissions via Management UI
5. When Bob's server makes a request, Alice's gateway validates Bob's signature against stored public key

### Service-Level Permissions

The trust store supports flexible per-peer permissions:

**"Allow all except..."** (access_policy: `allow_all`)
- Peer can access all services except those in service_exceptions
- Example: Mom sees everything but music files

**"Allow only..."** (access_policy: `allow_specific`)
- Peer can only access services listed in service_exceptions
- Example: Alice only gets file storage

UI presents this as radio buttons with a checklist, abstracting the underlying model.

---

## Authentication Flow

### Peer-to-Peer Request Authentication

1. Bob's server makes HTTPS request to Alice's server
2. Request includes signed header: `X-IDK-Signature: <timestamp>:<signature>`
   - Signature = Bob's private key signs `<timestamp>:<request-method>:<request-path>`
3. Alice's Auth Gateway intercepts request:
   - Extracts public key from signature
   - Looks up peer in trust store by public key
   - Verifies signature is valid and timestamp is recent (prevents replay)
   - Checks if peer has access to requested service
4. If authorized: Gateway issues short-lived JWT with peer identity and permissions, forwards request to backend service
5. Backend service validates JWT (trusts gateway), processes request

### JWT Payload

```json
{
  "peer": "bob.home",
  "public_key": "ed25519:XYZ...",
  "services": {
    "guestbook": true,
    "files": false
  },
  "exp": 1704067200
}
```

### Local Owner Access

- Owner accesses Management UI from local network or via authenticated session
- Initial setup creates owner credentials (separate from peer identity)
- Owner auth uses standard session/JWT, not peer signatures

### Public Endpoints

- Some endpoints are public (e.g., `/identity` for sharing contact info)
- Gateway config marks these as `auth: false`

### Integration with Third-Party Services

The gateway acts as a gatekeeper only - it controls who can reach which service. Once a peer reaches a service (like Mastodon), the service manages its own internal permissions:

- Gateway: "Can Alice reach Mastodon?" (yes/no based on trust store)
- Mastodon: "What can Alice do within Mastodon?" (Mastodon's own user/role system)

These layers are independent. A Mastodon admin can still ban a user who is trusted at the gateway level.

---

## Guestbook Service (Hello World)

### Purpose

Prove that peer-to-peer authenticated data exchange works. A simple service where trusted peers can leave signed messages on your guestbook.

### Data Model

```
GuestbookEntry {
  id: UUID
  peer_nickname: string      // "bob.home"
  peer_public_key: string    // "ed25519:XYZ..."
  message: string            // The actual message text
  signature: string          // Peer's signature of the message
  created_at: timestamp
}
```

### API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /guestbook/entries | Required | Submit a signed message |
| GET | /guestbook/entries | Required | List all entries |
| GET | /guestbook/health | Public | Health check |

### Flow (Bob writes in Alice's guestbook)

1. Bob's Management UI has "Write in peer's guestbook" feature
2. Bob types message, his server signs it with his private key
3. Bob's server POSTs to Alice's `/guestbook/entries`
4. Alice's gateway validates Bob is trusted and has guestbook access
5. Guestbook service verifies signature, stores entry
6. Alice sees Bob's message in her guestbook UI

---

## Management UI & Phone PWA

### Management UI (React SPA)

Runs as its own container, served by the gateway. Accessible at `/` or `/admin`.

**Main sections:**

| Section | Purpose |
|---------|---------|
| Dashboard | Node status, online/offline, public IP, connected peers count |
| Identity | View/copy contact card, display QR code, regenerate keys |
| Peers | List trusted peers, add new peer, edit permissions, remove peers |
| Services | List services, enable/disable, view status/logs, configure |
| Guestbook | View entries, write to peers' guestbooks |
| Settings | Owner password, network settings, email notifications, backup/restore |

### Phone PWA

Same React app, responsive design, installable as PWA via browser.

**PWA-specific storage (IndexedDB):**
- Your node's contact card (for quick QR sharing when offline)
- Cached UI state

**PWA-specific features:**
- QR code scanner (via camera API) for adding peers
- QR code display for sharing your identity
- Local network discovery (tries `idk-net.local` when on home WiFi)

**Owner Authentication:**
- First boot: create owner username/password
- Standard session-based auth for Management UI access
- Future: passkey/WebAuthn support

> **Future consideration:** Native app wrapper for advanced features (push notifications, NFC sharing) if PWA limitations become problematic.

---

## Onboarding & Setup Flow

### First Boot (Ethernet - Primary)

1. User plugs device into router via Ethernet, powers on
2. Device boots, gets IP via DHCP
3. Device broadcasts mDNS as `idk-net.local`
4. User opens phone browser, navigates to `http://idk-net.local:8080`
5. Setup wizard:
   - Create owner username/password
   - Set node nickname (e.g., `alice.home`)
   - System generates Ed25519 key pair
   - Attempt UPnP port forwarding (show success/failure + manual instructions)
   - Optional: configure email for IP change notifications
6. Setup complete, redirect to Management UI dashboard
7. Prompt to install PWA

### Fallback (Ad-hoc WiFi)

If device can't connect via Ethernet:

1. Device boots, creates WiFi network `IDK-NET-XXXX` (random suffix)
2. User connects phone to that WiFi
3. User navigates to `http://192.168.4.1:8080`
4. Setup wizard includes: enter home WiFi credentials
5. Device switches to home WiFi, user reconnects
6. Continue with normal setup flow

### Technology Primer

**mDNS (Multicast DNS):**
- Device broadcasts "I'm `idk-net.local`" on local network
- No external DNS server needed
- Works only on same network (WiFi/router)
- Built into most OSes (Apple's "Bonjour", Linux's "Avahi")

**UPnP (Universal Plug and Play):**
- Device asks router to automatically forward port 8080
- No manual router configuration needed
- Most consumer routers support it (often enabled by default)
- Fallback: manual port forwarding instructions if UPnP fails

---

## Network & Connectivity

### Incoming Connections (Peers to Your Server)

**UPnP (automatic):**
- On startup and periodically, gateway attempts UPnP port forwarding for port 8080
- If successful, peers can connect directly via public IP

**Manual port forwarding (fallback):**
- If UPnP fails, Management UI shows:
  - Your local IP and port
  - Instructions for common routers
  - Connection test button to verify

### Public IP Detection

- On startup and every 10 minutes, query external service (e.g., `api.ipify.org`)
- Store in database, compare to previous
- If changed: update contact card, send notifications

### Connection Methods (priority order)

1. Public IP + port (for remote access)
2. mDNS `idk-net.local` (for local network access)
3. Manual IP entry (last resort)

### Outgoing Connections (Your Server to Peers)

- Try peer's endpoints in order
- Cache which endpoint works for faster future connections
- Handle failures gracefully (peer offline, IP changed)

### TLS/HTTPS

- Self-signed certificate generated on first boot
- Management UI warns about self-signed cert on first visit
- Future: optional Let's Encrypt integration if user has domain

---

## Gossip Protocol for IP Updates

### Purpose

When a server's IP changes, peers need to learn the new address. Direct notification handles online peers; gossip helps peers who were offline.

### Peer Consent Setting

Each peer in trust store has: `allow_sharing: boolean`
- If true: you can share their signed updates with other peers who ask
- If false: only store updates locally, never share
- Default: true

### IP Update Propagation

1. Alice's IP changes
2. Alice's server:
   - Updates local contact card
   - Sends email notification to Alice (if configured)
   - Sends signed update to all trusted peers:
     ```json
     {
       "type": "ip_update",
       "nickname": "alice.home",
       "new_endpoints": ["203.0.113.99:8080", "alice-server.local"],
       "timestamp": 1704067200,
       "signature": "ed25519:..."
     }
     ```
3. Receiving peers verify signature, update trust store

### Retry with Exponential Backoff

For peers unreachable during direct push:
- Retry after 1 min, 5 min, 15 min, 1 hour, 4 hours, etc.
- Cap at daily retries
- Stop once peer acknowledges or fetches via gossip

### Missed Update Recovery (Gossip)

1. Carol comes online, tries to reach Alice at old IP, fails
2. Carol queries trusted peers: `GET /peer-updates/{alice-public-key}`
3. Bob receives query:
   - Checks: "Do I know this public key?" → Yes, Alice
   - Checks: "Did Alice consent to sharing?" → `allow_sharing: true`
   - Returns Alice's signed update
4. Carol verifies Alice's signature, updates trust store

### Gossip Query Endpoint

```
GET /peer-updates/{public-key}

Response (if known and sharing allowed):
{
  "nickname": "alice.home",
  "endpoints": ["203.0.113.99:8080"],
  "timestamp": 1704067200,
  "signature": "ed25519:..."
}

Response (if unknown or sharing not allowed):
404 Not Found
```

### Privacy Trade-off

Bob learns Carol knows Alice. Acceptable since they're all in mutual trust relationships - you only query peers you trust about peers you trust.

---

## Backup & Restore

### What Gets Backed Up

- Node identity (nickname, key pair - encrypted)
- Trust store (all peers, public keys, endpoints, permissions, sharing consent)
- Owner credentials (hashed)

### What Does NOT Get Backed Up (MVP)

- Guestbook entries (nice to have later)
- Service-specific data (each service handles its own)
- Logs

### Export Format

```json
{
  "version": 1,
  "exported_at": "2025-12-31T12:00:00Z",
  "identity": {
    "nickname": "alice.home",
    "public_key": "ed25519:ABC...",
    "private_key_encrypted": "..."
  },
  "trust_store": [
    {
      "nickname": "bob.home",
      "public_key": "ed25519:XYZ...",
      "endpoints": ["..."],
      "access_policy": "allow_all",
      "service_exceptions": [],
      "allow_sharing": true
    }
  ],
  "owner": {
    "username": "alice",
    "password_hash": "..."
  }
}
```

### Export Process

- Requires owner password
- File is encrypted with user-provided passphrase

### Restore Process

- Upload backup file, enter passphrase
- Overwrites current identity/trust (with confirmation warning)

### Development Use

- Snapshot known states for reproducible tests
- Debug trust issues by inspecting exported data
- Share test fixtures between developers

---

## Future Considerations

Items explicitly out of MVP scope:

| Feature | Description |
|---------|-------------|
| DID format | Add W3C DID (`did:key`) as alternative identity format |
| Let's Encrypt | Automatic TLS certs for users with domain names |
| Third-party services | Mastodon, Peertube, Syncthing, Pixelfed behind auth gateway |
| Multiple devices | Link phone and laptop to same identity |
| Friend-of-a-friend | Petname chains like `alice.bob.carol` |
| Offline contact exchange | NFC, Bluetooth for exchanging contact cards |
| Native mobile app | Wrapper for push notifications, NFC if PWA limits become problematic |

---

## Summary

The MVP delivers:

1. **Cryptographic identity** - Ed25519 key pairs, QR-based contact sharing
2. **Trust-based access control** - Per-peer, per-service permissions
3. **Authenticated data exchange** - Guestbook proves the full flow works
4. **Resilient networking** - UPnP, mDNS, gossip protocol for IP updates
5. **User-friendly management** - React UI + PWA for phone
6. **Plug-and-play setup** - Ethernet primary, ad-hoc WiFi fallback
7. **Backup/restore** - Protect identity and trust data

This foundation enables future expansion to full federated services while keeping the privacy-first, decentralized principles intact.
