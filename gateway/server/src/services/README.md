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

The service registry is the list of [Services](../../../../services/README.md "services") that your node offers, such as the [Guestbook](../../../../services/guestbook/README.md "guestbook"). Each entry has a name, the address of the service inside your network, and rules for who may reach it. The guestbook is the first entry, added on the first boot. You add, turn off, and remove services on the dashboard Services page.

The gateway builds the path routes from the list when it starts, so a change to a service at a path takes effect after the next restart of the gateway. A service reached by name, such as GoToSocial, works at once. The dashboard tells you this.

A service that you add yourself does not get the trust that the guestbook gets. The gateway checks who you are at the door, and the service never sees your node's session.

<details>
<summary>How it works</summary>

**The table** (`db/services-db.ts`, `services` in `db/schema.ts`, migrations 0016, 0030, and 0034):

| Column         | Values                                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | Unique, `^[a-z][a-z0-9-]{0,30}$`. It becomes the path prefix `/<name>/`. Gateway route names (`admin`, `auth`, `identity`, `peers`, `internal`, `peer-rpc`, `device-rpc`, `services`, `enroll`, `info`) are reserved, and so is `node`, because `node.<hash>.idknet` is the name for calls between nodes. |
| `tier`         | `first-party`, `byo`, `managed`                                                                                                                                                                                       |
| `upstream_url` | `http` or `https` URL of the service, for example `http://guestbook:3001`                                                                                                                                             |
| `exposure`     | `path` (default), `dedicated-port`, or `host`                                                                                                                                                                         |
| `egress`       | `none` (default), `peers`, `internet`. `peers` lets the app call friends' apps through the egress door ([egress-door.ts](../proxy/egress-door.ts)), and lets friends' nodes reach a `host` app ([friend-access.ts](friend-access.ts)); the egress door refuses every other value. The guestbook and the messenger are `path` services with `peers`: they call friends through the outbound proxy on the node's network, and friends reach them because they are on a path. `internet` is recorded only.                                                                                                                                        |
| `app`          | The app that a setup page added: `gotosocial`, or `phanpy` for its web client. Null for other services.                                                                                                              |
| `friend_refused_paths` | The first path segments that friends' nodes can not reach, such as `api` for `/api/v1/…` (migration 0034). Null means the default for the service's kind: [friend-access.ts](friend-access.ts) works it out when the node reads the row. Today every kind gets `auth`, `oauth`, `api`, `settings`, `admin`, and `metrics`, so an app that the node does not know is safe. A stored list is an explicit choice. The guestbook seed stores `[]`, because the guestbook checks the owner on its own pages. So a change to a default reaches every service that has no list of its own. The node stores a list in lower case, with no `/` at the ends, and with no empty or repeated entries. A stored value that is not a list of paths gets the default, and the node logs a warning. The inbound router refuses these paths ([Proxy](../proxy/README.md "proxy")). The Services page shows the list; you can not change it yet. |
| `enabled`      | Boolean                                                                                                                                                                                                               |

