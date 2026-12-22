---
id: messenger
title: Messenger
summary: >-
  Send messages to your friends, and read theirs. Each friend has one conversation. Your
  node and your friend's node each keep a copy.
parent: services
parents:
  feature: apps
kind: module
code:
  - services/messenger/
aliases: [messages, chat]
tags: [system/services/messenger, feature/apps/messenger]
---

# Messenger

The messenger lets you send messages to your friends on idk-net. Open it at `/messenger/` on your node, at home or on the road. Your friends are on the left, or on the first screen on a phone. Pick a friend to open the conversation.

- The newest message is at the bottom. The conversation opens at the bottom, and it stays there when a new message comes or the phone keyboard opens. If you scroll up to read, it stays where you are.
- The message box is always at the bottom. Enter sends. Shift+Enter makes a new line. The text stays in the box until your node answers, so a failed send loses nothing.
- Your messages are on the right, and your friend's messages are on the left. Each message shows its time.
- When your friend's node does not take a message, the message shows "Not delivered", the reason, and a Retry button. The message stays on your node.
- When you block or remove a friend, the open conversation says "<name> is no longer your friend." in place of the message box, within 10 seconds. You can still read the old messages, but Retry is gone. When the friend comes back, the box comes back. A conversation with a node whose name the page never had says "This node is not one of your friends." If focus was in the message box, it moves to the notice. A friend list read that fails keeps the notice, and a page whose first read failed shows the box.
- The open conversation asks your node for new messages every 3 seconds. The friend list asks every 10 seconds.
- A conversation shows the newest 500 messages. When there are more, it says "Older messages are not shown."
- A screen reader hears one short line for each change: "New message from <name>", "Delivered", "Not delivered", "Still not delivered", or "<name> is no longer your friend.".

Only you and your friends' nodes can use the messenger. A stranger gets no access.

<details>
<summary>How it works</summary>

Two parts, built into one image ([Dockerfile](Dockerfile)), the same as the [Guestbook](../guestbook/README.md "guestbook"):

- **Server** ([server/src](server/src/)): Fastify on port 3002, with its own Postgres (`messenger-db`). One table, `messages` ([schema.ts](server/src/db/schema.ts)): the friend's hash domain, `direction` (`sent` or `received`), `status` (`delivered`, `not_delivered`, or `received`), `failure` (why the last delivery failed), the text, the friend's public key and the friend's message id (received messages only), and the time.
- **Client** ([client/src](client/src/)): React with TanStack Router, base path `/messenger`. Routes: `/` (the friend list) and `/chat/$hashDomain` (one conversation).

**Sending a message.** You press Send. Your messenger checks that the hash is one of your friends in the gateway's list, which never has your own node. It stores the message as not delivered, then sends `{id, body}` to `http://messenger.<friend's hash>.idknet:8080/inbox`. CoreDNS sends that name to your gateway, which signs the call as your node and sends it to your friend's node (see [Proxy](../../gateway/server/src/proxy/README.md "proxy")). A success answer marks the message delivered. Else the messenger stores the reason, and the page shows it:

| Answer | Reason | The page says |
|---|---|---|
| No answer, a timeout, 502, or another 5xx | `unreachable` | Your friend's node did not answer. |
| 404 | `no-messenger` | Your friend has no messenger. |
| 401, 403, or another 4xx | `refused` | Your friend's node refused the message. |
| 429 or 503 | `busy` | Your friend's node is busy. Try again soon. |
| 403 from your own gateway with `x-idk-refused: blocked` | `blocked` | You blocked this friend. |

Retry sends the same id again. A send to a hash that is not in the gateway's list gets 404 with `code: "not-a-friend"` from your messenger. The page then shows the "no longer your friend" notice in place of the box, with no alert. Any other 404 says "Could not send the message."

**Receiving a message.** Your friend's gateway sends the call to your gateway, at `messenger.<your hash>.idknet`. Your gateway checks the signatures and the [Trust store](../../gateway/server/src/trust-store/README.md "trust-store"), then adds `x-peer-publickey` and `x-peer-nickname`. Your messenger stores the message in the conversation that the public key names: it finds the friend's hash domain from the key, the same way the gateway does. A test on each side pins one key and its hash, so the two can not drift. The messenger never reads a sender from the body. A second call with the same id from the same friend stores no second copy, so a retry after a lost answer is safe.

**Auth** (`authHook` in [routes.ts](server/src/routes.ts)):

- `x-peer-publickey` means a friend's node, but only on a call from the gateway's address (`GATEWAY_IP`; compose sets it). Only the gateway sets it, after it checks the signatures. The messenger does not need `x-peer-nickname`.
- Else the owner's `idk_session` cookie, checked with the same `JWT_SECRET` as the gateway.

**API.**

| Route | Who | What it does |
|---|---|---|
| `GET /conversations` | Owner | Each friend with a hash, from the gateway's `GET /internal/peers`, with the newest message. The newest conversation is first. |
| `GET /conversations/:hashDomain/messages` | Owner | `{messages, olderHidden}`: the newest 500 messages with one friend, oldest first |
| `POST /conversations/:hashDomain/messages {body}` | Owner | Stores and sends a message. Answers with the message, its status, and the reason. |
| `POST /conversations/:hashDomain/messages/:id/retry {}` | Owner | Sends a message that was not delivered again |
| `GET /node` | Owner | Your node's name, from the gateway's `GET /internal/identity` |
| `POST /inbox {id, body}` | Friend's node | Stores a friend's message |

**Limits and checks.**

- A friend's call to an owner route gets 403, also with a cookie: the friend header comes first.
- A call to `/inbox` with no friend header gets 401, also from the owner.
- The owner's POST routes need `Content-Type: application/json`, else 415. A form on another site can not send JSON.
- A message has 1 to 4000 characters and no NUL character, else 400. A request body has at most 20,000 bytes, else 413.
- Each friend's node may deliver 30 messages a minute. More gets 429, with `Retry-After` set to the seconds left in the minute. The counts live in memory.
- A conversation keeps at most 5000 messages. A new message past that deletes the oldest.
- Each answer has `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'`.

