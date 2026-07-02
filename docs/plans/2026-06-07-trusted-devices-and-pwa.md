# Trusted Devices + PWA Admin: Design Plan

> **Status:** Design locked, not yet implemented.
> **Date:** 2026-06-07
> **Supersedes:** the IP-based admin lockdown approach (which will land as a stopgap with a documented Docker NAT caveat, then be partially superseded by this work).

## Problem

The admin UI is served on the same HTTPS port as peer-facing traffic. Two consequences we want to fix:

1. **Public scanners can fingerprint and enumerate the node** by hitting `/admin/*`, `/identity`, etc.
2. **Admin access from outside the home LAN is currently password-on-public-internet**, which we don't want to add as a permanent attack surface.

The first problem is partially addressed by the in-flight `idk-net-admin-lockdown` PR (IP-based gating), but Docker NAT means that gate is only honestly effective in non-Docker deployments. This document covers the real fix.

## Goals

- Eliminate any public-internet auth attack surface (no password-takes-password endpoint exposed to the internet).
- Allow the admin to do a small set of useful things remotely (without being at home), using cryptographically authenticated trusted devices.
- Make the admin UI installable as a PWA on phones / tablets / laptops, with a smooth (preferably zero-config) TLS story.
- Reuse the existing Ed25519 + signed-RPC + trust-store infrastructure rather than inventing a new auth subsystem.
- Lean on a small host-network sidecar to distinguish LAN traffic from public traffic, since the gateway container can't.

## Non-goals

- **Remote enrollment of new trusted devices.** New devices are enrolled only from the LAN. Adding a device while remote is explicitly nice-to-have but deferred.
- **Mastodon / ActivityPub remote service usage.** Tabled — needs its own design phase.
- **PIN-wrapped software-key fallback** for devices that can't use WebAuthn. Modern browsers (~4-year window) are required for the first version.
- **Bundled installer that ships both the gateway and the sidecar.** Long-term goal; out of scope here.

---

## High-level architecture

```
┌────────────────────────────────────────────────────────────────────┐
│ Home network (LAN)                                                 │
│                                                                    │
│   ┌──────────────────────┐         ┌──────────────────────────┐    │
│   │ LAN sidecar          │         │ Gateway container        │    │
│   │ (host network)       │◀───────▶│ (bridge network)         │    │
│   │                      │         │                          │    │
│   │ - Sees real LAN IPs  │         │ - Sees only bridge GW IP │    │
│   │ - Issues attestations│         │ - Trusts sidecar         │    │
│   └──────────────────────┘         │ - Hosts admin UI & PWA   │    │
│           ▲                        │ - Stores trusted_devices │    │
│           │                        └──────────────────────────┘    │
│   ┌──────────────────┐                    ▲                        │
│   │ Admin's host /   │────────────────────┘                        │
│   │ phone (LAN)      │   (HTTPS to gateway public port)            │
│   └──────────────────┘                                             │
└────────────────────────────────────────────────────────────────────┘
                       ▲
                       │   (HTTPS to gateway public port)
                       │
        ┌──────────────────────────┐
        │ Admin's phone, remote    │
        │ (cellular / coffee shop) │
        └──────────────────────────┘
```

