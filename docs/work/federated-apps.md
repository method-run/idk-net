---
id: work-federated-apps
title: Federated apps
summary: Host a social app on your node that follows your friends' apps and no one else's. Milestones only, until it starts.
parent: work
kind: plan
order: 7
aliases: [Federated apps]
tags: [system/work/work-federated-apps, work/work-federated-apps]
---
# Federated apps

A social app runs on your node under your `.idknet` name. It can follow, boost, and reply with your friends' apps, and the network lets it reach no one else. Nothing of this is built. The design and its open questions are on the [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") page. The milestones below are the shape of the work, not a plan yet. They get finer when the stream starts.

**Waits for:** [Hosting apps](./hosting-apps.md "work-hosting-apps") and [Reach your own apps by name](./owner-access.md "work-owner-access"). **Unblocks:** nothing.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Run one real app, GoToSocial, at its `.idknet` name on a computer at home, with no code changes to the app | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
| 2 | Back up the app's data and restore it | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
| 3 | Prove that a signed federation message survives the trip between two nodes | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
| 4 | Lock the app's network, so it reaches friends' apps and nothing else | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
| 5 | Let two friends' apps follow each other, and stop when one blocks the other | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
| 6 | Post from a phone, at home and on the road | [Owner access](../features/owner-access.md "owner-access") |
| 7 | One-click install, if it earns its place | [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon") |
