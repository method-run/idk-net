---
id: dashboard-layout
title: Dashboard layout
summary: >-
  How the dashboard and the road screen are organized: the pages, the navigation, the order of Settings, and the rules that each page follows.
parent: admin-dashboard
kind: feature
code:
  - gateway/client/src/App.tsx
  - gateway/client/src/router.tsx
  - gateway/client/src/pages/
  - gateway/client/index.html
aliases: [Dashboard layout]
tags: [system/gateway/admin-dashboard/dashboard-layout]
---

# Dashboard layout

The dashboard and the road screen follow the same rules, but each has its own navigation. The dashboard has five pages and a link to each one. The road screen has two pages and a button for each one. Each page has one job and one main heading. Settings shows its parts in the order that you set up a new node, and a part that needs another part says so.

The layout is made for four people:

1. An owner who sets up a new node at home, from a laptop or from any device on the home network.
2. An owner who makes friends, and sometimes blocks or removes one, at home or on the road.
3. An owner who adds a service, such as GoToSocial, for the first time.
4. An owner away from home, who makes friends, opens services, and pastes a new home address after an alert.

## The pages

The dashboard is for home, with the password. Its navigation shows the pages in this order, then the "Road screen" button on a trusted device, then "Sign out" or "Sign in".

- **Home** (`/`)
  - Connection: your public address, the last check, and "Check now"
  - My code: the QR code, "Share my code", and a link to add a friend
- **Friends** (`/friends`)
  - Add a friend
  - Your friends: send card, block, and remove
  - Waiting: the friends that you added, who did not add you yet
  - Blocked
- **Services** (`/services`)
  - Your services: open, turn on or off, and remove
  - Add a service
    - Add GoToSocial (`/services/add/gotosocial`): choose the name of the app
    - Add an app that you already run: a form on the Services page, closed until you open it
  - Set up and back up an app (`/services/<name>/setup`): the steps to start the app, then back up, restore, and remove
- **Settings** (`/settings`)
  1. Public address
  2. How your devices trust your node: the private way or the easy way, and your personal CA
  3. Trusted devices
  4. Alerts: email, and a webhook
  5. Node name
  6. Password

Three pages have no entry in the navigation, because you reach each one only at one moment:

- **Welcome** (`/setup`): the first page of a new node. You choose a node name and a password.
- **Sign in** (`/login`)
- **Enroll this device** (`/enroll`): a new phone types or scans an enrollment code.

