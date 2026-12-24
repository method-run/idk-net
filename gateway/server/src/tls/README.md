---
id: tls
title: TLS certificates
summary: >-
  Encrypts the traffic between your node, your friends' nodes, and your devices. Your node
  runs its own small certificate authorities, so it needs no outside service.
parent: gateway
parents:
  concern: security.transport
  work: work-personal-ca
kind: module
aliases: [personal CA, node CA, certificate authority, Let's Encrypt, HTTPS, TLS certificates]
tags: [system/gateway/tls, concern/security/transport/tls, work/work-personal-ca/tls]
---

# TLS certificates

Your node encrypts its traffic with HTTPS. On first start, the node makes its own certificate authority, a personal CA. The personal CA signs the certificate that the node serves. You install the personal CA one time on each of your devices. After that, your browser trusts your node with no warnings, also when your address changes.

Your friends' nodes do not use your personal CA. Your node has a second CA for them, the node CA, which signs with the post-quantum ML-DSA-87. Each friend's node keeps a copy of it from your contact card, and uses it only to check your node.

If you prefer a public certificate, you can use [Let's Encrypt](./letsencrypt.md "letsencrypt") instead. It needs Duck DNS. It is optional, and the node works fully without it.

<!-- idk-plans:children:start (generated) -->
- [Let's Encrypt](./letsencrypt.md "letsencrypt"): The easy way to trust your node, for a node with a Duck DNS name. Both doors send a public certificate for that name, the admin name, and each app's name. The node proves each name with a DNS record.
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

**Four kinds of certificate.** The node can serve:

1. A **self-signed certificate**. [Identity](../identity/README.md "identity") makes it at first boot ([service.ts](../identity/service.ts), [tls-cert.ts](../crypto/tls-cert.ts)): ECDSA P-256, 5-year validity, common name = hash domain, and no subject alternative names. It is the fallback when no CA-signed leaf exists.
2. A **CA-signed leaf**. `ensureCustomCa` makes the personal CA when the node has none (ECDSA P-384, 10-year validity, [custom-ca.ts](custom-ca.ts)). The node keeps it in the `node_cas` table with the role "current". The CA key is encrypted at rest with the encryption secret. The CA cert is public: devices download it from `GET /identity/ca-cert`. `ensureServingCert` then signs a leaf (fresh key, 397-day validity) and stores it as the served cert. The leaf uses the CA's own key type and hash, so a node made before P-384 keeps its P-256 CA and P-256 leaves until you replace the CA.
3. A **Let's Encrypt certificate**, from ACME DNS-01 through Duck DNS TXT records ([Let's Encrypt](./letsencrypt.md "letsencrypt")). DNS-01 is used because most home networks cannot accept inbound port 80.
4. A **node leaf**, for friends' nodes only. [Identity](../identity/README.md "identity") makes the node CA and its leaf once, in `ensureIdentity` ([node-ca.ts](node-ca.ts)). Both are ML-DSA-87, with 10-year validity. The leaf holds one name, `node.<hash>.idknet`, which never changes. At boot, `ensureIdentity` re-signs a leaf that holds another name (an older node's bare `<hash>.idknet`) with the same node CA, so friends' pins still hold. Both private keys are encrypted at rest. The contact card carries the node CA as `node_ca`.

**How the node CA is built.** `@peculiar/x509` 3.x can sign with ML-DSA, but it clashes with the 1.x copy that `acme-client` uses, because the two share one algorithm registry. So [node-ca.ts](node-ca.ts) builds each certificate from its ASN.1 parts (`@peculiar/asn1-x509`, `@peculiar/asn1-schema`), and signs it with Node's own ML-DSA (`crypto.sign`). ML-DSA needs Node 24.

**Which certificate a door sends.** Each door picks by the name that the caller asks for (TLS SNI, [door-certs.ts](door-certs.ts)):

