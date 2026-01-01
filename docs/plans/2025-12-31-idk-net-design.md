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

### Requirements

**Network requirements for remote access:**

- Internet connection with a **public IP address** (can be dynamic, but must be routable)
- Connections behind carrier-grade NAT (CGNAT) will **not work** for remote access
- Users can still use the system on local network only if they lack a public IP

**How to check:** Compare your router's WAN IP to what external services report (e.g., whatismyip.com). If they differ, you're behind CGNAT.

> **Future consideration:** Peer-assisted relay could enable CGNAT users to participate via friends with public IPs.

---

## System Architecture

### Container Layout (Docker Compose)

```
├── gateway (Node.js/Fastify)
│   ├── Reverse proxy + auth
│   ├── Reads service configs from /config/services/
│   └── Exposes configurable port (default 8080, main entry point)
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
- Only gateway exposes external port (configurable, default 8080)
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
  "endpoints": ["203.0.113.45:8080", "alice-server.local"],
  "email": "alice@example.com",
  "tls_fingerprint": "sha256:DEADBEEF...",
  "share_id": "a1b2c3d4"
}
```

Optional fields:
- `email` - for out-of-band notifications when automated discovery fails
- `tls_fingerprint` - for verifying TLS cert matches expected value (TOFU)
- `share_id` - identifies which share instance this card came from (see Share Tracking)

> **Future consideration:** Add W3C DID format (`did:key`) support for interoperability.

### Share Tracking

When sharing your contact card, the system generates a unique `share_id` and stores metadata about the share. This helps you correlate incoming peer requests with when/how you shared your card.

**Share record schema:**

| Field | Type | Description |
|-------|------|-------------|
| share_id | string | Unique identifier included in contact card |
| created_at | timestamp | When this share was created |
| note | string? | User-provided context (e.g., "Bob from coffee shop") |
| status | enum | `pending`, `accepted`, `rejected`, `revoked` |
| expires_at | timestamp? | Optional expiration for time-limited shares |
| one_time | boolean | If true, reject if share_id used more than once |

**Sharing flow:**

1. User clicks "Share Contact Card" in Management UI
2. Optionally adds a note ("Alice from book club")
3. Optionally sets expiration or one-time flag
4. System generates share_id, stores record, includes in contact card
5. User shares via QR code or copy/paste

**Receiving peer requests:**

When a peer request arrives, UI shows:
- Peer's nickname and public key
- Share metadata: when card was shared, note, age warning if old
- Accept/Reject actions

**Benefits:**
- Correlate requests to specific share events
- Identify stale shares (card shared years ago, just now used)
- Revoke specific shares without regenerating identity
- Audit trail of sharing activity

### Trust Store Schema

Each trusted peer record contains:

| Field | Type | Description |
|-------|------|-------------|
| nickname | string | Human-readable name |
| public_key | string | Ed25519 public key |
| endpoints | string[] | Known connection methods |
| email | string? | Optional email for out-of-band notifications |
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

**MVP UI simplification:**
- MVP has only one service (Guestbook), so granular permissions aren't needed yet
- UI shows simple "Trusted / Not trusted" toggle
- Under the hood: trusted = `allow_all` with empty exceptions
- When additional services are added, surface full permission controls
- Data model stays complete from day one (no migrations needed)

---

## Authentication Flow

### Peer-to-Peer Request Authentication

1. Bob's server makes HTTPS request to Alice's server
2. Request includes signed headers:
   - `X-IDK-Signature: <timestamp>:<signature>`
   - `X-IDK-PublicKey: ed25519:XYZ...`
   - Signature = Bob's private key signs `<timestamp>:<request-method>:<request-path>:<body-hash>`
   - Body hash = SHA-256 of request body (empty string hash for GET/DELETE)
3. Alice's Auth Gateway intercepts request:
   - Extracts public key from header
   - Looks up peer in trust store by public key
   - Computes body hash, verifies signature covers correct hash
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
| Share | Create new shares with notes, view share history, revoke shares |
| Peers | List trusted peers, pending requests (with share context), edit permissions, remove peers |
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

**QR scanning limitations:**
- Camera API works well on Android Chrome
- Limited or unavailable on iOS Safari (PWAs are second-class citizens)
- Requires HTTPS context (self-signed cert must be accepted first)

**Fallback for adding peers (no camera API needed):**
1. Scan peer's QR code with phone's native camera app
2. QR contains contact card JSON
3. Copy the JSON text
4. Paste into "Add Peer" field in Management UI
5. System parses and validates the contact card

This ensures peer adding works on all devices regardless of PWA camera support.

