# IDK-Net: Epic Overview

## Completed (Epics 1–8)

Epics 1–8 are fully implemented. See [at-a-glance/](../at-a-glance/) for current architecture documentation.

| Phase | Epics | What It Delivered |
|-------|-------|-------------------|
| Core Primitives | 1–4 | Project foundation, Ed25519 identity, request signing, trust store |
| Gateway & Access Control | 5–6 | Auth gateway with proxy routing, guestbook demo service |
| User Interface | 7 | Admin dashboard with peer management |
| Multi-Node Communication | 8 | Cross-network peer-to-peer requests via contact card exchange |

## Future Specs (Epics 9–13)

These are specifications for features not yet implemented. Each document describes the full design — review and update before starting implementation.

| # | Epic | Spec Document | Status |
|---|------|---------------|--------|
| 9 | Network Connectivity | [09-network-connectivity.md](09-network-connectivity.md) | Partially implemented (STUN IP detection). UPnP, CGNAT detection, self-test not built. |
| 10 | Gossip Protocol | [10-gossip-protocol.md](10-gossip-protocol.md) | Not started. IP update propagation, peer discovery. |
| 11 | Mobile PWA | [11-mobile-pwa.md](11-mobile-pwa.md) | Not started. Installable PWA, QR scanning, offline support. |
| 12 | First-Boot Setup | [12-first-boot-setup.md](12-first-boot-setup.md) | Partially implemented (password creation). Interactive wizard not built. |
| 13 | Backup & Restore | [13-backup-restore.md](13-backup-restore.md) | Not started. Encrypted identity backup/restore. |