The road screen<sup>[?](../glossary.md#road-screen "glossary")</sup> is for a trusted device, with no password. It has two pages:

- **Home**: your services, "Add a friend", "My code", and "Home address"
- **Friends**: Your friends and Waiting, each with "Send card" or "Retry", and the codes that the phone saved while it could not reach your node. There is no Blocked list: the phone does not get blocked friends from your node.

## The path of each person

**1. Set up a new node at home.** You open the node from a laptop, or from a phone on the home network.

1. If the node is still starting, the page says "Can not reach your node". You wait a minute, then choose Retry.
2. Welcome asks for a node name and a password. It explains the browser's warning.
3. Settings opens. A list at the top names the parts, in order, and says what each part is for.
4. Public address: you choose a Duck DNS name, or your public IP or a name. Each choice says what it gives you. The Port part says what the port is, and "Set up your router" gives the steps. The steps are open while the address is still the placeholder that a new node starts with.
5. How your devices trust your node: you choose the private way or the easy way. The easy way says that it needs a Duck DNS name, and links back to Public address.
6. Trusted devices: the steps to enroll your phone, then the enrollment code.
7. Alerts: email, so that your node can tell you when the public address changes.
8. Home then shows your public address and your code.

**2. Make and manage friends.** On the dashboard, all of it is on the Friends page. "Add a friend" is first, because it is the most used. The lists come next, each with a line that says what the list means. Each friend has its buttons in its row. On the road screen, "Add a friend" is on Home, and the Friends page shows Your friends and Waiting, with "Send card" and "Retry". Blocking and removing a friend are only on the dashboard.

There are no requests to accept. You and your friend add each other's code, in any order. The whole flow is on [Add a friend](./add-a-friend.md "add-a-friend").

**3. Add a service.** Services shows your services first, then "Add a service". You choose GoToSocial, and its page asks for a name. The setup page then gives four numbered steps, with a command to copy for each one. Back up, restore, and remove are on the same page, each closed until you open it. A breadcrumb at the top of both pages leads back to Services.

**4. On the road.** The road screen opens with no password. Home lists your services to open. When the phone can not reach your node, the status line at the top says so. Its "Home address" button opens Home with the focus on the Home address field. You paste the address from the alert there, and choose Save. The phone connects again. To make a friend, you scan or paste their code on Home. The phone saves the code when it can not reach your node, and sends it later.

## What needs what in Settings

```mermaid
flowchart LR
  address[Public address] -->|the easy way needs a Duck DNS name| trust[How your devices trust your node]
  trust -->|a phone must trust your node first| devices[Trusted devices]
  address -->|the phone saves it as its home address| devices
  address -->|your node tells you when it changes| alerts[Alerts]
```

The public address has two parts. The first part leads to your home: a Duck DNS name, or your public IP or a name, such as a tunnel name. The second part is a port on your router. Your router sends that port on to the port that your node listens on, which can have a different number. With a Duck DNS name, your node sets the port itself.

<details>
<summary>How it works</summary>

**The shell.** [App.tsx](../../gateway/client/src/App.tsx) draws the dashboard, and [DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx) draws the road screen. Each has its own `<header>`. On the dashboard, the header holds the node name as plain text and a `<nav aria-label="Main">` with a list. On the road screen, the header holds the node name, the connection status line, and a `<nav aria-label="Main">` with a list. Then each has a `<main>`. The node name is not a heading, so the page name can be the one `<h1>`. The navigation is hidden before setup, because there is no page to go to. The "Can not reach your node" screen has its own `<h1>` and a Retry button.

**The rules for a page.**

- One `<h1>`: the name of the page. It is the same as the label in the navigation and the start of the tab title.
- Each part is a `<section>` with an `<h2>`. A part inside a part has an `<h3>`. No level is skipped.
- A long page starts with a `<nav aria-label="On this page">` that links to its parts. Friends and Settings have one.
- A page below another page starts with a breadcrumb ([ServicesBreadcrumb.tsx](../../gateway/client/src/pages/ServicesBreadcrumb.tsx)). It has no "Back" link at the bottom.
- The current page has `aria-current="page"`. The router sets it on a link. On a page below Services, the breadcrumb marks the page, and the Services link in the navigation has `aria-current="true"`, so only one element says "page". The road screen has no addresses of its own, so its two pages are buttons, and the screen sets it.
- Settings that belong together are in a `<fieldset>` with a `<legend>`, such as the way to your home, the port, and the mail server. Each field has a `<label>`. Help text is tied to its field with `aria-describedby`.
- A part that needs another part says so, with a link to that part. One table, `SETTINGS_PARTS` ([settings-parts.ts](../../gateway/client/src/pages/settings-parts.ts)), gives each part its id and its heading, and the parts it needs. The list at the top and each link read from it. The ids that a link leads to are in one module ([anchors.ts](../../gateway/client/src/lib/anchors.ts)), so a renamed id is a compile error.
- Each part shows its error next to its own button, not at the top of the page.
- A thing that you seldom need is in a `<details>` element, closed. It opens by itself when it is in use: a saved admin name, a saved webhook, a CA warning, or a CA replacement that is under way.
- A question that the page must wait for is a modal `<dialog>`. The focus starts on the safe answer, and it returns to the control that opened the dialog. "Before you leave the easy way" works this way ([TrustMode.tsx](../../gateway/client/src/pages/TrustMode.tsx)).
- Pairs of a name and a value are a `<dl>`.
- A button or a link in a row of a list has `aria-labelledby` that points at itself, then at the name in the row. A screen reader then says "Remove Bao", not only "Remove". The dashboard and the road screen build the ids with one helper ([row-label.ts](../../gateway/client/src/lib/row-label.ts)).
- Each `<button>` has a `type`.

**The words.** The pages say "friend", not "peer". They say "sign in", "public address", "alerts", "node name", and "can not". The lists have the same names on the dashboard and on the road screen: Your friends and Waiting. The dashboard also has Blocked. A list is not named "Friends", because the page is. An error starts with "Could not" and says what failed, such as "Could not block Bao." A question says what happens next, such as "Block Bao? Bao can not use your services." The code and the API keep "peer".

**The Friends address.** The page is at `/friends`. The old address, `/peers`, sends you there ([router.tsx](../../gateway/client/src/router.tsx)).

**The look.** There is no CSS framework. A few rules in [index.html](../../gateway/client/index.html) put the navigation on one line, put each label above its field, keep fields and pictures inside a narrow screen, and limit the width of a dialog.

</details>

<details>
<summary>Why it works this way</summary>

- **Settings is one page.** The parts need each other, and a new owner reads them once, from the top down. One page shows the order. The list at the top lets a returning owner jump to one part.
- **The public address comes first.** It is in your code, and a phone saves it when you enroll the phone. A node with no public address can make no friend outside the home network.
- **The port has its own part.** The port that friends use is a port on your router. It is not the port that Docker listens on. The Port part says which is which, and what to forward.
- **The road screen keeps buttons in its navigation.** It has one address, so a link has nowhere to go.
- **The node name is not a heading.** A heading that is the same on every page tells a screen reader user nothing about the page.
- **One question is a dialog.** "Before you leave the easy way" has the most to say, and a link to follow. The other questions use the browser's confirm box. A dialog for each of them needs new state in its page, so that is a task below.
- **A link from another page opens the top of Settings.** Settings loads its data before it shows its parts, so the browser can not scroll to a part when the page opens. That is a task below.

</details>

## Tasks

- [x] Give each page the same rules
  - [x] Show the node name, the navigation as a list, and one main heading on each page of the dashboard and the road screen ([App.tsx](../../gateway/client/src/App.tsx), [DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx))
  - [x] Mark the current page in the navigation, and only once on a page below Services
  - [x] Show "Loading…" under the page's heading while a page loads ([PageLoading.tsx](../../gateway/client/src/pages/PageLoading.tsx))
  - [x] Name the Friends page "Friends" in the navigation, the heading, the tab title, and the address, and keep the old address working ([router.tsx](../../gateway/client/src/router.tsx))
  - [x] Show a breadcrumb at the top of the pages below Services ([ServicesBreadcrumb.tsx](../../gateway/client/src/pages/ServicesBreadcrumb.tsx))
  - [x] Give each button a type, each field a label, and each navigation a name
  - [x] Give the "Can not reach your node" screen a main heading
- [x] Order Settings as you set up a new node ([Settings.tsx](../../gateway/client/src/pages/Settings.tsx))
  - [x] Put the parts in the order public address, device trust, trusted devices, alerts, node name, password, with a list of the parts at the top
  - [x] Say which part a part needs, with a link to it, from one table of the parts ([settings-parts.ts](../../gateway/client/src/pages/settings-parts.ts))
  - [x] Put each part in its own file ([PublicAddressSection.tsx](../../gateway/client/src/pages/PublicAddressSection.tsx), [AlertsSection.tsx](../../gateway/client/src/pages/AlertsSection.tsx), [NodeNameSection.tsx](../../gateway/client/src/pages/NodeNameSection.tsx), [PasswordSection.tsx](../../gateway/client/src/pages/PasswordSection.tsx))
  - [x] Split the public address into the way to your home and the port, and say what the port is and what to forward on the router
  - [x] Say that your node checks its public IP with a Duck DNS name too, and that it follows a new IP only for an IPv4 address with no Duck DNS
  - [x] Group the mail server fields under one legend, apart from the address that gets the alerts
  - [x] Keep the admin name, the router steps, the webhook, and the CA replacement closed until you need them ([CaPanel.tsx](../../gateway/client/src/pages/CaPanel.tsx))
  - [x] Give the steps to enroll a phone, and show when each device was enrolled and last seen ([TrustedDevices.tsx](../../gateway/client/src/pages/TrustedDevices.tsx))
- [x] Use the same words and lists on the dashboard and the road screen
  - [x] Show Your friends, Waiting, and Blocked on the Friends page, each with a line that says what the list means ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx))
  - [x] Say "Sign in", "Public address", "Alerts", and "Node name" on each page
  - [x] Write each error and each question in plain words
