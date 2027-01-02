---
id: mobile-pwa
title: Mobile app (PWA)
summary: >-
  Install the admin dashboard on your phone as an app. On the road, a trusted phone
  opens your services, shows your contact card, and scans a friend's card to invite them.
parent: admin-dashboard
parents:
  feature: setup
  work: work-on-the-road
kind: feature
aliases: [PWA, progressive web app, on the road, road mode, Mobile app (PWA)]
tags: [system/gateway/admin-dashboard/mobile-pwa, feature/setup/mobile-pwa, work/work-on-the-road/mobile-pwa]
---

# Mobile app (PWA)

This page is the plan for a phone app. Today the dashboard is a normal web page that you open in a phone browser. It shows your code as a QR code and lets you scan or paste a friend's code, but you can not install it as an app.

The plan: you install the admin dashboard on your phone from your home network. It then opens like a normal app, full-screen, from your home screen.

At home, the app shows the full dashboard. Away from home, a phone that you enrolled as a [trusted device](../../gateway/server/src/device-rpc/README.md "trusted-devices") shows a smaller "on the road" screen<sup>[?](../glossary.md#road-screen "glossary")</sup>. From that screen you can open your services, invite a friend, and tell your node its new address. You can not change admin settings from the road.

If your home address changes, you type the new address into the app. You do not need to enroll the phone again.

<details>
<summary>How it works</summary>

**What the dashboard has today.** It is served at `/admin/` on the admin door (HTTPS 8444) by [app.ts](../../gateway/server/src/app.ts). The Home page shows "My code" as a QR code, with "Share my code" ([Home.tsx](../../gateway/client/src/pages/Home.tsx)). The Friends page has the "Add a friend" box ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx)). [index.html](../../gateway/client/index.html) makes long keys and URLs wrap on narrow screens.

**The device key.** The app can make a P-256 key pair with WebCrypto and keep it in IndexedDB (client `lib/device-key.ts`). The private key is non-extractable: a script in the app can sign with it, but cannot copy it out. `lib/device-rpc.ts` signs a request the way the node checks it, and `lib/gateway-url.ts` keeps the gateway URL this install talks to. The tasks below say which screens use them.

**Install.** The dashboard ships with a web app manifest (`manifest.json`): name `idk-net`, start URL and scope `/admin/`, `display: standalone`, theme color `#1f2933`. Icons: an SVG (any, maskable) and PNGs at 192 and 512 pixels, because Android install prompts want the square PNGs. `index.html` links the manifest and sets the theme color. The `apple-touch-icon` is the SVG.

How to install:

- iPhone (Safari): Share, then *Add to Home Screen*.
- Android (Chrome): menu, then *Install app* or *Add to Home screen*.

**Service worker.** The app registers `sw.js` only in production builds, because it conflicts with Vite hot reload. Offline strategy:

- Navigations: network first. Save a fresh copy of the shell. When offline, or when the node gives no answer in 3 seconds, serve the cached shell. So the installed app opens even when the node can not be reached.
- `/admin/assets/*` (content-hashed build files): cache first.
- Only a good HTML answer replaces the saved shell. A 404 or a JSON error never does.
- All API calls (`/identity`, `/auth`, `/device-rpc`, `/guestbook`, and others): never cached. Auth state and device calls must always be live.
- A new cache name (`idknet-shell-vN`) removes old caches on activate.

**Home address.** You install the app from a stable address, usually a LAN admin address. It keeps the device key and the home address in IndexedDB at that origin. The home address starts as the node's public address, and each sign-in keeps it current. At home, saving the public address in Settings also writes this device's home address, because the road screen does not run while you use the dashboard. Changes go one way, from the node to the device: a device away from home changes only its own copy. When the device can not connect, paste the new address from the node's email into the road screen's "Home address" field. Keep the install address stable with a DHCP reservation for the node: a new local IP is a new origin, with no device key. Device calls go cross-origin to the home address. The node answers with CORS headers, and the signed request is the proof.

