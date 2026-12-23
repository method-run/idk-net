# idk-net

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
- [Gateway](./gateway/README.md "gateway"): The front door of your node. It proves who you are, decides who may come in, and sends each request to the right place.
- [Workstreams](./docs/work/README.md "work"): The work we are about to do, cut into independent streams, with the order they land in and what each one waits for.
- [Services](./services/README.md "services"): The apps and helpers that run next to the gateway. Apps are what you and your friends use. Helpers make your node easier to reach.
- [DNS](./dns/README.md "dns"): Resolves the private .idknet names inside your node. Every .idknet name points to the gateway, so a service can call a friend's service by name.
- [Security](./docs/concerns/security.md "security"): Explains how your node decides who may do what. It covers the three ways to prove identity, what a trusted peer may use, and how secrets stay apart.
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

The npm workspaces are `gateway/server`, `services/guestbook/server`, `services/messenger/server`, and `services/lan-sidecar`. The three clients have their own lockfiles. See [Contributing](./CONTRIBUTING.md "contributing") for install and test commands.

Tech stack: TypeScript, Fastify 5, React 19 with TanStack Router, PostgreSQL with Drizzle ORM, Ed25519 (`@noble/ed25519`), TLS certificates (`@peculiar/x509`), argon2id, Docker Compose, CoreDNS, Vitest, and Playwright.

</details>

## Other views

The same pages, arranged by what you can do and by cross-cutting concern.

<!-- idk-plans:trees:start (generated) -->
**Features**

- Apps
  - [Federated apps (Mastodon-style social)](./docs/features/mastodon.md "mastodon")
  - [Guestbook](./services/guestbook/README.md "guestbook")
  - [Messenger](./services/messenger/README.md "messenger")
- Connect
  - [Add a friend](./docs/features/add-a-friend.md "add-a-friend")
    - [Peer RPC](./gateway/server/src/peer-rpc/README.md "peer-rpc")
    - [Trust store](./gateway/server/src/trust-store/README.md "trust-store")
  - [Address updates and gossip](./docs/features/gossip.md "gossip")
  - [Network connectivity](./docs/features/network-connectivity.md "network-connectivity")
    - [Network helpers](./gateway/server/src/net/README.md "net")
    - [UPnP sidecar](./services/upnp/README.md "upnp-sidecar")
  - [Owner access](./docs/features/owner-access.md "owner-access")
    - [Owner tunnel](./gateway/server/src/owner-tunnel/README.md "owner-tunnel")
- Safety
  - [Backup and restore](./docs/features/backup-restore.md "backup-restore")
- Setup
  - [First-boot setup](./docs/features/first-boot-setup.md "first-boot-setup")
  - [Mobile app (PWA)](./docs/features/mobile-pwa.md "mobile-pwa")
    - [Admin dashboard](./gateway/client/README.md "admin-dashboard")
    - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices")

**Concerns**

- [Security](./docs/concerns/security.md "security")
  - Input safety
  - [Owner authentication](./gateway/server/src/auth/README.md "owner-auth")
    - [Admin door](./docs/features/admin-door.md "admin-door")
    - [Owner access](./docs/features/owner-access.md "owner-access")
    - [Owner tunnel](./gateway/server/src/owner-tunnel/README.md "owner-tunnel")
    - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices")
  - Peer auth
    - [Crypto](./gateway/server/src/crypto/README.md "crypto")
    - [Identity](./gateway/server/src/identity/README.md "identity")
    - [Proxy](./gateway/server/src/proxy/README.md "proxy")
    - [Trust store](./gateway/server/src/trust-store/README.md "trust-store")
  - Secrets
  - Transport
    - [Let's Encrypt](./gateway/server/src/tls/letsencrypt.md "letsencrypt")
    - [TLS certificates](./gateway/server/src/tls/README.md "tls")
- Data safety
  - [Backup and restore](./docs/features/backup-restore.md "backup-restore")
- Privacy
- Reachability
  - [DNS](./dns/README.md "dns")
  - [Address updates and gossip](./docs/features/gossip.md "gossip")
  - [LAN sidecar](./services/lan-sidecar/README.md "lan-sidecar")
  - [Network connectivity](./docs/features/network-connectivity.md "network-connectivity")
  - [Network helpers](./gateway/server/src/net/README.md "net")
  - [Notifications](./gateway/server/src/notification/README.md "notifications")
  - [UPnP sidecar](./services/upnp/README.md "upnp-sidecar")

**Workstreams**

- [Admin on its own door](./docs/work/admin-door.md "work-admin-door")
  - [Admin door](./docs/features/admin-door.md "admin-door")
- [Personal certificate authority](./docs/work/personal-ca.md "work-personal-ca")
  - [LAN sidecar](./services/lan-sidecar/README.md "lan-sidecar")
  - [TLS certificates](./gateway/server/src/tls/README.md "tls")
- [No-install path](./docs/work/public-certificate.md "work-public-certificate")
  - [Let's Encrypt](./gateway/server/src/tls/letsencrypt.md "letsencrypt")
- [Take it on the road](./docs/work/on-the-road.md "work-on-the-road")
  - [Mobile app (PWA)](./docs/features/mobile-pwa.md "mobile-pwa")
  - [Trusted devices](./gateway/server/src/device-rpc/README.md "trusted-devices")
- [Hosting apps](./docs/work/hosting-apps.md "work-hosting-apps")
  - [Service registry](./gateway/server/src/services/README.md "service-registry")
- [Reach your own apps by name](./docs/work/owner-access.md "work-owner-access")
  - [Owner access](./docs/features/owner-access.md "owner-access")
- [Federated apps](./docs/work/federated-apps.md "work-federated-apps")
  - [Federated apps (Mastodon-style social)](./docs/features/mastodon.md "mastodon")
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

**On a Mac with Docker Desktop,** turn on Settings → Advanced → "Allow privileged port forwarding to external machines", then choose Apply & restart. Without it, Docker opens port 443 only for the Mac itself, so your phone and other devices can not open your apps by name. The setting covers every container, so publish another container's low port as `127.0.0.1:80:80` if it must stay on the Mac. A Linux node does not need this step.

The node starts again by itself when Docker starts, unless you stopped it with `docker compose stop` or `down`. On a Mac, also turn on Settings → General → "Start Docker Desktop when you sign in to your computer", so the node comes back after the Mac restarts.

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
