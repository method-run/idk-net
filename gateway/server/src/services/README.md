---
id: service-registry
title: Service registry
summary: >-
  Keeps the list of services that your node offers. The gateway uses the list to send each
  request to the right service and to show your services in the app.
parent: gateway
parents:
  work: work-hosting-apps
kind: module
aliases: [services table, service map, service door, Service registry]
tags: [system/gateway/service-registry, work/work-hosting-apps/service-registry]
---

# Service registry

<!-- idk-plans:progress:start (generated) -->
◐ 75% (6/8) · 1 deferred
<!-- idk-plans:progress:end -->

The service registry is the list of [Services](../../../../services/README.md "services") that your node offers, such as the [Guestbook](../../../../services/guestbook/README.md "guestbook"). Each entry has a name, the address of the service inside your network, and rules for who may reach it. The guestbook is the first entry, added on the first boot. You add, turn off, and remove services on the dashboard Services page.

The gateway reads the list when it starts. A change takes effect after the next restart of the gateway. The dashboard tells you this.

A service that you add yourself does not get the trust that the guestbook gets. The gateway checks who you are at the door, and the service never sees your node's session.

<details>
<summary>How it works</summary>

**The table** (`db/services-db.ts`, `services` in `db/schema.ts`, migration 0016):

| Column         | Values                                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | Unique, `^[a-z][a-z0-9-]{0,30}$`. It becomes the path prefix `/<name>/`. Gateway route names (`admin`, `auth`, `identity`, `peers`, `internal`, `peer-rpc`, `device-rpc`, `services`, `enroll`, `info`) are reserved, and so is `node`, because `node.<hash>.idknet` is the name for calls between nodes. |
| `tier`         | `first-party`, `byo`, `managed`                                                                                                                                                                                       |
| `upstream_url` | `http` or `https` URL of the service, for example `http://guestbook:3001`                                                                                                                                             |
| `exposure`     | `path` (default) or `dedicated-port`                                                                                                                                                                                  |
| `egress`       | `none` (default), `peers`, `internet`. Recorded only; nothing enforces it yet.                                                                                                                                        |
| `enabled`      | Boolean                                                                                                                                                                                                               |

At boot, [index.ts](../index.ts) adds the guestbook row if it is missing (`GUESTBOOK_URL`, `first-party`, `path`). It then builds the service map (name → upstream URL) from the enabled rows. The [Proxy](../proxy/README.md "proxy") uses the map for the `/<name>/` prefix routes on both listeners and for inbound peer routing (`<name>.<own-hash>.idknet`). `GET /device-rpc/services` reads the same rows for the [Trusted devices](../device-rpc/README.md "trusted-devices") app.

**Admin routes** ([routes.ts](routes.ts), password session): `GET /services`, `POST /services`, `PUT /services/:name` (upstream, exposure, egress, enabled), and `DELETE /services/:name`. The dashboard Services page ([Services.tsx](../../../client/src/pages/Services.tsx)) uses them to list, add, turn on or off, and remove a service.

**Dedicated-port door.** `buildServiceDoorApp` in [app.ts](../app.ts) maps a whole listener to one service at the root path, with websockets. It accepts only your session, from the admin door or from a trusted device, never a friend's node. It removes the `idk_session` cookie before it forwards. The entry point does not start this listener yet. The `/<name>/` prefix proxy does not remove `idk_session`, so only the door is safe for a third-party app.

**Trust tiers.**

- `first-party`: code in this repository, such as the guestbook. It may share the session secret, trust the `x-peer-*` headers, and use the outbound proxy.
- `byo` (bring your own): the admin already runs the app. The node only gates the door. It does not supervise, sandbox, or configure the app.
- `managed`: the node installs and supervises the app through an orchestrator sidecar. Not built.

**Exposure modes.**

