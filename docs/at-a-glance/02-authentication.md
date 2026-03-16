# Authentication: How Requests Are Verified

## Overview

Every request to your node must prove the requester's identity. There are two types of users:

| User Type               | How They Authenticate     |
| ----------------------- | ------------------------- |
| **Peers** (other nodes) | Cryptographic signatures  |
| **Owner** (you)         | Username/password session |

## Peer Authentication Flow

```
   BOB's NODE                                 ALICE's NODE
       │                                           │
       │  1. Bob wants to write in Alice's         │
       │     guestbook                             │
       │                                           │
       │  2. Bob's server signs the request:       │
       │     sign(timestamp:method:path:bodyhash)  │
       │                                           │
       │  ┌──────────────────────────────────┐     │
       │  │ POST /guestbook/entries          │     │
       │  │ X-IDK-Signature: 1704067200:xyz  │     │
       │  │ X-IDK-PublicKey: ed25519:BOB...  │     │
       │  │                                  │     │
       │  │ { "message": "Hello Alice!" }    │     │
       │  └──────────────────────────────────┘     │
       │───────────────────────────────────────────►
       │                                           │
       │  3. Alice's gateway:                      │
       │     • Extract public key                  │
       │     • Look up in trust store              │
       │     • Verify signature + body hash        │
       │     • Check permissions                   │
       │                                           │
       │◄──────────────────────────────────────────│
       │  4. 200 OK (or 401/403 if rejected)       │
       │                                           │
```

## Signature Verification Steps

```
┌─────────────────────────────────────────────────────────────────┐
│                      GATEWAY AUTHENTICATION                     │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  1. EXTRACT ─────────────────────────────────────────────────►  │
│     Get public key and signature from headers                   │
│                                                                 │
│  2. LOOKUP ──────────────────────────────────────────────────►  │
│     Find public key in Trust Store                              │
│     ├─ Not found? → 401 Unauthorized                            │
│     └─ Found? → Continue                                        │
│                                                                 │
│  3. COMPUTE BODY HASH ───────────────────────────────────────►  │
│     SHA-256 hash of request body (empty string for GET/DELETE)  │
│                                                                 │
│  4. VERIFY SIGNATURE ────────────────────────────────────────►  │
│     Check: sig = sign(timestamp:method:path:bodyhash, priv_key) │
│     ├─ Invalid? → 401 Unauthorized                              │
│     └─ Valid? → Continue                                        │
│                                                                 │
│  5. CHECK TIMESTAMP ─────────────────────────────────────────►  │
│     Is timestamp within 5 minutes of now?                       │
│     ├─ Too old? → 401 Unauthorized (replay attack)              │
│     └─ Fresh? → Continue                                        │
│                                                                 │
│  6. CHECK REPLAY ────────────────────────────────────────────►  │
│     Has this exact signature been seen before? (nonce cache)    │
│     ├─ Seen? → 401 Unauthorized (replay attack)                 │
│     └─ New? → Record and continue                               │
│                                                                 │
│  7. CHECK PERMISSIONS ───────────────────────────────────────►  │
│     Does peer have access to this service?                      │
│     ├─ No? → 403 Forbidden                                      │
│     └─ Yes? → Issue JWT, forward request                        │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**Why body hash?** Prevents a MITM from modifying request bodies while keeping the signature valid.

## Permission Model

**MVP (simple):** Trusted peers access all services. UI shows a "Trusted / Not trusted" toggle.

**Future (granular):** Per-service permissions with allow/deny lists:

```
   TRUST STORE ENTRY FOR "bob.home"
  ┌────────────────────────────────────────────┐
  │  public_key: ed25519:XYZ...                │
  │  access_policy: allow_all                  │
  │  service_exceptions: [music]               │
  │                                            │
  │  Result: Bob can access everything         │
  │          EXCEPT music service              │
  └────────────────────────────────────────────┘

   TRUST STORE ENTRY FOR "carol.home"
  ┌────────────────────────────────────────────┐
  │  public_key: ed25519:ABC...                │
  │  access_policy: allow_specific             │
  │  service_exceptions: [files, backup]       │
  │                                            │
  │  Result: Carol can ONLY access             │
  │          files and backup services         │
  └────────────────────────────────────────────┘
```

The full data model is stored from day one - UI complexity increases as services are added.

## Peer Identity Handoff to Services

Once a peer is authenticated, the gateway injects identity headers so services know who's making the request:

```
   GATEWAY                           SERVICE
       │                                │
       │  Forward request with          │
       │  peer identity headers         │
       │  ┌─────────────────────────┐   │
       │  │ x-peer-publickey:       │   │
       │  │   ed25519:BOB...        │   │
       │  │ x-peer-nickname: bob    │   │
       │  └─────────────────────────┘   │
       │───────────────────────────────►│
       │                                │
       │  Service trusts headers        │
       │  (gateway already verified)    │
       │                                │
```

Spoofed `x-peer-*` headers are stripped from incoming requests before auth runs. Only the gateway injects these headers after verification.

### Dual Auth

Services accept requests from both local users and remote peers. The gateway's **dual auth middleware** checks for a JWT session cookie (owner) OR an Ed25519 peer signature — whichever is present.

## Owner Authentication

Different from peer auth - uses traditional login:

```
   YOUR PHONE                         YOUR NODE
       │                                  │
       │  1. Navigate to Management UI    │
       │     http://idk-net.local:8080    │
       │                                  │
       │  2. POST /auth/login             │
       │     { username, password }       │
       │─────────────────────────────────►│
       │                                  │
       │◄─────────────────────────────────│
       │  3. Set-Cookie: session=xyz      │
       │                                  │
       │  4. All subsequent requests      │
       │     include session cookie       │
       │─────────────────────────────────►│
```

## Public Endpoints

Some endpoints don't require auth:

| Endpoint              | Purpose                 |
| --------------------- | ----------------------- |
| GET /auth/status      | Check login state       |
| POST /auth/setup      | First-boot password     |
| POST /auth/login      | Owner login             |
| GET /admin/*          | Admin dashboard (SPA)   |
| POST /peer-rpc/*      | Peer invite/accept RPC  |

Auth routes and the admin SPA are open. All service routes (e.g., `/guestbook/*`) require dual auth (JWT session or peer signature).

## Summary

| Who          | How                   | What They Access                |
| ------------ | --------------------- | ------------------------------- |
| Trusted peer | Ed25519 signature     | Services allowed in trust store |
| Unknown peer | (rejected)            | Nothing                         |
| Owner        | Session/password      | Full management access          |
| Anyone       | Public endpoints only | /identity, /health              |