**Logs.** The messenger logs warnings and errors only, with no line for each request. A failed delivery logs the friend, and the status or the error class. A failed gateway call logs the path and the status or the error class. An error in a route logs the error, and the caller gets only `{ "error": "The request failed" }`, never database text.

**Friends' door.** A friend's node reaches the whole app through the inbound router. The messenger has its own refuse list in the services table: the gateway refuses `conversations` and `node` to friends, plus the paths it refuses for every app, such as `api` and `admin` (see [Proxy](../../gateway/server/src/proxy/README.md "proxy")). Friends deliver only to `/inbox`. The messenger's own owner check refuses friends on those pages too, so each guard covers the other.

</details>

<details>
<summary>Why it works this way</summary>

- Each node keeps its own copy, so you can read a conversation when your friend's node is off. No third node holds your messages.
- The sender comes only from the gateway's header. A friend's node could put any name in the body, but it can not sign as another node.
- The conversation key is the friend's hash domain, because that is the name you send to. The messenger finds it from the verified public key, so it needs no call to the gateway for each message.
- Each node orders a conversation by its own clock: the time it stored each message. Two nodes whose clocks differ can show a sent and a received message in a different order.
- The messenger waits 15 seconds for a delivery. The gateway's relay waits up to 30 seconds, so a slow friend can store a message after your page says "Not delivered". Retry sends the same id, and the friend keeps one copy.
- Delivery is simple on purpose: send now, else mark it and let you retry. The id on each message makes a later queue safe to add.
- Polling every few seconds is enough for a chat between friends, and it needs nothing new in the gateway. WebSockets would need a long-lived route through both doors.
- The messenger is a `first-party` service, like the guestbook, with the same trust (see [Service registry](../../gateway/server/src/services/README.md "service-registry")).

</details>

## Tasks

- [x] Store your messages and your friends' messages, one conversation per friend ([schema.ts](server/src/db/schema.ts))
- [x] Send a message to a friend's messenger through the gateway, and store why it was not delivered
- [x] Take a friend's message only from the gateway's verified header, from the gateway's address, and keep one copy of a repeat
- [x] Keep the owner's routes from friends, and the receive route from everyone but friends' nodes
- [x] Limit the size of a message, the messages a friend may deliver each minute, and the messages a conversation keeps
- [x] Show the friend list and a conversation, newest at the bottom, with the message box at the bottom, the reason a message was not delivered, and a Retry button
- [x] Ask for new messages every few seconds while a conversation is open
- [x] Run the messenger and its own database in compose, and add its row to the services table at boot
- [x] Refuse `conversations` and `node` to friends at the gateway too, with the messenger's own refuse list in the services table
- [x] Send messages both ways between two live nodes, see why a message was not delivered while the friend's node sleeps, and deliver it with Retry **[H]**
- [x] Show "<name> is no longer your friend." in place of the message box when you block or remove the friend, also while the conversation is open
- [ ] Try a message that was not delivered again by itself, from a queue, until the friend's node takes it
- [ ] Show your friend's node read a message (read receipts)
- [ ] Tell you about a new message when the messenger is not open (notifications)
- [ ] Show which conversations have messages you have not read
- [ ] Split the conversation view into smaller hooks (reading, sending, scrolling)
- [ ] Ask only for messages newer than the last read (`?after=`, or an ETag), not the whole page each time
- [ ] Name a conversation by the friend's whole public key, not the 8-character hash domain
- [ ] Test that each Dockerfile copies the `package.json` of every workspace
- [ ] Move the gateway to `@fastify/static` 9, the version the guestbook and the messenger use