**Owner Authentication:**
- First boot: create owner username/password
- Standard session-based auth for Management UI access
- Future: passkey/WebAuthn support

> **Future consideration:** Native app wrapper for advanced features (push notifications, NFC sharing) if PWA limitations become problematic.

---

## Onboarding & Setup Flow

### First Boot

1. User plugs device into router via Ethernet, powers on
2. Device boots, gets IP via DHCP
3. Device starts **both** connection methods simultaneously:
   - Broadcasts mDNS as `idk-net.local`
   - Creates ad-hoc WiFi network `IDK-NET-XXXX` (random suffix)
4. User connects via whichever method works:
   - **Option A (mDNS):** Phone on same WiFi → `http://idk-net.local:8080`
   - **Option B (ad-hoc):** Connect to `IDK-NET-XXXX` WiFi → `http://192.168.4.1:8080`
5. Setup wizard:
   - Create owner username/password
   - Set node nickname (e.g., `alice.home`)
   - System generates Ed25519 key pair
   - **Network check:**
     - Detect public IP via external service
     - Compare to router's WAN IP (if detectable)
     - If mismatch (CGNAT detected): warn user, offer "local network only" mode
     - If public IP confirmed: proceed with port forwarding setup
   - Attempt UPnP port forwarding (show success/failure)
   - If UPnP fails, offer options:
     - Manual port forwarding (show instructions)
     - Dynamic DNS setup (see below)
     - Local network only mode
   - Optional: configure email for IP change notifications
6. Setup complete, ad-hoc WiFi shuts down, redirect to Management UI dashboard
7. Prompt to install PWA

### Hardware Requirement

Running ad-hoc WiFi during setup requires WiFi hardware in addition to Ethernet. On Raspberry Pi:
- Ethernet for network connectivity
- Built-in WiFi as temporary access point for setup

### WiFi-Only Setup (No Ethernet)

If device has only WiFi (no Ethernet):

1. Device boots, creates WiFi network `IDK-NET-XXXX`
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
- Many consumer routers support it, but reliability varies
- Often disabled by ISPs, security-conscious users, or enterprise networks
- Fallback options: manual port forwarding or Dynamic DNS

---

## Network & Connectivity

### Network Configuration

**Port configuration:**
- Gateway port is configurable (default: 8080)
- Examples throughout this document use 8080, but users can change this
- Port is set during initial setup or via Management UI

**Static local IP (recommended):**
- For reliable port forwarding, assign a static local IP to the idk-net device
- Most routers support DHCP reservation (same IP each time based on MAC address)
- Setup wizard should recommend this and provide guidance

**Coexistence with other network services:**
- idk-net is designed to coexist with existing home network setups
- Uses network DNS normally (works behind Pi-hole, AdGuard, etc.)
- mDNS name (`idk-net.local`) is separate from DNS - no conflict with Pi-hole
- Only forwards its own configured port via UPnP - doesn't touch other services
- If port conflicts exist, user configures a different port

> **Future consideration:** Advanced mode to route external services through idk-net gateway (act as home network reverse proxy for non-idk-net services).

### Incoming Connections (Peers to Your Server)

**UPnP (automatic):**
- On startup and periodically, gateway attempts UPnP port forwarding for configured port
- If successful, peers can connect directly via public IP

**Manual port forwarding (fallback):**
- If UPnP fails, Management UI shows:
  - Your local IP and port
  - Instructions for common routers
  - Connection test button to verify

**Dynamic DNS (optional fallback):**

When UPnP fails and manual port forwarding isn't feasible, users can configure Dynamic DNS:

1. User creates account with a DDNS provider (external step)
2. User enters DDNS hostname and credentials into Management UI
3. Node updates DDNS record whenever public IP changes
4. Contact card includes DDNS hostname as an endpoint

**Supported providers (MVP):**
- DuckDNS (simple API, free, no email required)

