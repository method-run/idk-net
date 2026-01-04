# IDK-Net

This project doesn't have a brand name yet, so idk-net is a placeholder.

The high-level goal is to create a private and personal social internet, by helping random people easily run their own social media, file sharing, music hosting, distritbuted backup computers.

We hope to achieve this by creating software and providing selling it optionally pre-installed on low cost hardware that's as plug and play as possible.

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

I haven't worked out all the kinks, but a few pillars of the plan are these:

- Something like Gnu DNS (GNS) for federated domain management and discovery, with the caveat that domain access should be restricted to only known users.
- Various existing federated open source projects that are alternatives to existing big tech social online services, like Mastodon, Peertube, Syncthing, Bluesky.
- No dependency on centralized systems.