- A caller that asks for the node's own `node.<hash>.idknet` gets the node leaf. Friends' nodes ask for this name. `node` is a reserved service name, and the outbound relay never relays it. The bare `<hash>.idknet` gets the CA leaf like other names, because a browser may ask for it (the federation identity, and the planned browser relay), and browsers can not check an ML-DSA certificate.
- In the easy trust mode, a caller that asks for a name on the stored Let's Encrypt certificate, such as `alice.duckdns.org`, gets that certificate, while it has not run out.
- In the easy trust mode, a caller that asks for an app's public name, such as `social.alice.duckdns.org`, gets the Let's Encrypt wildcard for `*.alice.duckdns.org`, while it has not run out. The wildcard covers one label only, so `alice.duckdns.org` keeps the certificate above.
- Every other caller gets the CA leaf, or the self-signed fallback. A browser on an IP address asks for no name, so it gets the CA leaf. A renewed Let's Encrypt certificate reaches both running doors with no restart. The node asks Let's Encrypt for a P-384 key, because Node sends a certificate picked by name only when its key type matches the default's, and the CA leaf is always EC. An older certificate with an RSA key is renewed at the next check.

**Leaf SANs.** `ensureServingCert` puts these names in the leaf:

- `localhost` and `127.0.0.1`
- the host of the saved `nodeUrl` and of the `NODE_URL` setting
- `<hostname>.duckdns.org`, when Duck DNS is set up, and the admin name, when one is set
- the last detected public IP
- `IDK_CERT_EXTRA_SANS`, plus the host LAN IP that the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") reports (`IDK_SIDECAR_URL`). When an answer from the sidecar fails, the node keeps the last LAN IP it had
- `<hash>.idknet` and `*.<hash>.idknet`, so a device that resolves `.idknet` reaches each service under the same trusted leaf. The wildcard covers only this node's hash, never `*.idknet`.

The node then leaves out each DNS name outside the CA's name limit (below): Duck DNS names, a domain in the node URL, and extra names outside `.local` and `.home.arpa`. One such name would make devices refuse the whole leaf. It logs each name it leaves out. Let's Encrypt serves the Duck DNS names in the easy mode.

**The name limit.** A new personal CA carries a critical name constraint. It may sign DNS names under `idknet`, `localhost`, `local`, and `home.arpa`, and any IP address, because the constraint lists no IP rule. Your devices refuse any other DNS name from it, so a stolen CA key can not fake a real website to them. It can still fake `.idknet` names, but only to a device whose DNS points `.idknet` at the attacker. All of `.idknet` is allowed, not only this node's hash, so the planned per-friend leaves can work. The cross-signed copy carries the same limit. A CA made before the limit gets the `no-name-limit` warning in Settings; replace it to get the limit. Android ignores the limit on a CA you install: Chrome and Vivaldi on a Pixel accept a name outside it. An Android phone is then no worse off than with no limit. macOS and iPadOS enforce it.

**The CA file for apps.** The apps you add on the Services page trust the personal CA from a file, `ca.pem`, on a volume of its own (`<apps network>-ca`). The gateway writes the current CA there, and the next CA too once you prepare one ([apps-ca-file.ts](apps-ca-file.ts)). So an app that restarts after you prepare a new CA keeps working after the switch. The gateway writes the file at boot, after each connectivity check, and when you prepare, cancel, or switch to a new CA. It writes only when the CAs changed, and one write at a time. It writes each new copy in a sub-folder, then moves it in place, so an app never reads half a file. The volume holds no key. Apps mount it read-only, and set both `SSL_CERT_FILE` and `SSL_CERT_DIR`, so Go reads no public roots.

**Re-signing while the node runs.** The node signs a new leaf when the current one is not signed by the CA, has fewer than 30 days left, misses a SAN, or has one the node no longer has, such as a Duck DNS name after you disconnect Duck DNS. It checks at boot, after each connectivity check (every 5 minutes), and as soon as you save an address or disconnect Duck DNS in Settings ([serving-cert-refresh.ts](serving-cert-refresh.ts)). Both running doors get the new leaf at once, with no restart. The doors close their idle connections, and the reply to a save closes its own, so a browser meets the new leaf on its next call. A browser that clicked past the warning accepted only the old leaf, so its calls then fail. Settings checks this after each save, and asks you to reload and accept the warning again ([Settings.tsx](../../../client/src/pages/Settings.tsx)). The name check that picks Let's Encrypt stays. The contact card does not carry the leaf, so friends' nodes see no change.

