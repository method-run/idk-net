# Handoff

This file used to be the running status log. It is not any more. Status now lives in the architecture map, which the idk-plans tool keeps current, so nothing here can go stale.

**Start at [README.md](README.md).** It is the root of the map: what a node is, how the code is laid out, and the same pages arranged by feature and by concern, each with its progress.

**To see where the work stands,** run:

```bash
npm run docs:tree                    # the whole map with progress
npm run docs:tree -- --tree feature  # by what a user can do
npm run docs:tree -- --tree concern  # by cross-cutting concern
```

**To find a specific thing:**

- How a part works, and why: the `README.md` in that part's directory, for example [gateway/server/src/proxy/README.md](gateway/server/src/proxy/README.md). Open the "How it works" and "Why it works this way" sections.
- What is planned for a feature, and its decisions: [docs/features/](docs/features/). The social and federation work is [mastodon.md](docs/features/mastodon.md); reaching your own services at `.idknet` is [owner-access.md](docs/features/owner-access.md).
- Security as a whole: [docs/concerns/security.md](docs/concerns/security.md).
- How to run, connect, and test a node: [docs/README.md](docs/README.md) lists the guides.
- How to work on the code and the docs: [CONTRIBUTING.md](CONTRIBUTING.md), and the "Architecture docs" section of [CLAUDE.md](CLAUDE.md).

**If you are an agent,** read the page that owns the module before you change it, tick tasks on that page when you finish, add new tasks there rather than in a plan file, and run `npm run docs:fix` then `npm run docs:check` before you stop. Do not add status to this file.

The old content of this file was checked against the map on 2026-10-25. Everything it recorded is on a page above, or in git history (`git log -- HANDOFF.md`).
