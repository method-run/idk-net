---
id: work-on-the-road
title: Take it on the road
summary: Enroll your phone as a trusted device at home, then use your node from anywhere with an installable app.
parent: work
kind: plan
order: 4
aliases: [Take it on the road]
tags: [system/work/work-on-the-road, work/work-on-the-road]
---
# Take it on the road

Your phone gets its own key. You enroll it at home with a one-time code from the dashboard. After that, the phone signs its own requests, and your password never leaves the house. The dashboard installs on the phone as an app. Away from home, the app shows a smaller screen with the safe actions: open your services, invite a friend, and tell the node its new address.

The old enrollment path, where a helper on the host vouched that the phone was on the home network, does not land. The one-time code replaced it before it shipped.

**Waits for:** [Admin on its own door](./admin-door.md "work-admin-door"), because enrollment happens on that door, and [Personal certificate authority](./personal-ca.md "work-personal-ca"), because the phone must trust the node first. **Unblocks:** [Hosting apps](./hosting-apps.md "work-hosting-apps"), for the list of services the phone can open.

| Order | Milestone | Owner |
|---|---|---|
| 1 | Check a device's signature, and keep the list of enrolled devices | [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices") |
| 2 | Let a device log in, with a session that can do less than yours | [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices") |
| 3 | Issue one-time enrollment codes from the dashboard | [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices") |
| 4 | Keep a device key in the app, and sign its requests | [Mobile app (PWA)](../features/mobile-pwa.md "mobile-pwa") |
| 5 | Install the dashboard as an app, and open it when the node is away | [Mobile app (PWA)](../features/mobile-pwa.md "mobile-pwa") |
| 6 | Show the on-the-road screen | [Mobile app (PWA)](../features/mobile-pwa.md "mobile-pwa") |
| 7 | Enroll a phone from the dashboard and the app | [Mobile app (PWA)](../features/mobile-pwa.md "mobile-pwa") |
