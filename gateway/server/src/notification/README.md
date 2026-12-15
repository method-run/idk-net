---
id: notifications
title: Notifications
summary: >-
  Emails you when your public address changes, when Let's Encrypt renewal fails, and before the old CA stops working.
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

Your node can send you an email when something important changes. It sends one in these cases:

- **Your public address changes.** You use the email to learn the new address, so you can still reach your dashboard from outside your home. It also tells you if a change was not one that you expected.
- **Your node can not renew its Let's Encrypt certificate.** In the easy mode, the node renews the certificate 30 days before it runs out, and tries again each day. When a renewal starts to fail, the node emails you once, with the error and the date the current certificate stops working. It also calls your webhook, if you set one up. If renewal works again and later fails, you get another email.
- **The old CA stops working in 3 days.** After you [replace the personal CA](../tls/README.md "tls"), the node emails you once if a friend or device does not have the new CA yet. The email lists them. You can then extend the overlap, and the node emails you again 3 days before the new end.

You set up email in the dashboard Settings, under Recovery, with your own mail server details. Email is optional. A webhook is the other option (see [Network helpers](../net/README.md "net")).

<details>
<summary>How it works</summary>

[service.ts](service.ts) owns the SMTP settings and sends mail through nodemailer.

- **Storage.** One `notification_provider` row for each node identity ([notification-db.ts](../db/notification-db.ts)). The SMTP password is encrypted at rest with the encryption secret, the same way as the node's other secrets.
- **Routes** (admin session): `GET`, `PUT`, and `DELETE /identity/notifications`, and `POST /identity/notifications/test`. `GET` never returns the password. On `PUT`, leave out the password to keep the stored one.
- **Sending.** `sendEmail({subject, text})` decrypts the password, sends to `notifyEmailTo`, and records `lastSentAt` or `lastSendError` for the dashboard. It returns `{ok, error?}` and never throws.
- **Triggers.** The IP-change email and the CA reminder run after each connectivity check in [Identity](../identity/README.md "identity"). A failed send is logged as a warning.
  - The IP-change email, after the loop rewrites the saved endpoint for a new public IP and sends the new contact card to peers.
  - The renewal failure email ([renewal.ts](../tls/renewal.ts)), from the daily Let's Encrypt check, not the connectivity check. It goes out when the stored error is still empty, because a saved certificate clears it. A failed first certificate sends nothing, because you are in Settings then and see the error.
  - The CA reminder ([ca-reminder.ts](../identity/ca-reminder.ts)), when the overlap ends within 3 days and someone is on "not yet". The node stores when it sent it on the old CA's row, and an extension clears that. Without email set up, it waits, so the email goes out if you set up email in time. A failed send still counts, so the node does not retry at each check.

Address-change webhooks are a separate path: see `webhook-sender.ts` on the [Network helpers](../net/README.md "net") page.

</details>