At boot, [index.ts](../index.ts) adds the guestbook row and the [Messenger](../../../../services/messenger/README.md "messenger") row if they are missing (`GUESTBOOK_URL` and `MESSENGER_URL`, `first-party`, `path`, egress `peers`). The guestbook gets an empty refuse list, because it checks the owner on its own pages. The messenger gets the default list plus `conversations` and `node`, so friends reach only `/inbox`. It keeps a row that exists, so a later change to the env var counts only after the owner changes the row. It then builds the service map (name → upstream URL) from the enabled rows that are not `host` services. The [Proxy](../proxy/README.md "proxy") uses the map for the `/<name>/` prefix routes on both listeners. The inbound router (`<name>.<own-hash>.idknet` from a friend's node) does not use the map: it reads the table on each request, and [friend-access.ts](friend-access.ts) says which services friends reach. `GET /device-rpc/services` reads the same rows for the [Trusted devices](../device-rpc/README.md "trusted-devices") app.

**Admin routes** ([routes.ts](routes.ts), password session): `GET /services` (each service also says if friends reach it when it is on, `openToFriends`, and which paths they can not reach, `friendRefusedPaths`, the stored list or the default), `POST /services`, `PUT /services/:name` (upstream, exposure, egress, enabled), and `DELETE /services/:name`. The dashboard Services page ([Services.tsx](../../../client/src/pages/Services.tsx)) uses them to list, add, turn on or off, and remove a service. The setup pages use more:

- `GET /services/setup-info`: the node's hash, its home address, the apps network, the gateway's address on it, and the apps port.
- `GET /services/:name/health` ([health.ts](health.ts)): `{ up }`, true when the service is on and answers `GET /` below 500 within 2 seconds.
- GoToSocial ([apps/gotosocial.ts](apps/gotosocial.ts)), the one place that knows how its compose file names things:
  - `POST /services/apps/gotosocial` adds `<name>` (GoToSocial, at `http://app-<name>:8080`) and `<name>-web` (Phanpy, at `http://app-<name>-web:8080`) in one transaction, both `managed` and `host`. The web client's row records its app in `partOf`, so the Services page shows the two as one app. The name must be a DNS label of 27 characters or fewer, so `<name>-web` still fits. A taken name gets 409.
  - `GET /services/apps/gotosocial/:name` describes one app for its setup page: the names, the compose project (`<apps network>-<name>`), the container, and the apps network. It answers 404 for any name that is not a GoToSocial app, so the setup page never builds commands from a name in a link.
  - `DELETE /services/apps/gotosocial/:name` removes the app and its web client in one transaction. The containers and the app's data stay in Docker.

The name rules live in [names.ts](names.ts), so the generic routes and the app routes share them.

**Dedicated-port door.** `buildServiceDoorApp` in [app.ts](../app.ts) maps a whole listener to one service at the root path, with websockets. It accepts only your session, from the admin door or from a trusted device, never a friend's node. It removes the `idk_session` cookie before it forwards. The entry point does not start this listener yet. The `/<name>/` prefix proxy does not remove `idk_session`, so only the door is safe for a third-party app.

**Trust tiers.**

- `first-party`: code in this repository, such as the guestbook. It may share the session secret, trust the `x-peer-*` headers, and use the outbound proxy.
- `byo` (bring your own): the admin already runs the app. The node only gates the door. It does not supervise, sandbox, or configure the app.
- `managed`: an app that a setup page added, such as GoToSocial. The node knows its names and builds the commands; you run the start command. Later, an orchestrator sidecar runs it for you (not built).

**Exposure modes.**

| Mode             | Works with a raw IP | Device cookie works                                | Use for                                                                                                                                      |
| ---------------- | ------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`           | Yes                 | Yes (same origin)                                  | Apps built for a path prefix, such as the guestbook                                                                                          |
| `dedicated-port` | Yes                 | Yes. Cookies are scoped to the host, not the port. | Third-party apps that need the root path, such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon") |
| `host`           | No: needs the name  | Not used: the app has its own sign-in              | Apps that need the root path and their own name, such as GoToSocial at `<name>.<hash>.idknet`, on the admin door at port 443                |

Your devices reach a `host` service on the admin door. Friends' nodes reach it on the friends' door only when it has egress `peers`, such as GoToSocial; a web client, such as Phanpy, is for you only. The `/<name>/` path proxy does not reach it. On the Services page, "A name of its own" adds one. In the easy mode it gets a public name, and the list shows it. The [Proxy](../proxy/README.md "proxy") page says how the door routes it. Host subdomains under Duck DNS are a design idea only. The host-only cookie does not reach a subdomain.

</details>

<details>
<summary>Why it works this way</summary>

**Assume a third-party service can be compromised.** The goal is containment. A hostile service must never mint idk-net sessions, impersonate peers or the node, read other services' data, or use the node to sign requests.

**The credential boundary.** Never give a third-party service the session secret, the encryption secret, or the identity or CA keys. The gateway ends idk-net auth at the door and removes `idk_session` before it forwards to a third-party upstream. Third-party apps keep their own cookies. Because cookies are scoped to the host and not the port, the gateway ignores every cookie except `idk_session`.

**Known risk: the cookie jar handoff.** On a real phone, the installed app and the browser tab that opens a service can have separate cookie jars (iOS standalone apps do). Then the device session cookie does not reach the tab. The planned fallback is a one-time ticket link: a device-signed request returns a single-use token, and the door exchanges it for a session in that browser.

**A name of its own, not a path prefix.** Apps such as Mastodon and GoToSocial put their pages, API, and sign-in at `/` and cannot live under `/<name>/`. A `host` service gets its own origin at `<name>.<hash>.idknet`, which the door's wildcard certificate already covers. Your computer finds the name through its hosts file for now, and through the WireGuard tunnel later. The dedicated-port door stays as an option for an app that must work with a raw IP.

**The door is yours only.** It needs a session from the admin door or a trusted device, never a friend's node and never the public. A native app that cannot carry that session would need a per-service public mode guarded only by the app's own login. That is a loud opt-in for one service, never a default.

**The node is not a general proxy.** For a service that someone else hosts, the node does nothing. The app never proxies general web traffic. The personal CA signs names under the node's own hash, and, for the egress door and the planned browser relay, a trusted friend's `<friendhash>.idknet` names. It never signs a name outside `.idknet` that the node does not own, and a friend's leaf is served only inside the node or on the owner listener.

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
