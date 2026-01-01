# Discovery: How Peers Find Each Other

## Overview

Discovery solves two problems:
1. **Initial connection**: How do you add a new friend?
2. **Reconnection**: How do you find a friend whose IP changed?

## Initial Connection (Adding a Friend)

```
      ALICE                                   BOB
        │                                      │
        │         1. Meet in person            │
        │◄────────────────────────────────────►│
        │                                      │
   ┌────┴────┐                           ┌─────┴────┐
   │  Phone  │   2. Scan QR codes        │  Phone   │
   │   App   │◄─────────────────────────►│   App    │
   └────┬────┘                           └────┬─────┘
        │                                     │
        │  3. Send contact to server          │
        ▼                                     ▼
   ┌─────────┐                          ┌─────────┐
   │ Alice's │  4. Servers now know     │  Bob's  │
   │  Node   │     each other           │  Node   │
   └─────────┘                          └─────────┘
```

### Contact Card (What's in the QR Code)

```json
{
  "nickname": "alice.home",
  "public_key": "ed25519:ABC123...",
  "endpoints": ["203.0.113.45:8080", "alice-server.local"],
  "share_id": "a1b2c3d4"
}
```

| Field | Purpose |
|-------|---------|
| nickname | Human-readable name you'll see in the UI |
| public_key | Cryptographic identity - verifies signatures |
| endpoints | Where to reach this node (IP, mDNS name, DDNS hostname) |
| share_id | Links this card to when/how it was shared (provenance tracking) |

### Adding Friends Without QR Scanning

If QR scanning doesn't work (iOS PWA limitations, etc.):
1. Scan QR with phone's native camera app
2. Copy the JSON text
3. Paste into "Add Peer" field in Management UI

## Local Network Discovery (First-Time Setup)

When you first plug in your node, it starts **both** connection methods simultaneously:

```
   ┌──────────────────────────────────────────────────────────┐
   │                      YOUR NODE                           │
   │                                                          │
   │   Broadcasts mDNS:        AND    Creates WiFi hotspot:   │
   │   "idk-net.local"                "IDK-NET-XXXX"          │
   └──────────────────────────────────────────────────────────┘
                    │                         │
                    ▼                         ▼
   ┌────────────────────────┐    ┌────────────────────────────┐
   │  Option A: mDNS        │    │  Option B: Ad-hoc WiFi     │
   │  Phone on same WiFi    │    │  Connect to IDK-NET-XXXX   │
   │  → idk-net.local:8080  │    │  → 192.168.4.1:8080        │
   └────────────────────────┘    └────────────────────────────┘
```

Both options work. Use whichever connects - mDNS may fail if your phone is on cellular or a guest network.

## Remote Discovery (After Setup)

For remote access, your node needs a **public IP address** that peers can reach.

### CGNAT Check (During Setup)

Setup automatically checks if you have a public IP:

```
Your router reports:  100.64.23.45
External service sees: 100.64.23.45  ← Same = public IP, you're good

Your router reports:  10.0.0.47
External service sees: 203.0.113.99  ← Different = CGNAT, won't work
```

If CGNAT is detected, you can still use local network mode or contact your ISP.

### Port Forwarding Options

```
   ┌──────────┐         ┌──────────┐         ┌──────────┐
   │   Your   │  UPnP   │   Your   │  Port   │   Your   │
   │   Node   │────────►│  Router  │────────►│  Public  │
   │          │ "Please │          │  8080   │    IP    │
   │          │ forward │          │ opened  │          │
   │          │ port    │          │         │          │
   │          │ 8080"   │          │         │          │
   └──────────┘         └──────────┘         └──────────┘
```

| Method | When to Use |
|--------|-------------|
| **UPnP** (automatic) | Works on many routers, tried first |
| **Manual port forward** | UPnP failed, you can configure your router |
| **Dynamic DNS** | UPnP failed, don't want to touch router settings |

### Dynamic DNS (Optional Fallback)

If UPnP fails, you can set up DuckDNS (free):

1. Create account at duckdns.org
2. Enter hostname + token in Management UI
3. Your node updates the DNS record when IP changes
4. Contact card uses `yourname.duckdns.org:8080` as endpoint

## IP Change Recovery (Gossip Protocol)

Home IPs change. Here's how peers stay updated:

### Direct Push (When Everyone's Online)

```
   ALICE's IP changes: 1.2.3.4 → 5.6.7.8

   ALICE                      BOB                     CAROL
     │                         │                        │
     │   Signed IP update      │                        │
     │────────────────────────►│                        │
     │                         │                        │
     │   Signed IP update      │                        │
     │─────────────────────────┼───────────────────────►│
     │                         │                        │
     │                    Verify signature,             │
     │                    update trust store            │
```

### Gossip (When Someone Was Offline)

```
   Carol was offline when Alice's IP changed.
   Carol comes back online and can't reach Alice.

   CAROL                     BOB                      ALICE
     │                        │                         │
     │  "Do you know          │                         │
     │   Alice's new IP?"     │                         │
     │───────────────────────►│                         │
     │                        │                         │
     │◄───────────────────────│                         │
     │  "Here's her signed    │                         │
     │   update"              │                         │
     │                        │                         │
     │  (verify Alice's       │                         │
     │   signature)           │                         │
     │                        │                         │
     │  Now can reach Alice ──┼────────────────────────►│
```

**Key point**: Updates are *signed by the original node*. Bob can share Alice's update, but he can't forge it.

### Exponential Backoff

For unreachable peers:
- Retry after 1 min, 5 min, 15 min, 1 hour, 4 hours, 24 hours
- Cap at daily retries (indefinitely)
- No maximum attempts - keeps trying until success

### Out-of-Band Email (Manual Fallback)

When everything else fails, you can manually notify peers:
- Contact cards include optional email addresses
- Management UI shows unreachable peers
- "Send notification" sends email with new endpoint info

## Privacy Controls

Each peer in your trust store has an `allow_sharing` flag:
- **true** (default): Your signed updates can be shared via gossip
- **false**: Updates stay private between you and each peer directly

## Summary

| Scenario | Mechanism |
|----------|-----------|
| First-time setup | mDNS + ad-hoc WiFi (both available) |
| Add new friend | QR code scan or copy/paste |
| Remote access | UPnP → manual port forward → Dynamic DNS |
| IP changes | Direct push → gossip → exponential backoff → email |
