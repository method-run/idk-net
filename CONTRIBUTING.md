---
id: contributing
title: Contributing
summary: Install, test, and change the code. Read it before you send a change.
parent: guides
kind: guide
order: 7
tags: [system/guides/contributing]
---
# Contributing to idk-net

## Prerequisites

- **Node.js 24+** (see `engines` in the root `package.json`). A node needs ML-DSA, which Node 22 does not have. The Docker images run Node 24.
- **Docker + Docker Compose** (for running a node; not needed just to run tests)

## Install

The servers are npm workspaces; the three clients are separate packages, so install each one:

```bash
npm install
npm --prefix gateway/client install
npm --prefix services/guestbook/client install
npm --prefix services/messenger/client install
```

## The core commands

Run from the repo root:

```bash
npm test         # Vitest across the server workspaces — mock-based, NO database needed
npm run typecheck # tsc --noEmit across the servers and the clients
npm run lint      # eslint across the repo
npm run build     # tsc build of the server workspaces
```

Build the clients (Vite) separately when you need their bundles:

```bash
npm --prefix gateway/client run build
npm --prefix services/guestbook/client run build
npm --prefix services/messenger/client run build
```

The gateway client and the messenger client have their own tests: `npm --prefix gateway/client test` and `npm --prefix services/messenger/client test`.

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on each pull request, again in the merge queue, and on each push to `main`. Its jobs run at the same time:

- Lint, format, and docs, on Node 24.
- Typecheck and build, for the servers and the three clients, on Node 24.
- Tests on Node 24, for the servers, the gateway client, and the messenger client.

`npm run ci` runs the same steps on your machine.

## Running a node

```bash
cp .env.example .env
echo "IDK_JWT_SECRET=$(openssl rand -hex 32)" >> .env   # required — the node won't start without it
docker compose build
docker compose up -d
```

Open <https://localhost:8444/admin/>, click through the certificate warning, and create your owner password. Port 8444 is the admin door; never forward it.

- **Database migrations run automatically at server startup** (`runMigrations` in `gateway/server/src/index.ts`) — there is no separate migrate step.
- **Local development without Docker:** see [docs/NON_DOCKER_SETUP.md](docs/NON_DOCKER_SETUP.md).
- **Local dev with `npm --prefix gateway/server run dev`:** the gateway/server `dev` script sets `IDK_DEV=1`, which relaxes the production secret requirement so you don't need to set one.

## Upgrading a node that ran with the old default secret

Earlier builds fell back to a **public placeholder** `JWT_SECRET` when none was set. A node that ran that way encrypted its identity/TLS keys under that public value, so it was never actually secure. The node now refuses that default at boot, and setting a *new* strong secret means the old encrypted keys can no longer be decrypted — the node will fail to start with a decryption error.

Because such a node was never secure, the supported recovery is to **reset and re-onboard**:

```bash
docker compose down -v        # wipes DB volumes (deletes the old, insecure identity)
echo "IDK_JWT_SECRET=$(openssl rand -hex 32)" >> .env   # a strong secret
docker compose up -d          # generates a fresh identity — then re-add your peers
```

Nodes that already ran with a **real** (non-placeholder) `IDK_JWT_SECRET` are unaffected: their data keeps decrypting (the encryption secret still falls back to it).

## Environment variables

`.env.example` is the source of truth and is kept in sync with `docker-compose.yml`. Key ones:

| Variable | Required | Notes |
| --- | --- | --- |
| `IDK_JWT_SECRET` | Yes (prod) | Signs admin sessions. Generate with `openssl rand -hex 32`. Refused if missing/default/<32 chars (unless `IDK_DEV=1`). |
| `IDK_ENCRYPTION_SECRET` | No | At-rest encryption key. Falls back to the session secret; set it separately for stronger key separation. |
| `IDK_PORT` / `IDK_HTTPS_PORT` | No | Default 8080 / 8443. Forward 8443 for cross-network peering. |
| `IDK_NODE_URL` | No | Seeds the contact card on first boot; overridable in Settings. |
| `IDK_WG_PORT` | No | Default 51820. The owner tunnel's UDP port. Forward it on your router. After a change, revoke each device and add it again. |
| `IDK_WG_SUBNET_BASE` | No | Default `10.77.0`. The tunnel's private /24; the node is `.1`. It must not overlap the node's networks. After a change, revoke each device and add it again. |
| `IDK_WG_DNS_UPSTREAM` | No | Empty by default: the tunnel DNS sends names that are not `.idknet` to the node's own resolver. Set servers, comma-separated, to use them instead. |

## Migrations & schema changes

Schema lives in `gateway/server/src/db/schema.ts` (and the guestbook's and the messenger's own `db/schema.ts`). After editing it, generate a migration with Drizzle Kit from the relevant workspace:

```bash
npm --prefix gateway/server exec drizzle-kit generate
```

Commit the generated SQL under `drizzle/`. Migrations apply on the next server start.

## Code conventions

See [CLAUDE.md](CLAUDE.md) for the house style (doc-comment format, the `_test` export pattern for testable internals, `test-helpers.ts` placement, blank-line rules). `npm run lint` enforces the mechanical parts.

Prettier formats the code, with the settings in [.prettierrc.json](.prettierrc.json). `npm run format` formats every file, and `npm run format:check` runs in the pre-push hook and in CI. Markdown is left alone, because idk-plans writes parts of the docs pages. Set your editor to format on save:

- VS Code or VSCodium: install the Prettier extension (`esbenp.prettier-vscode`). Then set `"editor.formatOnSave": true` and `"editor.defaultFormatter": "esbenp.prettier-vscode"`.
- [.editorconfig](.editorconfig) covers the files that Prettier skips: two-space indents, no trailing spaces, and a final newline. Your editor may need its EditorConfig extension.

## A second node for testing

To test friends, invites, and blocking with one machine, run a second node next to yours with `npm run node-b -- up -d --build`. See [Two nodes on one machine](./docs/TWO_NODES_ONE_MACHINE.md "two-nodes-one-machine").

## Cleanup

```bash
docker compose down       # stop
docker compose down -v    # stop and delete all database volumes (full reset)
```

## Docs and progress

The architecture docs are Markdown pages next to the code, in the idk-plans format: each page has an `id` and a `parent`, and progress comes only from task checkboxes (`[ ]` todo, `[/]` doing, `[x]` done, `[>]` deferred, `[-]` dropped). Mark a blocked task by adding `#blocked` and the reason to an open task.

- When you finish work, tick its task on the page that owns it. When you start new work, add tasks there first.
- Link to other pages by id: `[trust store][trust-store]`. Do not write link targets; `npm run docs:fix` writes them, with the child-page sections.
- The Markdown files have no progress counts, so two branches that tick different tasks do not conflict. `npm run docs:tree`, the website, and `PROGRESS.md` show the counts. `docs:fix` writes `PROGRESS.md` at the repo root, for reading in an editor or Obsidian; git ignores it.
- `npm run docs:check` runs in CI.
- Hooks: `git config core.hooksPath .githooks` turns them on. Before each commit, `fix` updates the generated doc sections. Before each push, the hook runs the quick checks: the docs check, lint, formatting, and the server tests. CI runs the rest. `git push --no-verify` skips it once.
- `npm run docs:site` builds the website into `_site/`. `npm run docs:publish` builds it from your checkout and pushes it to the `pages` branch, which GitHub Pages serves; run it from `main` when you want the site updated now. The Docs site workflow does the same on a hosted runner after each landing on `main`. Its look comes from `theme/idk-net.inputs.json`, an [idk-themetron](https://www.npmjs.com/package/@method-run/idk-themetron) inputs file named in `idk-plans.config.json` as `site.theme`. To change the look, open the file in the [themetron playground](https://method-run.github.io/idk-themetron/), download the inputs again, and replace it. The same file can theme idk-net's own pages later.