**Friend pinning.** A contact card carries `node_ca`, the node CA (PEM). Friends' nodes store it in `trusted_peers.node_ca_cert_pem`. Each call to a friend's node (the invite, a card update, and the outbound proxy) goes through [pinned-fetch.ts](../net/pinned-fetch.ts). It trusts only that friend's node CA for that one connection, asks for the friend's `node.<hash>.idknet` by name (TLS SNI), at the address in the card, and checks that the leaf is for that name. A door that sends the personal-CA leaf, or a leaf from another node CA, fails the check. No call pins a leaf fingerprint.

One call has no certificate check: the card fetch, `GET /peer-rpc/card/<node code>`. Your node does not have the friend's node CA yet. The card fetch still uses the hybrid key exchange, and your node checks the card itself against the node code (see [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend")).

**TLS rules.** [policy.ts](policy.ts) holds the TLS rules: TLS 1.3 only on every door and on calls to a friend's node. Your node's calls to a friend's node offer only the hybrid `SecP384r1MLKEM1024`. The doors answer calls from friends' nodes and browsers. They accept only the two hybrids: `SecP384r1MLKEM1024` for friends' nodes and `X25519MLKEM768` for browsers. A certificate picked by name gets the door rules too. See [Security](../../../../docs/concerns/security.md "security").

**CA names.** Each new personal CA is named after the node's `.idknet` name, with the year and a short random code, such as "56dccf74.idknet personal CA 2026 a1b2". Your devices show this name in their lists of CAs. The nickname would not do: every fresh node is "my-node" when it makes its first CA, and a nickname can change. Each new CA also has the organization "idk-net". Android lists a CA by its organization, with the name on a second line, so idk-net CAs group together. iOS and macOS show only the name. It has a subject key ID, and each leaf it signs carries that ID as its authority key ID. Two CAs with the same name break the cross-signed path during a CA replacement. A CA never has a path length limit, for the same reason.

**The CA panel.** Settings shows the CA's key type, the date it was made, the date it runs out, and a download link (`GET /identity/ca`). A line warns when the key type is older than P-384, or when the CA runs out within a year. Home shows a small notice for the same warnings, with a link to Settings.

Set `GATEWAY_HTTPS_ENABLED=false` to run with HTTP only. Use this only for local tests.

</details>

<details>
<summary>Replacing the CA (planned)</summary>

You replace the personal CA in Settings, in two steps. You can replace it when its key type is old, when it runs out soon, or when its key leaked.

**Three roles.** The node keeps its CAs in the `node_cas` table, each with a role. At most one of each:

| Role     | What it does                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------- |
| current  | Signs the certificates of both doors. Your contact card carries it.                                      |
| next     | Made by "Prepare a new CA". You can download and install it, but nothing uses it yet. You can cancel it. |
| previous | The old CA, during the overlap. It signs only a cross-signed copy of the current CA.                     |

**The steps.**

1. **Prepare.** The node makes a P-384 CA with the role "next". You install it on your computers and phones. A device can trust both CAs at once, so this breaks nothing. Install the new CA on each browser you use before you switch. If you forget one, click past the warning once, sign in, and download it from Settings → Personal CA.
2. **Switch.** The current CA becomes "previous", and "next" becomes current. The node signs new door certificates with the new CA, and swaps them into the running doors. Your card does not carry the personal CA, so friends' nodes see no change.
3. **Overlap.** The old CA signs a copy of the new CA, which runs out when the overlap ends. The public door sends its certificate with this cross-signed copy. A caller that trusts only the old CA follows the chain to the old CA. A caller that trusts the new CA stops at the new CA. The admin door sends the new chain only, so a browser or phone at home that misses the new CA shows it at once, while you are at home to fix it.
4. **End.** The node deletes the old CA key and the cross-signed copy. The public door then sends the new chain only.

