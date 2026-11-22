---
id: work
title: Workstreams
summary: The work we are about to do, cut into independent streams, with the order they land in and what each one waits for.
parent: idk-net
kind: plan
order: 2
aliases: [Workstreams]
tags: [system/work]
---
# Workstreams

A workstream is one line of work that a person can take from start to finish without waiting on another line, except where an arrow says so below. Each stream lands as a stack of small pull requests. Each pull request changes a few hundred lines of code, so it is about one day of work.

The tasks live on the pages that own the code, not here. A stream's page lists its milestones in order and points at those pages. Progress rolls up from them. So when you tick a task on the Trusted devices page, the Take it on the road stream moves. The rollups are in the Workstreams list on the [front page](../../README.md "idk-net") and in the Workstreams tab of the site.

Plans get sharper as the work gets closer. Streams that start now have one task per pull request. Streams that start later have milestones only.

```mermaid
flowchart LR
  admin[Admin on its own door] --> cert[Public certificate]
  admin --> road[Take it on the road]
  ca[Personal certificate authority] --> road
  road --> apps[Hosting apps]
  ca --> owner[Reach your own apps by name]
  apps --> owner
  apps --> fedi[Federated apps]
  owner --> fedi
```

An arrow means "must land first". Streams with no arrow into them can start today, side by side.

| Order | Stream | Waits for | Starts |
|---|---|---|---|
| 1 | [Admin on its own door](./admin-door.md "work-admin-door") | nothing | now |
| 1 | [Personal certificate authority](./personal-ca.md "work-personal-ca") | nothing | now |
| 2 | [Public certificate](./public-certificate.md "work-public-certificate") | Admin on its own door | now |
| 3 | [Take it on the road](./on-the-road.md "work-on-the-road") | Admin on its own door, Personal certificate authority | after both land |
| 4 | [Hosting apps](./hosting-apps.md "work-hosting-apps") | Take it on the road, for one small piece | after it lands |
| 5 | [Reach your own apps by name](./owner-access.md "work-owner-access") | Personal certificate authority, Hosting apps | after both land |
| 6 | [Federated apps](./federated-apps.md "work-federated-apps") | Hosting apps, Reach your own apps by name | later |