- [/] Lay out the service pages as steps
  - [x] Show your services first, then "Add a service", with the form for an app that you already run closed ([Services.tsx](../../gateway/client/src/pages/Services.tsx))
  - [ ] Say what to do when the browser keeps another node's data for the same address, such as an old test node, instead of "Can not reach your node"
  - [x] Number the steps to set up GoToSocial, and keep back up, restore, and remove closed ([GoToSocialSetup.tsx](../../gateway/client/src/pages/GoToSocialSetup.tsx))
- [x] Ask "Before you leave the easy way" in a modal dialog ([TrustMode.tsx](../../gateway/client/src/pages/TrustMode.tsx))
- [x] Say which row a button acts on, for a screen reader, in one way on the dashboard and the road screen ([row-label.ts](../../gateway/client/src/lib/row-label.ts))
- [x] On the road screen, let the "Can not reach your node" line open the Home address field ([DeviceView.tsx](../../gateway/client/src/pages/DeviceView.tsx))
- [/] Bring the guides and the end-to-end tests up to date with the page names and headings
  - [x] Change the guides ([Getting started](../GETTING_STARTED.md "getting-started"), [Cross-network setup](../CROSS_NETWORK_SETUP.md "cross-network-setup"), [Tunnel options](../TUNNEL_OPTIONS.md "tunnel-options"), [Two nodes on one machine](../TWO_NODES_ONE_MACHINE.md "two-nodes-one-machine"))
  - [x] Change the headings and the names in the end-to-end tests ([smoke.spec.ts](../../e2e/smoke.spec.ts), [device-experience.spec.ts](../../e2e/device-experience.spec.ts))
  - [ ] Change the end-to-end test that adds and removes a friend. It is marked `fixme` until then (the task is on [Add a friend](./add-a-friend.md "add-a-friend"))