- The **sidecar** runs with `network_mode: host` (same shape as today's UPnP sidecar). It has line-of-sight to the host's real network interfaces and can tell "this caller is on the home LAN" from "this caller is from the internet."
- The **gateway** stays in its bridge network. It learns about LAN-ness only via the sidecar (which signs short-lived attestations).
- A **trusted device** is any device whose WebAuthn public key has been registered with the gateway. Devices enroll on the LAN (proven via sidecar attestation). Once enrolled, they can sign device-RPC requests from anywhere.

---

## Trust model

There are three identity types now, each with a different scope:

| Identity              | How proved                         | Scope                                                                |
|-----------------------|------------------------------------|----------------------------------------------------------------------|
| Peer                  | Ed25519 signature on peer-rpc      | Peer-facing surfaces only (peer-rpc, signature-authed service traffic)|
| Admin (LAN+password)  | Session cookie via password login  | Full admin (config, recovery, enroll devices, change password)       |
| Trusted device        | WebAuthn signature on device-rpc   | Restricted "remote actions" (see below)                              |

### Restricted remote-action scope

A trusted device, when authenticated, can:

1. **Share own contact card.** GET its current contact card; display QR + JSON for sharing.
2. **Create peer requests.** Submit an outbound invite to another node by URL/contact card.
3. **Update public IP setting.** Change the gateway's advertised public endpoint (used when ISP rotates the home IP and the admin gets the email/webhook).
4. **Open service URL.** List the gateway's configured services; provide links the device can open in a new tab. Service-proxy auth accepts the trusted-device session cookie for service traffic.

A trusted device, when authenticated, CANNOT (these require LAN + password):

- Configure / disconnect Duck DNS, Webhook, Email
- Install / disable services
- Enroll, rename, or revoke another trusted device
- Change the admin password
- Edit SMTP credentials
- Any other write to admin-only config

This is the "B" choice from the design discussion: passkey is convenience for safe-ish operations, not a stronger replacement for the admin password.

---

## Components

### 1. LAN sidecar

A small new container (or bare host process), similar in shape to the existing UPnP sidecar. Responsibilities:

- Run with `network_mode: host` so it sees real source IPs.
- Listen on a LAN-bound port (e.g. `192.168.x.x:8445` or similar) — NOT published to the internet.
- Expose a single endpoint: `POST /attest` which:
  - Verifies the caller's source IP is on a configured LAN range (RFC1918 + loopback).
  - Returns a short-lived signed attestation (`{ip, ts, sig}`) that the gateway will accept as proof "this client came from the LAN."
- Sign attestations with a key shared with the gateway at deploy time (via an env var or volume-mounted secret).
- Refuse to serve `/attest` to non-LAN callers (returns 404).

The sidecar is the only thing in the system that can confirm a client's LAN-ness. The gateway trusts the sidecar; the sidecar's security depends on host-network visibility.

### 2. Gateway changes

#### New table: `trusted_devices`

```sql
CREATE TABLE trusted_devices (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nickname             varchar(64) NOT NULL,
  credential_id        text NOT NULL UNIQUE,
  public_key           text NOT NULL,           -- COSE-encoded WebAuthn pubkey
  counter              bigint NOT NULL DEFAULT 0,
  transports           jsonb NOT NULL DEFAULT '[]',
  aaguid               text,                    -- authenticator model identifier
  status               varchar(20) NOT NULL DEFAULT 'active', -- 'active' | 'revoked'
  enrolled_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz,
  last_seen_ip         text                     -- best-effort, for the device list UI
);
```

Separate from `trusted_peers` because the semantic overlap is small (id, nickname, public_key, addedAt) and the divergence is substantial (peers have hashDomain/endpoints/tls_fingerprint/notes; devices have WebAuthn credential fields).

#### New route family: `/device-rpc/*`

Sibling to `/peer-rpc/*`. All routes require a valid WebAuthn signature header (similar pattern to how peer-rpc requires an Ed25519 signature). Specific routes:

- `POST /device-rpc/login` — authenticate a registered device, set a short-lived "device" session cookie scoped to the restricted-action set
- `POST /device-rpc/peer-invite` — create an outbound peer invite (action #2)
- `POST /device-rpc/public-ip-update` — update the gateway's public IP (action #3)
- `GET /device-rpc/services` — list the configured services (action #4 — UI rendering)

Action #1 (share own contact card) doesn't need a device-RPC endpoint — `GET /identity` is already publicly readable and the contact card is in the response.

#### Enrollment endpoint (LAN-attested, not device-rpc)

- `POST /identity/devices` — enroll a new device. Body includes the new device's WebAuthn credential + the sidecar's LAN attestation. Requires an existing admin session OR proof of being-at-setup-wizard (first device case). Rejected if no fresh sidecar attestation.

#### Service-proxy auth extension

Service proxies (`/<service-name>`) currently accept (peer signature) OR (admin session). Add: (trusted-device session). The device session cookie set by `/device-rpc/login` is honored for service traffic.

#### Auth scoping

The session cookie now carries a scope claim: `admin` (full) vs `device` (restricted). Admin-only routes assert scope is `admin`; trusted-device routes accept either. Service proxies accept either.

#### Catastrophic recovery script

A standalone script (e.g., `scripts/reset-admin-password.sh`) runs on the host outside the gateway container, connects directly to the database, clears the owner credentials row. Documented as the "physically reach the box" recovery path. Used only when the admin has lost all devices AND forgotten the password.

### 3. PWA changes (existing React app)

- Add `manifest.json` declaring app name, icons, theme, start URL, display mode (`standalone`).
- Add a service worker for offline shell + cached assets.
- Add a WebAuthn registration flow during enrollment (called from the existing admin UI when adding a new device).
- Add a WebAuthn login flow on app start when there's no valid session.
- Conditionally render UI based on session scope (`admin` shows the full IA; `device` shows the four-action subset).
- Store the device's WebAuthn credential ID in IndexedDB so it can find itself on subsequent loads.

### 4. TLS strategy

Two paths, admin-determined:

#### Happy path: Let's Encrypt via Duck DNS

When the admin has enabled Duck DNS, the gateway (or a small TLS-renewal sidecar) automatically obtains a Let's Encrypt cert via DNS-01 challenge against the Duck DNS hostname. The Duck DNS API supports TXT-record updates. The cert auto-renews on the usual ACME schedule. The PWA installs cleanly on any device because the cert is publicly trusted.

#### Fallback: self-signed + a CA-install instructions page

When Duck DNS is not configured, the gateway falls back to the existing self-signed cert. A dedicated page (`/admin/install-ca` or similar) serves:

- A download link for the CA cert (or a PEM the user can install)
- Per-platform install instructions: iOS profile install, Android device certs, macOS keychain trust, Windows certificate manager, Linux per-distro
- Clear "do this at home on the device you want to use as a PWA" framing

The user installs the CA once per device while on the LAN, then takes the device anywhere.

---

## Auth flows

### A. First-device enrollment (setup wizard)

1. Admin runs `docker compose up`, navigates to `https://<gateway-host>:8443/admin/` from a browser on the LAN.
2. Setup wizard prompts for nickname + admin password.
3. Wizard offers "register this browser as your first trusted device."
4. Browser invokes WebAuthn create-credential flow.
5. Gateway fetches a fresh attestation from the sidecar (gateway → sidecar over the host's private network).
6. Gateway records the new device's WebAuthn credential in `trusted_devices` with the admin-session cookie + sidecar attestation as proof.
7. Wizard redirects to `/settings` as today.

### B. Subsequent-device enrollment (LAN-only)

1. Admin opens the new device's browser, navigates to `https://<gateway-host>:8443/admin/` over LAN.
2. PWA loads; no session yet.
3. PWA shows "Enroll this device" CTA.
4. User taps it; new device invokes WebAuthn create-credential.
5. The PWA submits the new device's credential to `POST /identity/devices`, including a sidecar attestation obtained over LAN (PWA → sidecar → attestation → PWA → gateway).
6. Gateway records the credential.
7. Subsequent loads of the PWA find the credential in IndexedDB and offer "Sign in with this device."

### C. Trusted-device sign-in (anywhere)

1. PWA loads on any device.
2. Reads its credential ID from IndexedDB.
3. PWA invokes WebAuthn get-assertion flow (Face ID, fingerprint, OS PIN).
4. Submits signed assertion to `POST /device-rpc/login`.
5. Gateway verifies signature, checks the device's status is `active`, sets a `device`-scoped session cookie.
6. PWA renders restricted-action UI.

### D. LAN admin sign-in (existing)

1. Admin opens `/admin/` on LAN.
2. Enters password.
3. Gateway verifies; sets an `admin`-scoped session cookie.
4. PWA renders full admin UI.

The admin session may or may not also require sidecar attestation; depends on whether we want password-on-public-internet to be possible. If we want zero public auth surface, the password endpoint itself becomes LAN-attested-only (requires sidecar). This is recommended.

### E. Opening a service URL (remote action)

1. Authenticated PWA (device scope) shows "Open Guestbook."
2. User taps → opens `https://<gateway>:8443/guestbook/` in a new tab.
3. Browser sends the device-session cookie automatically (same domain).
4. Service proxy's auth check accepts the device session.
5. Guestbook loads.

---

## Implementation phases

The work splits naturally into stages. Earlier stages are usable on their own.

### Phase 1: Land the existing admin-lockdown PR

- Merge `idk-net-admin-lockdown` as-is.
- Update HANDOFF.md to clearly note: the IP-based gate is best-effort under Docker NAT, the proper isolation comes in Phase 4.
- Done.

### Phase 2: LAN sidecar

- New container (`gateway-lan-sidecar` or similar) using `network_mode: host`.
- `POST /attest` endpoint with HMAC-signed attestation responses.
- Shared secret with gateway via env var / mounted file.
- Sidecar config: LAN CIDR allowlist (defaults to RFC1918 + loopback), configurable via env.
- Tests covering: LAN caller gets attestation, public caller gets 404, signed attestation verifies on gateway-side.

### Phase 3: TLS auto-renewal via Duck DNS

- ACME client library (e.g., `acme-client` or `@digitalbazaar/acme-client`) integrated into the gateway (or a TLS-renewal sidecar).
- On startup, if Duck DNS is configured and the existing cert is expiring within 30 days (or doesn't exist as a Let's Encrypt cert), obtain a new one via DNS-01.
- Cron-style renewal at 30-day intervals.
- Fall through to existing self-signed if Duck DNS isn't configured.
- New page `/admin/install-ca` for self-signed users with platform-specific CA install instructions.

### Phase 4: Trusted devices + device-RPC

- DB migration: `trusted_devices` table.
- WebAuthn registration + assertion library on server (`@simplewebauthn/server` is the standard pick).
- Routes: `POST /identity/devices` (enroll, LAN-attested), `POST /device-rpc/login`, plus the four device-RPC action routes.
- Session-scope claim in JWT (`scope: 'admin' | 'device'`).
- Admin password endpoint becomes LAN-attested-only.
- Service-proxy auth extension to accept device-scoped sessions.
- Catastrophic recovery script in `scripts/`.

### Phase 5: PWA + UI conditional rendering

- `manifest.json` + service worker in the React client.
- WebAuthn registration UI in Settings (Trusted Devices section).
- WebAuthn login UI on PWA cold-start.
- IndexedDB credential storage on the client.
- Session-scope conditional rendering in App.tsx / routes (restricted device UI vs full admin UI).
- "Open Guestbook" + other service links visible in device mode.
- Trusted Devices section in Settings (LAN-only): list, rename, revoke devices.

### Phase 6: Documentation

- README admin-access section.
- A dedicated docs page covering the trust model end-to-end.
- HANDOFF.md updates.
- CROSS_NETWORK_SETUP.md updates (if remote service access details depend on trusted-device sessions).

---

## Open questions / known limits

- **Mastodon / ActivityPub federation from outside the home** is unsolved here. Mastodon needs its own design phase — likely involves either accepting public service exposure for the ActivityPub surface, or a tunnel-based answer, or something more creative.

- **PIN-wrapped software-key fallback for non-WebAuthn devices.** Punted. If we ever care about supporting older devices, the design is: software-generated keypair in IndexedDB, wrapped by a PIN-derived key. Same on-the-wire signature shape; different on-device key storage.

- **Remote enrollment of new devices** (without going home). Explicitly nice-to-have. If we ever add it, the natural shape is: a trusted device signs an enrollment-RPC for a new device's credential. Requires careful UX around the "two devices in your hands at once" verification step.

- **Catastrophic recovery via a passphrase**, instead of host-shell access. Not adopted in v1 — host-shell is the recovery path.

- **Sidecar reachability across diverse home network setups.** Some homes have weird routing (multiple VLANs, mesh systems that isolate clients, etc.). The sidecar's LAN-detection heuristic may not work perfectly everywhere. Defer to phase 2 implementation to find edge cases.

---

## Summary of decisions made during design

- WebAuthn for trusted devices on modern browsers; PIN fallback deferred.
- Separate `trusted_devices` table; new `device-rpc` route family.
- Four remote actions only: share card, create peer request, update IP, open service URL.
- LAN-only enrollment via sidecar attestation.
- Duck DNS happy path for TLS (auto Let's Encrypt); CA-install instructions page for self-signed fallback.
- Trusted device gets restricted scope (B); LAN-only configs require password too.
- Common recovery via existing LAN+password flow; catastrophic recovery via host-shell script.
- Same React app with conditional rendering (A).
- Existing admin-lockdown PR ships as-is with caveat; this work supersedes the IP-based gating.
