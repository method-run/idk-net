# Discovery: How Peers Find Each Other

## Overview

Discovery solves two problems:
1. **Initial connection**: How do you add a new friend?
2. **Reconnection**: How do you find a friend whose IP changed?

## Initial Connection (Adding a Friend)

Peers exchange **contact cards** — JSON containing their public key and network endpoint. The exchange happens out-of-band: QR code scan, copy/paste, or any messaging channel.

```
      ALICE                                   BOB
        │                                      │
        │    1. Exchange contact cards         │
        │       (QR scan, copy/paste, etc.)    │
        │◄────────────────────────────────────►│
        │                                      │
        │    2. Alice adds Bob's card          │
        │       (invite/accept handshake)      │
        │                                      │
   ┌─────────┐                          ┌─────────┐
   │ Alice's │  3. Nodes can now        │  Bob's  │
   │  Node   │     reach each other     │  Node   │
   └─────────┘                          └─────────┘
```

### Contact Card (v3)

```json
{
  "version": 3,
  "nickname": "alice.home",
  "public_key": "ed25519:ABC123...",
  "hash_domain": "a1b2c3d4",
  "endpoints": ["https://203.0.113.45:8443"],
  "tls_fingerprint": "…64 hex chars…"
}
```

| Field | Purpose |
|-------|---------|
| version | Card format version (currently 3; v2 without a fingerprint is still accepted from older peers) |
| nickname | Human-readable name shown in the UI |
| public_key | Ed25519 cryptographic identity — verifies signatures |
| hash_domain | 8-character hex string derived from public key (must derive from it — validated), used for `.idknet` routing |
| endpoints | Where to reach this node (HTTPS on 8443 by default; validated against SSRF) |
| tls_fingerprint | SHA-256 of the node's self-signed TLS cert (v3); outbound peer requests pin it |

### Adding Friends via the Admin UI

1. Go to Settings in the admin dashboard
2. Copy your contact card (or show the QR code)
3. Share it with your friend via any channel
4. Paste their contact card into "Add Peer"
5. The invite/accept handshake establishes mutual trust

## Remote Access

For peers on different networks, your node needs a **public endpoint** that peers can reach.

### Endpoint Configuration

In the admin Settings page:
- Set your public endpoint manually (e.g., `https://your-ip:8443`)
- Optionally use **Detect IP** (STUN-based) to auto-fill your public IP
- The endpoint is stored in the database and included in your contact card

### Port Forwarding

You'll need to forward the HTTPS peer port **8443** (or your chosen `IDK_HTTPS_PORT`) on your router — that's the encrypted, fingerprint-pinned peer traffic. See [CROSS_NETWORK_SETUP.md](../CROSS_NETWORK_SETUP.md) for detailed instructions.

## IP Change Recovery

Currently manual: update your public endpoint in Settings and re-share your contact card with peers.

### Future Plans

Automated IP recovery (gossip protocol, exponential backoff retry) is specified in [Epic 10](../epics/10-gossip-protocol.md) but not yet implemented.

## Summary

| Scenario | Mechanism |
|----------|-----------|
| Add new friend | Contact card exchange (QR code or copy/paste) |
| Remote access | Manual endpoint configuration + port forwarding |
| IP changes | Update endpoint in Settings, re-share contact card |
