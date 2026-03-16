# Routing: How Requests Reach Services

## Overview

All traffic flows through the **Gateway** — the single entry point that authenticates requests and routes them to internal services.

## Request Flow

```
                              ALICE's NODE
   ┌─────────────────────────────────────────────────────────────────┐
   │                                                                 │
   │  INTERNET ──────►  :8080                                        │
   │                      │                                          │
   │                      ▼                                          │
   │              ┌──────────────┐                                   │
   │              │   GATEWAY    │                                   │
   │              │              │                                   │
   │              │ 1. Auth      │                                   │
   │              │ 2. Route     │                                   │
   │              │ 3. Forward   │                                   │
   │              └──────┬───────┘                                   │
   │                     │                                           │
   │     ┌───────────────┼───────────────┐                           │
   │     │               │               │                           │
   │     ▼               ▼               ▼                           │
   │ ┌────────┐    ┌──────────┐    ┌──────────┐                      │
   │ │ /admin │    │/guestbook│    │ /other   │                      │
   │ │        │    │          │    │          │                      │
   │ │Admin UI│    │Guestbook │    │ Future   │                      │
   │ │(static)│    │  :3001   │    │ Services │                      │
   │ └────────┘    └──────────┘    └──────────┘                      │
   │                                                                 │
   │              ┌──────────────────────────────┐                   │
   │              │         PostgreSQL           │                   │
   │              └──────────────────────────────┘                   │
   │                                                                 │
   └─────────────────────────────────────────────────────────────────┘
```

## Three Proxy Paths

The gateway handles three types of request routing:

### 1. Outbound Proxy (local services → remote peers)

When a local service makes a request with `Host: *.idknet`, the gateway intercepts it, signs it with Ed25519, and forwards it to the peer's real endpoint (looked up from the trust store).

### 2. Inbound Router (remote peers → local services)

When a request arrives with `Host: <service>.<own-hash>.idknet`, the gateway verifies the peer's signature and routes to the correct local service container with `x-peer-*` identity headers.

### 3. Service Prefix Proxy (browser/local → local services)

Requests to `/<service-name>` (e.g., `/guestbook`) are proxied to the service's upstream URL. Uses dual auth middleware (JWT session cookie OR Ed25519 peer signature). Strips spoofed `x-peer-*` headers before auth, then injects verified ones.

## Service Registration

Services are registered via the `serviceMap` configuration — a mapping of service name to upstream URL. Each entry creates:
- A prefix proxy route (`/<name>` → upstream URL)
- An inbound routing target for peer requests

Currently configured via environment variables in `docker-compose.yml`:

```
serviceMap: {
  guestbook: process.env.GUESTBOOK_URL || 'http://localhost:3001'
}
```

To add a new service, add its entry to the `serviceMap` in `gateway/server/src/index.ts` and configure its upstream URL.

## Path Preservation

The gateway preserves paths when forwarding:

```
External request:  GET /guestbook/entries
                        │
Gateway routes to: http://guestbook:3001/guestbook/entries
```

Services receive the full path and handle routing internally.

## Internal Endpoints

Routes under `/internal/*` are restricted to callers from the Docker network or loopback addresses. This is enforced by CIDR-based IP checking (configurable via `INTERNAL_CIDRS` env var, defaults to `10.10.0.0/24`).

These endpoints allow services to query the gateway's trust store without authentication — for example, to look up a peer's identity by public key.

## Docker Networking

```
   ┌─────────────────────────────────────────────────┐
   │              Docker Internal Network            │
   │              (10.10.0.0/24)                     │
   │                                                 │
   │  gateway ◄──────► guestbook                     │
   │     │                                           │
   │     ├─────────► coredns (.idknet resolution)    │
   │     │                                           │
   │     └─────────► postgres (gateway + guestbook)  │
   │                                                 │
   └─────────────────────────────────────────────────┘
               │
               │ Port 8080 exposed
               ▼
          PUBLIC INTERNET
```

- Services communicate via Docker DNS (e.g., `http://guestbook:3001`)
- Only the gateway exposes a port externally
- CoreDNS resolves `.idknet` hostnames within the Docker network
- Services are unreachable from outside the Docker network

## Summary

| Layer           | Responsibility                                    |
| --------------- | ------------------------------------------------- |
| Gateway         | Auth, routing, signature signing/verification     |
| Service map     | Maps service names to upstream URLs               |
| Docker network  | Internal service-to-service comms, DNS resolution |
| Services        | Handle their own business logic                   |
