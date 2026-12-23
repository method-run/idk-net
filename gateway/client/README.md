---
id: admin-dashboard
title: Admin dashboard
summary: >-
  The web app where you manage your node. You add friends, open your services, and change
  settings here.
parent: gateway
parents:
  feature: setup.mobile-pwa
kind: module
code:
  - gateway/client/
aliases: [admin UI, dashboard, PWA shell, admin client, Admin dashboard]
tags: [system/gateway/admin-dashboard, feature/setup/mobile-pwa/admin-dashboard]
---

# Admin dashboard

The admin dashboard is the web app for your node. Open it at `/admin/` on your home network. On first start it asks you for a node name and a password. After that, you sign in with the password.

In the dashboard you can:

- See your public address and connection status, and share your contact card.
- Add friends, block or remove them, and retry failed invites.
- Open your services, and add, turn off, or remove one.
- Set your public address, how your devices trust your node, your alerts, your node name, and your password.
- Enroll a phone as a trusted device, from the phone or from Settings on the phone itself, and revoke it.
- Add a phone, tablet, or computer to the tunnel for your devices: scan its QR code or download its `.conf` file, and revoke it.

The pages, their order, and the rules that each page follows are on [Dashboard layout](../../docs/features/dashboard-layout.md "dashboard-layout").

You can install the dashboard on your phone as an app ([Mobile app (PWA)](../../docs/features/mobile-pwa.md "mobile-pwa")). You enroll and revoke your [trusted devices](../server/src/device-rpc/README.md "trusted-devices") from Settings ([TrustedDevices.tsx](src/pages/TrustedDevices.tsx)), and a new phone enrolls at `/enroll` ([EnrollDevice.tsx](src/pages/EnrollDevice.tsx)). On a trusted device away from home, the app shows a smaller screen with only the safe remote actions ([DeviceView.tsx](src/pages/DeviceView.tsx)).