**Road mode.** On start, the app looks for a device key first. With one, it shows the road screen (`DeviceView`) at once, and reads `/auth/status` from the install address in the background. When the install address answers, the phone is on the home network, and the road screen shows "You're on your home network" with "Open the dashboard". That button goes to the password sign-in when there is no admin session. On the dashboard, a phone with a device key has a "Road screen" button. The app remembers your last choice in `localStorage` ([App.tsx](../../gateway/client/src/App.tsx)). With no choice saved, a phone at home with an admin session opens the dashboard. Signing out goes back to the road screen. Away from home, the install address can not be reached, so the app gives up on `/auth/status` after 5 seconds; the road screen does not wait for it. The road screen does not need the install address, because it talks to the home address. The road screen signs in with `POST /device-rpc/login`, which sets a device-scope cookie for opening services, says whether the node can be reached, and gives the node's name, public address, and code text. The screen offers four actions: open your services, which the node lists, add a friend, show your code as a QR code, and change this phone's home address. Its Friends page lists your friends, each with whether it has your latest card and a Send card button when not, and the invites that wait, with Retry. The codes the phone holds, and your node's answers for them, are on the Friends page too. The Friends button counts what waits there. Block and Remove stay on the dashboard. Enrollment and the device key are described in [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices").

**The road screen at the bare Duck DNS name.** In the easy mode, the public apps door serves the same app at `https://<duck>.duckdns.org/` (D18 on [Owner access](./owner-access.md "owner-access")). You install it from there, and trust the device there once, at the trust page. The door marks the page, so the app knows it is the road screen only ([road-only.ts](../../gateway/client/src/lib/road-only.ts)). It never asks `/auth/status` or any other admin call, never shows the password sign-in, and does not say "Can not reach your node" only because the admin page is not there. With no device key, it goes to the trust page, which sends it back. With a key, it talks only to its own address: it does not use a saved home address, and has no "Home address" field. Instead of your services, it lists your apps by their public names ([RoadApps.tsx](../../gateway/client/src/pages/RoadApps.tsx)); opening one goes through the door's device check. It links to the admin page at the admin Duck DNS name: "At home: open the admin page". When the node no longer trusts the device, it offers "Trust this device again", which opens the trust page. In a browser tab, it says how to install the app: an Install button where the browser offers one, as on Android; "Tap Share, then Add to Home Screen" on an iPhone or iPad; and the browser's menu elsewhere. The service worker saves only a good HTML page as the app. When the saved app is this road screen and its address answers 404, the app says: "This address no longer opens your node. Open your node's admin page at home to find its address." The address is the bare Duck DNS name with the outside port, so a change of either one means the device must be trusted again. In Settings, Trusted devices links to this road screen. The private mode does not change.

**Codes and QR.** "My code" shows your code text as a QR code, a "Share my code" button, and the code as text ([MyCode.tsx](../../gateway/client/src/pages/MyCode.tsx)). "Share my code" opens the phone's share sheet with `Add me on idk-net: <code text>`, or copies that text when the browser has no share sheet. The Home page shows "My code" and a link to add a friend. The road screen shows "My code" after it signs in. The Friends page and the road screen share the "Add a friend" box ([AddFriend.tsx](../../gateway/client/src/pages/AddFriend.tsx)): "Scan their code", or paste the message with their code. The box asks "Add \<name\> at \<address\>?", and "Add friend" sends the code to your node. Then it says "You and \<name\> are friends", or "Now show \<name\> your code" after a scan, or "Now send \<name\> your code" after a paste, with your code below. The whole flow is on [Add a friend](./add-a-friend.md "add-a-friend"). In Settings, the Trusted devices section shows an enrollment code as a link and as a QR code, both opening the enroll page with the code filled in. It also gives the enroll page's address, for typing the code on another device, and a "Trust this device" button for the device you are using.

**Certificates.** A phone must trust the node's TLS certificate before it can install the app. The node creates a personal CA and serves its public certificate at `GET /identity/ca-cert`. You install that CA one time on each device, and the node serves leaf certificates signed by it. See [TLS certificates](../../gateway/server/src/tls/README.md "tls"). Under each CA download, "How to install it" gives the steps for a Mac, an iPhone or iPad, and Android.

**Browser support (from the epic, not tested here).**