| Mode             | Works with a raw IP | Device cookie works                                | Use for                                                                                                                                      |
| ---------------- | ------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`           | Yes                 | Yes (same origin)                                  | Apps built for a path prefix, such as the guestbook                                                                                          |
| `dedicated-port` | Yes                 | Yes. Cookies are scoped to the host, not the port. | Third-party apps that need the root path, such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon") |

A third mode, host subdomains under Duck DNS, is a design idea only. The host-only cookie does not reach a subdomain.

</details>

<details>
<summary>Why it works this way</summary>

**Assume a third-party service can be compromised.** The goal is containment. A hostile service must never mint idk-net sessions, impersonate peers or the node, read other services' data, or use the node to sign requests.

**The credential boundary.** Never give a third-party service the session secret, the encryption secret, or the identity or CA keys. The gateway ends idk-net auth at the door and removes `idk_session` before it forwards to a third-party upstream. Third-party apps keep their own cookies. Because cookies are scoped to the host and not the port, the gateway ignores every cookie except `idk_session`.

**Known risk: the cookie jar handoff.** On a real phone, the installed app and the browser tab that opens a service can have separate cookie jars (iOS standalone apps do). Then the device session cookie does not reach the tab. The planned fallback is a one-time ticket link: a device-signed request returns a single-use token, and the door exchanges it for a session in that browser.

**A port of its own, not a path prefix.** Apps such as Mastodon put their pages, API, and sign-in at `/` and cannot live under `/<name>/`. A subdomain would give the app its own origin too, but your devices cannot look up `.idknet` names yet, and `.idknet` host routing is for friends' nodes. A port on the node's own address needs no new DNS name and no wildcard certificate, and it works with a raw IP.

**The door is yours only.** It needs a session from the admin door or a trusted device, never a friend's node and never the public. A native app that cannot carry that session would need a per-service public mode guarded only by the app's own login. That is a loud opt-in for one service, never a default.

**The node is not a general proxy.** For a service that someone else hosts, the node does nothing. The app never proxies general web traffic. The personal CA signs names under the node's own hash, and, for the planned egress listener and browser relay, a trusted friend's `<friendhash>.idknet` names. It never signs a name outside `.idknet` that the node does not own, and a friend's leaf is served only inside the node or on the owner listener.

**Decentralization audit.**

| Choice                                           | Outside dependency                     | Verdict                                           |
| ------------------------------------------------ | -------------------------------------- | ------------------------------------------------- |
| Registry in the gateway database                 | None                                   | Local state that the admin owns                   |
| Dedicated-port door                              | None: raw IP, port, and personal CA    | Works with no outside service                     |
| Duck DNS subdomains and a Let's Encrypt wildcard | Free, admin opt-in                     | Optional only                                     |
| UPnP for extra ports                             | Local router, opt-in profile           | Fine                                              |
| OIDC "sign in with your node"                    | Self-hosted on the node                | Fine (later)                                      |
| Orchestrator sidecar                             | Local Docker socket                    | Fine (later). The gateway never holds the socket. |
| Mastodon's need for a DNS name                   | Public DNS (Mastodon's own assumption) | A known limit, not a new central point            |

</details>

## Tasks

- [x] Keep services in a table, and build the routing map from it
  - [x] Add the `services` table, with name, tier, upstream, exposure, egress, and enabled
  - [x] Seed the guestbook row at boot, and build the service map from the enabled rows
- [x] Build the dedicated-port service door, bound to no listener yet
- [x] Add, change, and remove services from the dashboard
  - [x] `/services` routes for an admin session, with a safe name, a reserved-name guard, and an http(s) upstream
  - [x] Read the device-facing service list from the table
  - [x] A Services page that lists, adds, turns off, and removes services
- [ ] Accept an `upstream_url` only when it is loopback or RFC1918 ([routes.ts](routes.ts) checks only the scheme)
- [>] Start each enabled `dedicated-port` service door on its own listener
- [ ] Remove the `idk_session` cookie before the `/<name>/` path proxy sends a request to a `byo` service (only the service door removes it)
