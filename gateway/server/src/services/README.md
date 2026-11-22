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
○ 0% (0/8) · 1 deferred
<!-- idk-plans:progress:end -->

**Planned.** This part is not on this branch yet. It is built and tested on the `feature/mastodon` branch, and the design below describes it as built there.

**Today on this branch.** There is no registry. [index.ts](../index.ts) builds a fixed service map with one entry, `guestbook`, from the `GUESTBOOK_URL` setting (default `http://localhost:3001`). [app.ts](../app.ts) registers one `/<name>/` prefix proxy for each entry, and the [Proxy](../proxy/README.md "proxy") uses the same map for inbound `<name>.<own-hash>.idknet` routing. To offer another service, you change the code.

The service registry is the list of [Services](../../../../services/README.md "services") that your node offers, such as the [Guestbook](../../../../services/guestbook/README.md "guestbook"). Each entry has a name, the address of the service inside your network, and rules for who may reach it. You will add, turn off, and remove services on the dashboard Services page.

The gateway reads the list when it starts. A change takes effect after the next restart of the gateway. The dashboard tells you this.

A service that you add yourself does not get the trust that the guestbook gets. The gateway checks who you are at the door, and the service never sees your node's session.

<details>
<summary>How it will work</summary>

**The table** (`db/services-db.ts`, `services` in `db/schema.ts`, migration 0016):

| Column | Values |
|---|---|
| `name` | Unique, `^[a-z][a-z0-9-]{0,30}$`. It becomes the path prefix `/<name>/`. Gateway route names (`admin`, `auth`, `identity`, `peers`, `internal`, `peer-rpc`, `device-rpc`, `services`, `enroll`, `info`) are reserved. |
| `tier` | `first-party`, `byo`, `managed` |
| `upstream_url` | `http` or `https` URL of the service, for example `http://guestbook:3001` |
| `exposure` | `path` (default) or `dedicated-port` |
| `egress` | `none` (default), `peers`, `internet`. Recorded only; nothing enforces it yet. |
| `enabled` | Boolean |

At boot, `index.ts` seeds the guestbook row if it is missing (`GUESTBOOK_URL`, `first-party`, `path`). It then builds the service map (name → upstream URL) from the enabled rows. The [Proxy](../proxy/README.md "proxy") uses the map for the `/<name>/` prefix routes on both listeners and for inbound peer routing (`<name>.<own-hash>.idknet`). `GET /device-rpc/services` reads the same rows for the [Trusted devices](../device-rpc/README.md "trusted-devices") app.

**Admin routes** (`services/routes.ts`, admin session): `GET /services`, `POST /services`, `PUT /services/:name` (tier, upstream, exposure, egress, enabled), and `DELETE /services/:name`.

**Dedicated-port door.** `buildServiceDoorApp` in `app.ts` maps a whole listener to one service at the root path, with websockets. It accepts only an owner session (admin or device), never a peer. It removes the `idk_session` cookie before it forwards. The entry point does not start this listener yet. The `/<name>/` prefix proxy does not remove `idk_session`, so on the feature branch only the door is safe for a third-party app.

**Trust tiers.**

- `first-party`: code in this repository, such as the guestbook. It may share the session secret, trust the `x-peer-*` headers, and use the outbound proxy.
- `byo` (bring your own): the admin already runs the app. The node only gates the door. It does not supervise, sandbox, or configure the app.
- `managed`: the node installs and supervises the app through an orchestrator sidecar. Not built.

**Exposure modes.**

| Mode | Works with a raw IP | Device cookie works | Use for |
|---|---|---|---|
| `path` | Yes | Yes (same origin) | Apps built for a path prefix, such as the guestbook |
| `dedicated-port` | Yes | Yes. Cookies are scoped to the host, not the port. | Third-party apps that need the root path, such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon") |

A third mode, host subdomains under Duck DNS, is a design idea only. The host-only cookie does not reach a subdomain.

</details>

<details>
<summary>Why it works this way</summary>

**Assume a third-party service can be compromised.** The goal is containment. A hostile service must never mint idk-net sessions, impersonate peers or the node, read other services' data, or use the node to sign requests.

**The credential boundary.** Never give a third-party service the session secret, the encryption secret, or the identity or CA keys. The gateway ends idk-net auth at the door and removes `idk_session` before it forwards to a third-party upstream. Third-party apps keep their own cookies. Because cookies are scoped to the host and not the port, the gateway ignores every cookie except `idk_session`.

**Known risk: the cookie jar handoff.** On a real phone, the installed app and the browser tab that opens a service can have separate cookie jars (iOS standalone apps do). Then the device session cookie does not reach the tab. The planned fallback is a one-time ticket link: a device-signed request returns a single-use token, and the door exchanges it for a session in that browser.

**The node is not a general proxy.** For a service that someone else hosts, the node does nothing. The app never proxies general web traffic, and the personal CA never signs a name that the node does not own.

**Decentralization audit.**

| Choice | Outside dependency | Verdict |
|---|---|---|
| Registry in the gateway database | None | Local state that the admin owns |
| Dedicated-port door | None: raw IP, port, and personal CA | Works with no outside service |
| Duck DNS subdomains and a Let's Encrypt wildcard | Free, admin opt-in | Optional only |
| UPnP for extra ports | Local router, opt-in profile | Fine |
| OIDC "sign in with your node" | Self-hosted on the node | Fine (later) |
| Orchestrator sidecar | Local Docker socket | Fine (later). The gateway never holds the socket. |
| Mastodon's need for a DNS name | Public DNS (Mastodon's own assumption) | A known limit, not a new central point |

</details>

## Tasks

- [ ] Keep services in a table, and build the routing map from it
  - [ ] Add the `services` table, with name, tier, upstream, exposure, egress, and enabled
  - [ ] Seed the guestbook row at boot, and build the service map from the enabled rows
- [ ] Build the dedicated-port service door, bound to no listener yet
- [ ] Add, change, and remove services from the dashboard
  - [ ] `/services` routes for an admin session, with a safe name, a reserved-name guard, and an http(s) upstream
  - [ ] Read the device-facing service list from the table
  - [ ] A Services page that lists, adds, turns off, and removes services
- [ ] Accept an `upstream_url` only when it is loopback or RFC1918 (on the feature branch `services/routes.ts` checks only the scheme)
- [>] Start each enabled `dedicated-port` service door on its own listener
- [ ] Remove the `idk_session` cookie before the `/<name>/` path proxy sends a request to a `byo` service (on the feature branch only the service door removes it)