The two CAs must have different names, or the chain checks fail. Each new CA has the year in its name.

The overlap lasts 30 days. You can end it early or extend it. An extension signs a new cross-signed copy, and it can not go past the old CA's own end date. The panel lists your trusted devices, each with "has the new CA" or "not yet". Friends are not listed: their nodes check your node CA, never the personal CA, so a new personal CA does not affect them. A phone has it when it passes the test on the admin door. A phone whose app and road screen get Let's Encrypt shows "not needed" (see [Trusted devices](../device-rpc/README.md "trusted-devices")). When every device has it, the panel and the dashboard offer to end the overlap. If you set up email, the node emails you 3 days before the end when a device is still on "not yet".


</details>

<details>
<summary>Why it works this way</summary>

**A personal CA first, Let's Encrypt as an option.** The CA works on bare LAN IPs and needs no third party, so the node works with no central service. A PWA does not install, and `crypto.subtle` does not run, without a trusted certificate. So the LAN needs a trusted certificate before a phone can become a [trusted device](../device-rpc/README.md "trusted-devices").

**Pin the CA, not the leaf.** A friend's node pins the node CA, not a leaf. So a new address, a renewal, or a new personal-CA leaf does not break any friend.

**Two CAs: one for browsers, one for nodes.** Browsers do not accept ML-DSA certificates yet, so the personal CA stays on P-384 for your devices. Both ends of a call between nodes run idk-net, so that call can use ML-DSA-87 now. The door keeps the two apart by name: only `node.<hash>.idknet` gets the node leaf.

**Scoped pinning.** A node checks a leaf against one specific friend's node CA, and only when it connects to that friend. Nodes never put each other's CAs into an OS trust store.

**CA-leak blast radius.** A leaked node CA lets an attacker in a network-MITM position impersonate that one node to its friends. It cannot forge any other name or node. Requests between nodes are also signed with both node keys, so a CA leak alone cannot forge authenticated content as the node. A leaked personal CA does not reach friends' nodes at all, because they do not use it. With the name limit, a leaked personal CA can fake only `.idknet`, `localhost`, `.local`, and `.home.arpa` names, and IP addresses, to the owner's devices. Without it (an older CA), it is the usual risk of any installed root, limited to MITM on those devices. To recover, replace the personal CA and end the overlap at once. Both CA keys are encrypted with the encryption secret, so a database dump alone does not leak them.

**A cross-signed overlap, not a hard switch.** Phones on the road learn about a new CA at different times. The cross-signed copy lets both CAs work on the public door at once, so no phone is cut off while the new CA reaches it. Let's Encrypt moved browsers to its own root the same way. The owner sets the end, because only the owner knows when every computer and phone has the new CA.

**Transport encryption, not app-layer encryption.** Encryption at the application layer was rejected, because it breaks ActivityPub interop for services such as [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon").

</details>

## Tasks

- [x] Make a personal CA at first boot, and let devices download its certificate
  - [x] Make and sign with the CA, and sign a leaf for a set of names and addresses ([custom-ca.ts](custom-ca.ts))
  - [x] Make the CA once at boot, keep its key encrypted at rest, and serve it at `GET /identity/ca-cert` ([service.ts](../identity/service.ts))
- [x] Serve a leaf signed by the personal CA, with the node's addresses in it
  - [x] Sign the leaf at boot, and sign it again when it is not from the CA, runs out soon, or misses a name ([service.ts](../identity/service.ts))
  - [x] Put the host's LAN address in the leaf, from the [LAN sidecar](../../../../services/lan-sidecar/README.md "lan-sidecar") ([sidecar-lan-ip.ts](../net/sidecar-lan-ip.ts))
- [-] Pin each peer's personal CA from the contact card, with a fallback to the leaf fingerprint ([pinned-fetch.ts](../net/pinned-fetch.ts)) (friends' nodes pin the node CA instead)
- [x] Ask for the friend's `<hash>.idknet` by name (TLS `servername`) on each call to a friend's node, at the same address, so the friend's door can send its personal-CA certificate when it also has a Let's Encrypt one (see [No-install path](../../../../docs/work/public-certificate.md "work-public-certificate"))
- [x] Put the node's own `<hash>.idknet` and `*.<hash>.idknet` names in the leaf ([service.ts](../identity/service.ts))
- [/] Re-sign the leaf while the node runs, not only at boot, so a phone keeps trusting it after an IP change
  - [x] Check on a schedule whether the leaf misses an address or runs out soon, and sign a new one ([serving-cert-refresh.ts](serving-cert-refresh.ts), after each connectivity check)
  - [x] Re-sign the leaf as soon as you save a new address in Settings, not only on the schedule
  - [x] Drop names the node no longer has, such as the Duck DNS names after you disconnect Duck DNS. Today the node re-signs only when the leaf misses a name, so an old name stays in it
  - [x] Swap the new leaf into the running doors without a restart, and keep the name check that picks Let's Encrypt ([door-certs.ts](door-certs.ts))
  - [ ] Keep leaves short (weeks, not 397 days) once the scheduled re-sign works