| Browser | PWA install | Camera API | Web Share |
|---|---|---|---|
| Chrome Android | Yes | Yes | Yes |
| Safari iOS | Limited | Limited | Yes |
| Firefox Android | Limited | Yes | Yes |
| Chrome iOS | No | No | Yes |

iOS limits: installed web apps have fewer capabilities; the camera API may not work; push notifications are limited; and iOS can clear storage after 7 days without use. If iOS clears storage, the device key is lost and the phone must enroll again. Design every feature with a fallback.

Planned offline scope (epic): cache only static files and your own code text. Do not cache the peer list, guestbook entries, or settings, because old data confuses people.

</details>

<details>
<summary>Open questions</summary>

- Push notifications: stub only for now, add later.
- Biometric sign-in, NFC contact sharing, and background sync are out of scope for now.

</details>

## Tasks

- [x] Install the dashboard on a phone as an app
  - [x] Supported browsers offer to install the app
  - [x] The installed app shows the idk-net name and icon
  - [x] The app opens full-screen, without browser bars
  - [x] A splash screen shows when the app starts
- [x] Open the app when the node can not be reached
  - [x] Cache the app shell and build files, never API responses
  - [x] Show a clear status when the app can not reach the node
- [x] Use your node on the road from a trusted phone
  - [x] Keep a device key in the app that no script can copy out, and sign device requests with it
  - [x] Enroll the phone as a trusted device
  - [x] Show the restricted road screen when the app has a device key and no admin session
  - [x] Open services and invite a friend from the road screen
  - [x] Show the node's name on the road screen, from the sign-in reply ([DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx))
  - [x] Show the road screen within seconds when the install address can not be reached ([App.tsx](../../gateway/client/src/App.tsx), [sw.js](../../gateway/client/public/sw.js))
  - [x] Confirm the whole flow on a real phone on a cellular network
- [x] Keep one home address on the phone, and keep it current
  - [x] Replace the road screen's two address sections with one "Home address" field that changes only this phone ([ThisDevice.tsx](../../gateway/client/src/pages/ThisDevice.tsx))
  - [x] Remove "Update your node's address" from the road screen, because the node updates its own address and tells your friends
  - [x] Put the node's public address in the sign-in reply, and switch the phone to it once it answers there ([DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx))
  - [x] Keep one address field in Settings: saving the public address also updates this device's home address, and the separate "Home address" section goes ([Settings.tsx](../../gateway/client/src/pages/Settings.tsx))