- [ ] Ask each yes-or-no question in a dialog, not in the browser's confirm box
  - [ ] Block and remove a friend
  - [ ] Remove a service
  - [ ] Disconnect Duck DNS in the private way, disconnect email, and disconnect the webhook
  - [ ] Revoke a trusted device
  - [ ] Change the password
- [/] Show each result where you asked for it
  - [x] Show an error next to the button that you used, in each part of Settings and in the form for an app that you already run
  - [ ] Say "Saved" after a save
  - [ ] Make each part a form, so that Enter saves it
- [ ] Show what is left to set up on Home, with a link to each part of Settings (the wizard is on [First-boot setup](./first-boot-setup.md "first-boot-setup"))
- [ ] Open Settings at the right part from a link on another page, such as "Change the public address in Settings" on Home. Settings must scroll to the part after it loads its data.
- [ ] Warn before you make an enrollment code when the dashboard is open at a localhost address, because a phone can not open that address
- [ ] On the form for an app that you already run, take away the "Kind" choice, because such an app is always your own app
- [ ] Show the same navigation and words in the guestbook
- [ ] Say "public address" in the glossary and the guides, the words on the pages, not "public endpoint"
- [ ] Decide where "Add a friend" is on the road screen: on Home, as it is, or on the Friends page, as on the dashboard
- [ ] Decide whether Settings stays one page, or becomes one page for each part