**DDNS configuration stored:**
```json
{
  "provider": "duckdns",
  "hostname": "alice-home.duckdns.org",
  "token": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

**Contact card with DDNS:**
```json
{
  "endpoints": [
    "alice-home.duckdns.org:8080",
    "192.168.1.50:8080",
    "alice-server.local"
  ]
}
```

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

**Self-signed certificates (MVP):**
- Self-signed certificate generated on first boot
- Browser shows warning on first visit - this is expected and documented
- Security relies on Ed25519 signatures, not TLS cert validation

**Trust On First Use (TOFU):**
- Owner's PWA pins certificate fingerprint after first setup visit
- Subsequent visits verify cert matches pinned fingerprint
- Cert change triggers warning (possible MITM or cert regeneration)

**Peer-to-peer connections:**
- Server-to-server: Node.js configured to trust based on signature auth, not TLS cert
- Browser visits: One-time warning, user clicks through (documented in UI)
- Optional: Contact card includes `tls_fingerprint` for additional verification

> **Future consideration:** Let's Encrypt integration for DuckDNS users - DuckDNS supports ACME DNS validation, enabling automatic trusted certs without a custom domain.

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
- Retry after 1 min, 5 min, 15 min, 1 hour, 4 hours, 24 hours
- Cap interval at 24 hours (retry daily indefinitely)
- Stop once peer acknowledges or fetches via gossip
- No maximum attempt limit - keeps trying until success

### Out-of-Band Notification (Manual Fallback)

When automated methods fail, the owner can manually notify peers:

- Management UI shows list of unreachable peers
- "Send notification" action for peers with email addresses
- Sends templated email with new endpoint info and instructions
- Useful when gossip fails (e.g., all mutual peers were offline during IP change)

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
| Let's Encrypt | Automatic TLS certs for DuckDNS users |
| Third-party services | Mastodon, Peertube, Syncthing, Pixelfed behind auth gateway |
| Multiple devices | Link phone and laptop to same identity |
| Transitive trust | Friends-of-friends access via trust chains |
| Offline contact exchange | NFC, Bluetooth for exchanging contact cards |
| Native mobile app | Wrapper for push notifications, NFC if PWA limits become problematic |
| Peer-assisted relay | Enable CGNAT users via friends with public IPs |
| Home network hub | Route non-idk-net services through gateway (reverse proxy for home) |
| GNS integration | Optional public layer via GNU Name System (see below) |

### GNU Name System (GNS) Considerations

GNS (part of GNUnet) shares conceptual alignment with idk-net's identity model:

| Concept | GNS | idk-net |
|---------|-----|---------|
| Identity | Public key with petname | Public key with nickname |
| Naming | `alice.bob` = "alice as known by bob" | Trust chains with similar semantics |
| Resolution | Global (DHT-based) | Private (trusted peers only) |

**Potential synergies:**

- **Naming convention:** Adopt `peer.friend.you` syntax for transitive trust paths - this is just syntax, no dependency required
- **Interoperability:** Identity models are compatible; future bridge possible
- **Optional public layer:** Users who *want* public discoverability could publish to GNS

**Key difference:** GNS is public by default; idk-net is private by default. They solve different problems but use similar primitives.

**Recommendation:** Learn from GNS design (especially petnames and transitive naming), potentially adopt naming conventions, but don't add GNUnet as a dependency. Consider GNS as an optional "public mode" for users who want it.

### Federation Vision

The long-term vision supports a spectrum of openness, all while preserving the core principle: **you always know who's accessing your services**.

**Levels of openness (per-service configurable):**

| Level | Who Can Access | Identity Verified? |
|-------|----------------|-------------------|
| Direct friends | Peers in your trust store | Yes - direct trust |
| Friends of friends | 2nd degree connections | Yes - via trust chain |
| Whole idk-net network | Any degree of connection | Yes - via trust chain |
| Open internet | Anyone | No - anonymous/public |

**Trust chains:**

For transitive trust (friends-of-friends and beyond), requests include signed attestations:

```json
{
  "requester": "carol.home",
  "public_key": "ed25519:CAROL...",
  "trust_chain": [
    {
      "from": "bob.home",
      "from_key": "ed25519:BOB...",
      "trusts": "carol.home",
      "signature": "ed25519:..."
    }
  ]
}
```

The gateway verifies:
1. Carol's request signature is valid
2. Bob's attestation signature is valid
3. Bob is in the owner's trust store
4. Service policy allows friends-of-friends

**Audit trail preserved:**

Even with transitive trust, the service owner sees:
- Who accessed (full idk-net identity)
- How they're connected (trust chain path)
- Ability to block specific users or revoke trust paths

**Account provisioning options (for services like Mastodon):**

| Option | Description |
|--------|-------------|
| Owner-created only | Owner manually creates accounts for friends |
| Auto-provision | Account created automatically from idk-net identity |
| Open sign-up | Anyone can create account (requires DuckDNS + TLS) |

**Open internet access:**

For users who want public federation (e.g., joining the broader fediverse):
- Requires DuckDNS + Let's Encrypt setup (stable hostname, trusted TLS)
- Fully opt-in, not the default path
- Service owner's choice - doesn't affect network-wide defaults
- Core idk-net infrastructure still provides value (easy setup, backup, management)

**Key architectural principle:**

Trust chains are verifiable via signatures alone. Transitive trust doesn't require querying intermediate nodes in real-time - Bob's signed attestation that he trusts Carol can be verified by anyone who trusts Bob.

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