- [x] Show the CA in Settings, and make new CAs with P-384
  - [x] Keep the node's CAs in a table with a role, and move the `custom_ca_*` columns into it, so an existing node keeps its CA
  - [x] Make new CAs and the leaves they sign with P-384, and sign with the curve and hash of the issuer's key, not a fixed P-256 and SHA-256
  - [x] Give each new CA its own name, with the year in it, and a subject key ID, and put the authority key ID in each leaf. Two CAs with the same name break the cross-signed path. Never give a CA a path length limit, because it breaks the cross-signed path too
  - [x] Give each new CA a critical DNS name limit (`idknet`, `localhost`, `local`, `home.arpa`; IP addresses open), copy it into the cross-signed copy, leave names outside it off the leaf, and warn in Settings about a CA with no limit ([custom-ca.ts](custom-ca.ts) `dnsNameAllowed`, [service.ts](../identity/service.ts))
  - [x] Check that browsers accept a leaf inside the name limit from an installed CA, and refuse one outside it
    - [x] macOS Safari, iPadOS Safari, and Chrome on Android accept a leaf inside the limit
    - [x] Safari, Chrome, and Firefox on a Mac accept `localhost`, a DNS name inside the limit
    - [x] Safari, Chrome, and Firefox on a Mac refuse a leaf for `lvh.me`, a name outside the limit that points to 127.0.0.1. The node's own CA signed the leaf, in a one-time script
    - [x] iPadOS Safari accepts `<mac>.local`, a name inside the limit, and refuses a leaf for `<lan-ip>.sslip.io`, a name outside it
    - [x] Chrome and Vivaldi on Android (a Pixel) accept a leaf for a name outside the limit: Android ignores the limit
  - [x] Show the CA's key type, start date, and end date in Settings
  - [x] Show install steps for a Mac, an iPhone or iPad, and Android under each CA download, and say that iOS installs the CA on one Settings page and trusts it on another ([CaInstallSteps.tsx](../../../client/src/pages/CaInstallSteps.tsx))
  - [x] Warn in Settings and on the dashboard when the key type is older than P-384, or the CA runs out within a year
  - [x] In the easy mode, show a device as "not needed" only when its app and its road screen get Let's Encrypt, because a door sends the CA leaf to an IP address in every mode