```mermaid
flowchart LR
  admin_dashboard[Admin dashboard] --> mobile_pwa[Mobile app]
  admin_dashboard -->|password session| owner_auth[Owner sign-in]
  mobile_pwa -->|signed requests| trusted_devices[Trusted devices]
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Mobile app (PWA)](../../docs/features/mobile-pwa.md "mobile-pwa") · [Owner authentication](../server/src/auth/README.md "owner-auth") · [Trusted devices](../server/src/device-rpc/README.md "trusted-devices")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Dashboard layout](../../docs/features/dashboard-layout.md "dashboard-layout"): How the dashboard and the road screen are organized: the pages, the navigation, the order of Settings, and the rules that each page follows.
- [Mobile app (PWA)](../../docs/features/mobile-pwa.md "mobile-pwa"): Install the admin dashboard on your phone as an app. On the road, a trusted phone opens your services, shows your contact card, and scans a friend's card to invite them.
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

React 19 with TanStack Router, built by Vite with base `/admin/` ([vite.config.ts](vite.config.ts), [router.tsx](src/router.tsx)). The gateway serves the built files from `STATIC_DIR` at `/admin/` on the admin listener, with an SPA fallback ([app.ts](../server/src/app.ts)). `/` and `/admin` redirect to `/admin/`. The client has its own `package-lock.json` and is not an npm workspace. Its tests run with `npm --prefix gateway/client test`.

The `src/lib/` folder holds the pieces a trusted phone needs: the device key, signed device requests, and the gateway URL this install talks to ([Mobile app (PWA)](../../docs/features/mobile-pwa.md "mobile-pwa")).

| Route | Page | What it shows |
|---|---|---|
| `/` | [Home.tsx](src/pages/Home.tsx) | Public address, last check, Duck DNS state, "Check now", "My code" (QR code, "Share my code", the code as text), and a link to add a friend |
| `/friends` | [Peers.tsx](src/pages/Peers.tsx) | "Add a friend": scan their code, or paste the message with it ([AddFriend.tsx](src/pages/AddFriend.tsx)). Then your friends, the friends who are waiting, and the nodes that you blocked. The old address, `/peers`, sends you here. |
| `/services` | [Services.tsx](src/pages/Services.tsx) | The services from the [Service registry](../server/src/services/README.md "service-registry"): open, add, turn on or off, and remove. A change takes effect at the next restart. |
| `/services/add/gotosocial`, `/services/<name>/setup` | [AddGoToSocial.tsx](src/pages/AddGoToSocial.tsx), [GoToSocialSetup.tsx](src/pages/GoToSocialSetup.tsx) | Choose the name of a GoToSocial app. Then the steps to start it, and to back up, restore, and remove it. |
| `/settings` | [Settings.tsx](src/pages/Settings.tsx) | In this order: public address (a Duck DNS name or your public IP, and the port; saving it also updates this device's home address), how your devices trust your node ([TrustMode.tsx](src/pages/TrustMode.tsx), [CaPanel.tsx](src/pages/CaPanel.tsx)), trusted devices ([TrustedDevices.tsx](src/pages/TrustedDevices.tsx)), the tunnel for your devices ([OwnerTunnel.tsx](src/pages/OwnerTunnel.tsx)), alerts (email, webhook), node name, password |
| `/enroll` | [EnrollDevice.tsx](src/pages/EnrollDevice.tsx) | A new phone enters the enrollment code and a name, and becomes a trusted device |
| `/login`, `/setup` | [Login.tsx](src/pages/Login.tsx), [Setup.tsx](src/pages/Setup.tsx) | Password sign-in, and first-boot name and password ([Owner authentication](../server/src/auth/README.md "owner-auth")) |

[App.tsx](src/App.tsx) picks the view from `/auth/status`. Before setup, every visitor goes to `/setup`. Without a session, only `/`, `/login`, and `/setup` are open; other paths redirect to `/login`. An install with a device key and no session gets the road screen, even when the node can not be reached. Without a device key, when the node can not be reached, the app shows an error with a Retry button. Requests to the node give up after 5 seconds. See [Mobile app (PWA)](../../docs/features/mobile-pwa.md "mobile-pwa") for the installed-app shell and the road screen.

</details>

## Tasks

- [x] Split [Settings.tsx](src/pages/Settings.tsx) into smaller files, one for each part of the page ([PublicAddressSection.tsx](src/pages/PublicAddressSection.tsx), [AlertsSection.tsx](src/pages/AlertsSection.tsx), [NodeNameSection.tsx](src/pages/NodeNameSection.tsx), [PasswordSection.tsx](src/pages/PasswordSection.tsx))
- [/] Show the node's status, peers, and services on the Home page
  - [x] Show the connection status and public address ([Home.tsx](src/pages/Home.tsx))
  - [-] Show pending inbound peer requests ([Home.tsx](src/pages/Home.tsx)) (there are no inbound requests; both people add each other's code)
  - [ ] Show trusted peers and sent invites
  - [ ] Show enabled services
- [/] Manage services on the Services page
  - [x] Add, open, enable, disable, and remove a service ([Services.tsx](src/pages/Services.tsx))
  - [ ] Edit a service's upstream URL and path
- [/] Manage friends on the Friends page
  - [x] Paste a contact card with an optional note, block, remove, and retry ([Peers.tsx](src/pages/Peers.tsx))
  - [x] Add a friend by scanning their QR code with the camera, with the road screen's scanner ([Peers.tsx](src/pages/Peers.tsx), [QrScanner.tsx](src/pages/QrScanner.tsx))
  - [ ] Show the note on invited peers
- [x] Ask for the node name at first boot ([Setup.tsx](src/pages/Setup.tsx))
- [x] Set the name, public address, alerts by webhook and email, and password in Settings ([Settings.tsx](src/pages/Settings.tsx))
- [ ] Show the node's name on the sign-in page
- [x] Review how the pages are organized and named across the dashboard and the road screen ([Dashboard layout](../../docs/features/dashboard-layout.md "dashboard-layout"))
- [ ] Update the dashboard and the road screen live when something happens, with no reload
