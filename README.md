# idk-net

<!-- idk-plans:progress:start (generated) -->
◐ 55% (270/486) · 2 blocked · 29 deferred · 46 dropped
<!-- idk-plans:progress:end -->

A private, peer-to-peer internet. Each person runs their own node. Only the friends you accept can reach your services. There are no central servers and no accounts on someone else's platform.

Read the [Vision](./ABOUT.md "vision") for why the project exists. Read [How it works](./docs/how-it-works.md "how-it-works") for the story of how the pieces fit together, in plain language. Read on for the map of how it is built.

## How a node is built

A node has a **gateway** and one or more **services**. The gateway proves who you are, keeps the list of people you trust, and checks every request. Services are apps, such as a guestbook, that your friends use through the gateway.

```mermaid
flowchart LR
  peer((Friend's node)) -- signed HTTPS --> gateway
  you((You)) -- admin and apps --> gateway
  gateway[Gateway] --> services[Services]
  gateway --> dns[DNS]
  security{{Security}} -.- gateway
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Gateway](./gateway/README.md "gateway") · [Services](./services/README.md "services") · [DNS](./dns/README.md "dns") · [Security](./docs/concerns/security.md "security")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Vision](./ABOUT.md "vision"): Why idk-net exists, and the experience that it should give people.
- [How it works](./docs/how-it-works.md "how-it-works"): The story of how the pieces fit together, for a person who will run a node, not change the code.
- [Gateway](./gateway/README.md "gateway"): The front door of your node. It proves who you are, decides who may come in, and sends each request to the right place. ◐ 56% (246/433) · 17 deferred · 43 dropped
- [Workstreams](./docs/work/README.md "work"): The work we are about to do, cut into independent streams, with the order they land in and what each one waits for.
- [Services](./services/README.md "services"): The apps and helpers that run next to the gateway. Apps are what you and your friends use. Helpers make your node easier to reach. ◐ 8% (2/25) · 12 deferred · 2 dropped
- [DNS](./dns/README.md "dns"): Resolves the private .idknet names inside your node. Every .idknet name points to the gateway, so a service can call a friend's service by name. ● 100% (1/1)
- [Security](./docs/concerns/security.md "security"): Explains how your node decides who may do what. It covers the three ways to prove identity, what a trusted peer may use, and how secrets stay apart. ◐ 77% (21/27) · 2 blocked · 1 dropped
- [Glossary](./docs/glossary.md "glossary"): The words that idk-net uses in its own way, and the pictures we use to explain them. Other pages link here with a small [?] after a word.
- [Guides](./docs/README.md "guides"): Step-by-step instructions for running, connecting, and changing a node.
<!-- idk-plans:children:end -->

<details>
<summary>How the code is laid out</summary>

| Path | What it is |
|---|---|
| `gateway/server` | Gateway API: Fastify and TypeScript |
| `gateway/client` | Admin dashboard: React and TanStack Router. A phone app is planned; see [Mobile app (PWA)](./docs/features/mobile-pwa.md "mobile-pwa"). |
| `services/*` | Hosted services and helper sidecars, each with its own database |
| `dns/` | CoreDNS configuration for `.idknet` names |
| `docs/` | Guides, feature pages, and concern pages |

Only `gateway/server` and `services/guestbook/server` are npm workspaces. The two clients have their own lockfiles. See [Contributing](./CONTRIBUTING.md "contributing") for install and test commands.

Tech stack: TypeScript, Fastify 5, React 19 with TanStack Router, PostgreSQL with Drizzle ORM, Ed25519 (`@noble/ed25519`), TLS certificates (`@peculiar/x509`), argon2id, Docker Compose, CoreDNS, Vitest, and Playwright.

</details>

## Other views

The same pages, arranged by what you can do and by cross-cutting concern.

<!-- idk-plans:trees:start (generated) -->
**Features** ◐ 47% (168/353) · 25 deferred · 40 dropped

- Apps ○ 0% (0/21) · 12 deferred · 1 dropped
  - [Federated apps (Mastodon-style social)](./docs/features/mastodon.md "mastodon") ○ 0% (0/20) · 12 deferred · 1 dropped
  - [Guestbook](./services/guestbook/README.md "guestbook") ○ 0% (0/1)
- Connect ◐ 55% (87/157) · 3 deferred · 22 dropped
  - [Add a friend](./docs/features/add-a-friend.md "add-a-friend") ● 100% (33/33) · 5 dropped
    - [Peer RPC](./gateway/server/src/peer-rpc/README.md "peer-rpc") ● 100% (8/8)
    - [Trust store](./gateway/server/src/trust-store/README.md "trust-store") ● 100% (2/2)
  - [Address updates and gossip](./docs/features/gossip.md "gossip") ◐ 46% (22/47) · 7 dropped
  - [Network connectivity](./docs/features/network-connectivity.md "network-connectivity") ◐ 57% (30/52) · 3 deferred · 10 dropped
    - [Network helpers](./gateway/server/src/net/README.md "net") ○ 0% (0/2) · 1 deferred
    - [UPnP sidecar](./services/upnp/README.md "upnp-sidecar") ● 100% (1/1)
  - [Owner access](./docs/features/owner-access.md "owner-access") ◐ 8% (2/25)
- Safety ○ 0% (0/40)
  - [Backup and restore](./docs/features/backup-restore.md "backup-restore") ○ 0% (0/40)
- Setup ◐ 60% (81/135) · 10 deferred · 17 dropped
  - [First-boot setup](./docs/features/first-boot-setup.md "first-boot-setup") ◐ 42% (16/38) · 10 deferred · 6 dropped
  - [Mobile app (PWA)](./docs/features/mobile-pwa.md "mobile-pwa") ◐ 67% (65/97) · 11 dropped
    - [Admin dashboard](./gateway/client/README.md "admin-dashboard") ◐ 42% (6/14) · 1 dropped
    - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices") ◐ 85% (18/21) · 2 dropped

**Concerns** ◐ 54% (170/312) · 2 blocked · 6 deferred · 25 dropped

- [Security](./docs/concerns/security.md "security") ◐ 68% (115/168) · 2 blocked · 3 deferred · 7 dropped
  - Input safety
  - [Owner authentication](./gateway/server/src/auth/README.md "owner-auth") ◐ 46% (24/52) · 2 dropped
    - [Admin door](./docs/features/admin-door.md "admin-door") ● 100% (3/3)
    - [Owner access](./docs/features/owner-access.md "owner-access") ◐ 8% (2/25)
    - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices") ◐ 85% (18/21) · 2 dropped
  - Peer auth ◐ 55% (15/27) · 2 deferred · 1 dropped
    - [Crypto](./gateway/server/src/crypto/README.md "crypto") ◐ 84% (11/13) · 2 deferred · 1 dropped
    - [Identity](./gateway/server/src/identity/README.md "identity") ◐ 12% (1/8)
    - [Proxy](./gateway/server/src/proxy/README.md "proxy") ◐ 25% (1/4)
    - [Trust store](./gateway/server/src/trust-store/README.md "trust-store") ● 100% (2/2)
  - Secrets
  - Transport ◐ 88% (55/62) · 1 deferred · 3 dropped
    - [Let's Encrypt](./gateway/server/src/tls/letsencrypt.md "letsencrypt") ◐ 84% (21/25) · 1 dropped
    - [TLS certificates](./gateway/server/src/tls/README.md "tls") ◐ 91% (34/37) · 1 deferred · 2 dropped
- Data safety ○ 0% (0/40)
  - [Backup and restore](./docs/features/backup-restore.md "backup-restore") ○ 0% (0/40)
- Privacy
- Reachability ◐ 52% (55/104) · 3 deferred · 18 dropped
  - [DNS](./dns/README.md "dns") ● 100% (1/1)
  - [Address updates and gossip](./docs/features/gossip.md "gossip") ◐ 46% (22/47) · 7 dropped
  - [LAN sidecar](./services/lan-sidecar/README.md "lan-sidecar") ◐ 33% (1/3) · 1 dropped
  - [Network connectivity](./docs/features/network-connectivity.md "network-connectivity") ◐ 59% (29/49) · 2 deferred · 10 dropped
  - [Network helpers](./gateway/server/src/net/README.md "net") ○ 0% (0/2) · 1 deferred
  - [Notifications](./gateway/server/src/notification/README.md "notifications") ● 100% (1/1)
  - [UPnP sidecar](./services/upnp/README.md "upnp-sidecar") ● 100% (1/1)

**Workstreams** ◐ 61% (126/204) · 14 deferred · 15 dropped

- [Admin on its own door](./docs/work/admin-door.md "work-admin-door") ● 100% (3/3)
  - [Admin door](./docs/features/admin-door.md "admin-door") ● 100% (3/3)
- [Personal certificate authority](./docs/work/personal-ca.md "work-personal-ca") ◐ 87% (35/40) · 1 deferred · 3 dropped
  - [LAN sidecar](./services/lan-sidecar/README.md "lan-sidecar") ◐ 33% (1/3) · 1 dropped
  - [TLS certificates](./gateway/server/src/tls/README.md "tls") ◐ 91% (34/37) · 1 deferred · 2 dropped
- [No-install path](./docs/work/public-certificate.md "work-public-certificate") ◐ 84% (21/25) · 1 dropped
  - [Let's Encrypt](./gateway/server/src/tls/letsencrypt.md "letsencrypt") ◐ 84% (21/25) · 1 dropped
- [Take it on the road](./docs/work/on-the-road.md "work-on-the-road") ◐ 71% (59/83) · 10 dropped
  - [Mobile app (PWA)](./docs/features/mobile-pwa.md "mobile-pwa") ◐ 66% (41/62) · 8 dropped
  - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices") ◐ 85% (18/21) · 2 dropped
- [Hosting apps](./docs/work/hosting-apps.md "work-hosting-apps") ◐ 75% (6/8) · 1 deferred
  - [Service registry](./gateway/server/src/services/README.md "service-registry") ◐ 75% (6/8) · 1 deferred
- [Reach your own apps by name](./docs/work/owner-access.md "work-owner-access") ◐ 8% (2/25)
  - [Owner access](./docs/features/owner-access.md "owner-access") ◐ 8% (2/25)
- [Federated apps](./docs/work/federated-apps.md "work-federated-apps") ○ 0% (0/20) · 12 deferred · 1 dropped
  - [Federated apps (Mastodon-style social)](./docs/features/mastodon.md "mastodon") ○ 0% (0/20) · 12 deferred · 1 dropped
<!-- idk-plans:trees:end -->

## Quick Start (Local)

```bash
git clone https://github.com/method-run/idk-net.git
cd idk-net
cp .env.example .env

# Set a strong session secret — the node refuses to start without one:
echo "IDK_JWT_SECRET=$(openssl rand -hex 32)" >> .env

docker compose build
docker compose up -d
```

Open https://localhost:8444/admin/ from a device on your home network and create your owner password. Your browser warns about the certificate, because the node made it itself. Click through. Port 8444 is the admin door. Never forward it on your router; see [Admin door](./docs/features/admin-door.md "admin-door").

Then read **[docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)** — first boot, your contact card, adding a friend, using the guestbook, and what to do when something looks wrong.

For every guide, see [Guides](./docs/README.md "guides"). Can't or don't want to use Docker? See **[docs/NON_DOCKER_SETUP.md](docs/NON_DOCKER_SETUP.md)** for running the node directly on the host. Slower path, expects familiarity with Node.js and PostgreSQL.

## Cross-Network Setup

Want to connect two nodes on different home networks? See **[docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md)** for a step-by-step guide you can follow with a friend.

## About these docs

Each page in this map is a Markdown file next to the code that it describes. The idk-plans tool (a dev dependency) checks the pages and writes the progress and link sections. Progress comes only from task checkboxes on the pages; parents add up their children.

```bash
npx idk-plans tree                 # the map, with progress
npx idk-plans tree --tree feature  # by feature
npx idk-plans check                # find broken links and stale sections
npx idk-plans fix                  # update generated sections
```
