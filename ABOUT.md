---
id: vision
title: Vision
summary: Why idk-net exists, and the experience that it should give people.
parent: idk-net
kind: reference
order: 0
tags: [system/vision]
---
# IDK-Net

This project doesn't have a brand name yet, so idk-net is a placeholder.

The high-level goal is to create a private and personal social internet, by helping random people easily run their own social media, file sharing, music hosting, and distributed backup computers.

We hope to achieve this by creating software and, optionally, selling it pre-installed on low-cost hardware that's as plug and play as possible.

## What it is, in one breath

The pitch is still being worked. These are the current framings. They overlap on purpose: the first says what it is, the second says how the sharing works, and the third says why it is safe.

- A side internet where "the cloud" is your and your friends' computers. You opt in to sharing the hosting of the services and apps you want to use.
- A global cooperative of the web services you use, shared among people you actually know, with no big-tech owner and no middlemen.
- A robust, private layer of the internet where you decide who can interact with you.

The thing none of the alternatives say: people host for each other, not only for themselves, and the circle is people you know.

## The hoped-for user experience

- A person sick of ads, misinformation, or the enshittification of the internet finds this project online.
- They buy a low-cost small computer, on the scale of a beefy Raspberry Pi or similar.
- They plug it into their home internet modem or router and open a companion app on their phone.
- They select from a list of services like:
  - Social media in image, video, or traditional text post flavors (think Instagram, Youtube, or Twitter).
  - Online file sharing (think Dropbox).
  - Distributed file backups (think Syncthing).
  - All these services are using open source existing federated systems, so it's relatively easy for developers to integrate e.g. Peertube, Pixelfed, or Mastodon as new options that the person can host using this project.
  - If Bob and Alice both have Mastodon installed on their personal servers, and they become friends (peers), their Mastodon instances can talk to one another.
- They can see installation progress from their phone, and, once setup is complete, can create their own username and start using the services.
- Users can easily add additional external storage to their hardware in a plug and play way, to support more video or large file content.
- Most importantly, their phone locally stores an ID and URL kind of like a contact card. They can share this contact card with other people IRL as a sort of "friend request".
- Only friends who have the service owner's contact info and have been accepted as friends will be able to access the services.
- Importantly, for other people who run services using the same software, accepting a friend request will also have each person's services join a network of services. These individuals will form part of a broader but still access-controlled internet. This may enable features like social discovery, in addition to distributed private backups of important files on each others' physical hardware.
- No one without a personal connection can access a user's content.

## A little about the mechanism

A few pillars of the plan:

- A name that nobody assigns. Each node makes its own key pair, and a fingerprint of the public key is its `.idknet` name. Friends swap contact cards to find each other, and names resolve only on the nodes that know them. [How it works](./docs/how-it-works.md "how-it-works") tells the story in plain language.
- Existing federated open-source projects as the apps, such as Mastodon, PeerTube, Pixelfed, and Syncthing, hosted on the node and talking only along friendships.
- No dependency on centralized systems.

## Principles

These principles come from how the project is built, not only from what the docs say. When a change conflicts with one of them, the principle wins, or the change says why.

1. **No central dependency.** Every convenience that adds an outside service is optional and can be removed: Duck DNS, public-IP lookup, UPnP, tunnels. A node works without all of them.
2. **Each step ships whole.** A "demo" slice is real software: schema, service, client, tests, and docs land together.
3. **Security and correctness come first.** See [Security](./docs/concerns/security.md "security").
4. **Tests prove behavior.** New behavior comes with tests that fail without it.
5. **Decisions are written down.** Each concept's page says why it works the way it does, and what it would cost to change.

<details>
<summary>Where these principles come from</summary>

They come from a review of the code and its history in July 2026. The review found that anti-centralization is the value that a refactor must least erode. For example, the tunnel guide prefers TCP passthrough, which keeps certificate pinning, over HTTP relays, which require trust in the relay operator. Free outside services may be supported, but only when the admin chooses them, and all of them must meet the same ethical bar.

</details>