- [ ] Help the phone install the node's new CA
  - [ ] During "Prepare", offer "Install your node's next CA now" on the road screen
  - [ ] After a switch, test the admin door when the road screen opens, at most once until it passes, and wait at most 3 seconds ([Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices"))
  - [ ] When the test fails, say "Your node has a new CA. Install it on this phone, then tap Check again while you're home", with the download from the public door and a link to the install steps
  - [ ] Check whether Chrome on Android asks for local network access, on a real phone
- [-] Keep your contact card available offline (the phone keeps your code text instead; see "Add a friend with a node code" below)
  - [-] Store the contact card after the first fetch
  - [-] Update the stored card when the endpoints change
  - [-] Show the stored card and QR code when offline
- [/] Scan a friend's QR code with the camera
  - [x] A "Scan their code" button on the road screen opens the camera ([DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx), [QrScanner.tsx](../../gateway/client/src/pages/QrScanner.tsx))
  - [ ] Ask for camera permission with an explanation
  - [x] Show who a scanned card is for, and send the invite on your yes
  - [x] Show an error for a QR code that is not an idk-net code
  - [x] Scanning works on Android Chrome
- [/] Add a friend without the camera
  - [x] Show the paste box when the camera is not available or refused
  - [ ] Give clear steps for the manual flow
  - [x] Accept a pasted message with a friend's code ([AddFriend.tsx](../../gateway/client/src/pages/AddFriend.tsx))
  - [x] Check pasted codes the same way as scanned codes
- [x] Find your node without typing its address
  - [-] Try local discovery when the app opens (replaced by install from the LAN address)
  - [-] Connect automatically on success
  - [-] Fall back to manual entry on failure
  - [-] Offer "Change server" in settings
  - [x] Set which home address this install talks to
- [/] Make every page work on a small screen
  - [ ] Every page works at 375 pixels wide
  - [ ] No page scrolls sideways
  - [x] Long keys and URLs wrap on narrow screens ([index.html](../../gateway/client/index.html))
  - [ ] Navigation opens from a menu button
  - [ ] Buttons are easy to tap
  - [ ] Forms work with the phone keyboard
- [/] Share your code from the phone
  - [x] Show your code as a QR code ([MyCode.tsx](../../gateway/client/src/pages/MyCode.tsx), [Home.tsx](../../gateway/client/src/pages/Home.tsx), [DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx))
  - [x] A "Share my code" button opens the phone's share sheet with the code text
  - [-] Share the card as text (a card with both keys is about 21 KB; you share the code text)
  - [ ] Share the card as a QR image
  - [x] Copy the code text when the browser has no share sheet ([MyCode.tsx](../../gateway/client/src/pages/MyCode.tsx))
- [/] Help people trust the node's certificate
  - [ ] Show a clear error when the certificate is rejected
  - [ ] Link to help from that error
  - [ ] Give step-by-step CA install instructions for each platform
  - [x] Serve the personal CA certificate for download
  - [x] Serve certificates that work after the device trusts the CA
- [ ] Prepare for push notifications
  - [ ] Document what push notifications need (VAPID keys, service worker)
  - [ ] Let the service worker handle push events
  - [ ] Send no notifications yet
  - [ ] Write down how to turn them on later
- [x] Open the road screen at once on a trusted device, and offer the full dashboard when the device is on the home network ([App.tsx](../../gateway/client/src/App.tsx), [context.tsx](../../gateway/client/src/context.tsx))
  - [x] Remember whether you last chose the road screen or the dashboard
- [x] Show friends on a Friends page of the road screen, each with its status, Retry for a waiting invite, Send card, and the codes the phone holds ([RoadFriends.tsx](../../gateway/client/src/pages/RoadFriends.tsx))
- [x] Serve the app at the bare Duck DNS name in the easy mode, as the road screen only ([App.tsx](../../gateway/client/src/App.tsx), [Owner access](./owner-access.md "owner-access"))
  - [x] Show only the road screen there, and never ask the admin API
  - [x] Send a device with no key to the trust page, and back
  - [x] List your apps by their public names, and link to the admin page at home
  - [x] Say how to install the app on each kind of phone, with an Install button where the browser offers one ([InstallHint.tsx](../../gateway/client/src/pages/InstallHint.tsx))
  - [x] Save only a good HTML page as the app, and say when the road screen's address no longer opens your node ([sw.js](../../gateway/client/public/sw.js))
  - [x] Link from Trusted devices in Settings to the road screen
- [x] Add a friend with a node code on the road screen (the design is on [Add a friend](./add-a-friend.md "add-a-friend"))
  - [x] Show your code as a small QR code, `IDK4:<node code>;<address>;<nickname>`, after sign-in
  - [x] Read a scanned code, and refuse a QR code with no `IDK4:` part
  - [x] After a scan, say "Now show \<name\> your code" and show your QR code
  - [x] Find the `IDK4:` part of a pasted message, and after a paste say "Now send \<name\> your code" with the Share button
  - [x] Send the code text, not a card, to your own node with the signed `POST /device-rpc/peer-invite` ([Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices"))
  - [x] Show "You and \<name\> are friends" when the friend already added you
  - [x] Show "Waiting for \<name\>'s node" after an add when the invite got no answer, and your node retries it ([AddFriend.tsx](../../gateway/client/src/pages/AddFriend.tsx))
  - [x] Keep your own code text on the phone, keep it current at each sign-in, and show your QR code with no connection, marked "Offline copy, saved \<date\>" ([offline-codes.ts](../../gateway/client/src/lib/offline-codes.ts))
  - [x] Hold a friend's code when the phone can not reach your node, list it under "Saved codes" with Remove, and send it at the next sign-in
  - [x] Sign in again when the phone comes back online or the app comes back to the front