- [x] Replace the CA in two steps, with an overlap for the old one
  - [x] Prepare a next CA, offer its download, and let the owner cancel it ([CaPanel.tsx](../../../client/src/pages/CaPanel.tsx))
  - [x] Switch: sign new leaves with the new CA, and swap them into the running doors ([routes.ts](../identity/routes.ts))
  - [x] Sign a cross-signed copy of the new CA with the old one, and send it on the public door only ([custom-ca.ts](custom-ca.ts), [door-certs.ts](door-certs.ts))
  - [x] End the overlap on its date, or at once from Settings: delete the old key and the cross-signed copy ([ca-overlap.ts](ca-overlap.ts))
  - [x] Extend the overlap with a new cross-signed copy, no later than the old CA's own end date
  - [x] Offer the new CA on the road screen, to trusted devices only, so a phone that does not trust the admin door's new certificate yet can install it ([DeviceView.tsx](../../../client/src/pages/DeviceView.tsx))
  - [x] Test the road-screen download on an iPhone or iPad, which installs a CA only as a profile, and change the steps if needed (tested on iPadOS 26.5: iOS offers the file as a profile)
  - [x] List friends and trusted devices with "has the new CA" or "not yet", and offer to end the overlap when everyone has it ([ca-status.ts](../identity/ca-status.ts))
  - [x] List only devices: friends' nodes check `node_ca`, so the personal CA's overlap does not concern them ([ca-status.ts](../identity/ca-status.ts), [CaPanel.tsx](../../../client/src/pages/CaPanel.tsx))
  - [x] Email the owner 3 days before the end when anyone is still on "not yet", once for each end date ([ca-reminder.ts](../identity/ca-reminder.ts))
  - [x] Test over real TLS ([ca-overlap.test.ts](ca-overlap.test.ts)): during the overlap a caller with either CA, or both, connects to the public door, after the end only the new CA works, and the admin door never accepts the old CA. Check only that the call connects or fails, because the client does not report the path it checked
- [>] Pin the resolved address against DNS rebinding on the peer connection path
- [/] Give friends' nodes a post-quantum certificate chain, beside the P-384 chain for browsers (the design is on [Security](../../../../docs/concerns/security.md "security") and [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend"))
  - [-] Move `@peculiar/x509` to 3.x, which can sign with ML-DSA (3.x clashes with the 1.x copy that `acme-client` uses; the node CA is built by hand instead)
  - [x] Build ML-DSA-87 certificates from their ASN.1 parts, and sign them with Node's own ML-DSA ([node-ca.ts](node-ca.ts))
  - [x] Make `node_ca`, an ML-DSA-87 CA, and a leaf for `node.<hash>.idknet`, and keep both keys encrypted at rest ([node-ca.ts](node-ca.ts), [service.ts](../identity/service.ts)). This needs Node 24
  - [x] Send the node leaf to a caller that asks for the `node.<hash>.idknet` name, and the P-384 chain to every other caller ([door-certs.ts](door-certs.ts))
  - [x] Move the node leaf from the bare `<hash>.idknet` to `node.<hash>.idknet`, so browsers that ask for the bare name get a certificate they can check; reserve `node` as a service name; re-sign an older node's leaf at boot ([idknet-host.ts](../proxy/idknet-host.ts) `nodeLeafName`, [node-ca.ts](node-ca.ts) `signNodeLeaf`)
  - [x] Put `node_ca` in the contact card, and pin only `node_ca` on calls to a friend's node ([pinned-fetch.ts](../net/pinned-fetch.ts))
  - [x] Take the personal CA (`tls_ca`) off the contact card, and drop the old `tls_fingerprint` and `tls_ca_cert_pem` columns of a friend, which nothing read ([contact-card.ts](../crypto/contact-card.ts), migration `0029_drop_dead_peer_tls.sql`)
  - [x] Fetch a friend's card with the hybrid key exchange and no certificate check, for the one route `GET /peer-rpc/card/<node code>` only ([Peer RPC](../peer-rpc/README.md "peer-rpc"))
  - [x] Test over real TLS: a caller that asks for `node.<hash>.idknet` gets the ML-DSA-87 leaf, a browser gets the P-384 chain, and a call to a friend's node fails when the door sends only the P-384 chain ([node-ca.test.ts](node-ca.test.ts), [door-certs.test.ts](door-certs.test.ts), [pinned-fetch.test.ts](../net/pinned-fetch.test.ts))
  - [ ] Decide how to replace `node_ca`, and whether it follows the two-step replacement of the personal CA
- [x] Write the personal CA, and the next CA once you prepare one, to a file for apps on a volume of its own ([apps-ca-file.ts](apps-ca-file.ts); see [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon"))
