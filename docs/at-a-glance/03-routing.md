# Routing: How Requests Reach Services

## Overview

All traffic flows through the **Gateway** - the single entry point that authenticates requests and routes them to internal services.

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
   │     ┌───────────────┼───────────────┬──────────────────┐        │
   │     │               │               │                  │        │
   │     ▼               ▼               ▼                  ▼        │
   │ ┌────────┐    ┌──────────┐    ┌──────────┐      ┌──────────┐    │
   │ │ /      │    │/guestbook│    │ /files   │      │/identity │    │
   │ │ /admin │    │          │    │          │      │          │    │
   │ │        │    │          │    │          │      │          │    │
   │ │Mgmt UI │    │Guestbook │    │ Files    │      │ Identity │    │
   │ │ :3000  │    │  :3001   │    │  :3002   │      │  :3003   │    │
   │ └────────┘    └──────────┘    └──────────┘      └──────────┘    │
   │                                                                 │
   │              ┌──────────────────────────────┐                   │
   │              │         PostgreSQL           │                   │
   │              └──────────────────────────────┘                   │
   │                                                                 │
   └─────────────────────────────────────────────────────────────────┘
```

## Route Configuration

Each service declares its routing in `/config/services/<service>/config.yaml`:

```yaml
name: guestbook
routing:
  path_prefix: /guestbook # External path
  internal_url: http://guestbook:3001 # Internal docker address
  auth_required: true
  public_endpoints:
    - GET /guestbook/health # No auth needed for these
```

## Gateway Decision Tree

```
   REQUEST ARRIVES
         │
         ▼
   ┌─────────────────┐
   │ Match path to   │
   │ service config  │
   └────────┬────────┘
            │
            ▼
   ┌─────────────────┐     No      ┌─────────────┐
   │ Is path_prefix  │────────────►│ 404 Not     │
   │ recognized?     │             │ Found       │
   └────────┬────────┘             └─────────────┘
            │ Yes
            ▼
   ┌─────────────────┐     Yes     ┌─────────────┐
   │ Is this a       │────────────►│ Forward     │
   │ public_endpoint?│             │ directly    │
   └────────┬────────┘             └─────────────┘
            │ No
            ▼
   ┌─────────────────┐     No      ┌─────────────┐
   │ Valid signature │────────────►│ 401         │
   │ from known peer?│             │ Unauthorized│
   └────────┬────────┘             └─────────────┘
            │ Yes
            ▼
   ┌─────────────────┐     No      ┌─────────────┐
   │ Peer has access │────────────►│ 403         │
   │ to this service?│             │ Forbidden   │
   └────────┬────────┘             └─────────────┘
            │ Yes
            ▼
   ┌─────────────────┐
   │ Issue JWT,      │
   │ forward to      │
   │ internal_url    │
   └─────────────────┘
```

## Path Rewriting

The gateway preserves paths when forwarding:

```
External request:  GET /guestbook/entries
                        │
Gateway routes to: http://guestbook:3001/guestbook/entries
```

Services receive the full path and handle routing internally.

## Service Registration

Services are discovered via config files on disk:

```
/config/services/
  ├── guestbook/
  │   └── config.yaml
  ├── files/
  │   └── config.yaml
  └── identity/
      └── config.yaml
```

Gateway reads these on startup and watches for changes.

## Docker Networking

```
   ┌─────────────────────────────────────────────────┐
   │              Docker Internal Network            │
   │                                                 │
   │  gateway ◄──────► guestbook                     │
   │     │                                           │
   │     ├─────────► identity                        │
   │     │                                           │
   │     ├─────────► management-ui                   │
   │     │                                           │
   │     └─────────► postgres                        │
   │                                                 │
   └─────────────────────────────────────────────────┘
               │
               │ Port 8080 exposed
               ▼
          PUBLIC INTERNET
```

- Services communicate via Docker DNS (e.g., `http://guestbook:3001`)
- Only gateway exposes a port externally
- Services are unreachable from outside the Docker network

## Summary

| Layer           | Responsibility                    |
| --------------- | --------------------------------- |
| Gateway         | Auth, routing, JWT issuance       |
| Service configs | Declare paths, auth requirements  |
| Docker network  | Internal service-to-service comms |
| Services        | Handle their own business logic   |
