---
id: notifications
title: Notifications
summary: >-
  Sends you an email when your node changes its public address. Then you know the new
  address and can check that the change was expected.
parent: gateway
parents:
  concern: reachability
kind: module
status: done
code:
  - gateway/server/src/notification/
aliases: [email alerts, SMTP]
tags: [system/gateway/notifications, concern/reachability/notifications]
---

# Notifications

<!-- idk-plans:progress:start (generated) -->
● 100% (1/1)
<!-- idk-plans:progress:end -->

Your node can send you an email when something important changes. Today it sends one when your public address changes. You use the email to learn the new address, so you can still reach your dashboard from outside your home. It also tells you if a change was not one that you expected.

You set up email in the dashboard Settings, under Recovery, with your own mail server details. Email is optional. A webhook is the other option (see [Network helpers](../net/README.md "net")).

<details>
<summary>How it works</summary>

[service.ts](service.ts) owns the SMTP settings and sends mail through nodemailer.

- **Storage.** One `notification_provider` row for each node identity ([notification-db.ts](../db/notification-db.ts)). The SMTP password is encrypted at rest with the encryption secret, the same way as the node's other secrets.
- **Routes** (admin session): `GET`, `PUT`, and `DELETE /identity/notifications`, and `POST /identity/notifications/test`. `GET` never returns the password. On `PUT`, leave out the password to keep the stored one.
- **Sending.** `sendEmail({subject, text})` decrypts the password, sends to `notifyEmailTo`, and records `lastSentAt` or `lastSendError` for the dashboard. It returns `{ok, error?}` and never throws.
- **Trigger.** The connectivity loop in [Identity](../identity/README.md "identity") sends the email after it rewrites the saved endpoint for a new public IP and sends the new contact card to peers. A failed send is logged as a warning.

Address-change webhooks are a separate path: see `webhook-sender.ts` on the [Network helpers](../net/README.md "net") page.

</details>
