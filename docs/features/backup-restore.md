---
id: backup-restore
title: Backup and restore
summary: >-
  You will save an encrypted backup of your node's identity and friends list. You will restore
  it on a new device and keep your identity and friendships.
parent: identity
parents:
  feature: safety
  concern: data-safety
kind: feature
aliases: [backup, restore, export, import, .idk-backup, Backup and restore]
tags: [system/gateway/identity/backup-restore, feature/safety/backup-restore, concern/data-safety/backup-restore]
---

# Backup and restore

Your node's identity is its key pair. Your friends know your node by that key. If you lose the key, your friends must add you again as a new node.

This feature is not built yet. Today, if you delete the node's data (for example with `docker compose down -v`), you lose the identity, and you can not get it back.

With this feature, you will export one encrypted backup file from Settings. You protect it with a passphrase. You can restore the file during first setup on a new device, or from Settings on an existing node. The restore brings back your identity, your friends list, and your owner login.

<details>
<summary>How it works</summary>

This is the planned design. Nothing below is built.

**What the backup holds.**

| Data | Included | Reason |
|---|---|---|
| Identity (keys) | Yes | Core identity |
| Trust store | Yes | Peer relationships |
| Owner credentials | Yes | Access control |
| Guestbook entries | Not at first | Can add later |
| Service data | No | Each service owns its data. A GoToSocial app has its own backup and restore commands on its setup page (see [Federated apps (Mastodon-style social)](./mastodon.md "mastodon")) |
| Logs | No | Short-lived |
| Network config | No | Belongs to one device |

**Format** (version 1, before encryption):

```json
{
  "version": 1,
  "exported_at": "2025-01-01T12:00:00Z",
  "identity": {
    "nickname": "alice.home",
    "public_key": "ed25519:ABC...",
    "private_key_encrypted": "base64..."
  },
  "trust_store": [
    {
      "nickname": "bob.home",
      "public_key": "ed25519:XYZ...",
      "endpoints": ["192.168.1.100:8080"],
      "access_policy": "allow_all",
      "service_exceptions": [],
      "allow_sharing": true,
      "status": "trusted",
      "notes": "Friend from work"
    }
  ],
  "owner": {
    "username": "alice",
    "password_hash": "bcrypt:..."
  }
}
```

The `version` field allows later format changes. A restore keeps fields that it does not know, for forward compatibility. Breaking changes need a documented migration path.

**Encryption.**

```
passphrase -> PBKDF2 (100,000 iterations, 16-byte salt) -> 32-byte key
key + plaintext -> AES-256-GCM (12-byte IV) -> ciphertext
file = { salt, iv, ciphertext }
```

The file extension is `.idk-backup`. The file name includes the date.

**API.**

- `POST /backup/export`: owner session required. The body has the passphrase. Returns the encrypted file.
- `POST /backup/import`: takes the file and the passphrase. Decrypts and validates, then replaces the current data. Returns a clear error for a wrong passphrase or a damaged file.

**Validation before restore.** Check the version, check that all required fields exist, check that the public and private keys match, and check each trust-store entry.

**Security.** The backup holds the private key, so it is sensitive even when encrypted. The owner is responsible for storing it safely; the UI reminds them. Passphrase strength rules are still open.

</details>

<details>
<summary>Open questions</summary>

- Include guestbook entries? Nice to have, later.
- Enforce a minimum passphrase length, or only warn about weak passphrases?
- The node now encrypts private keys at rest with a key derived from a node secret, and it also holds the TLS key of its self-signed certificate. A personal CA is planned. The format above predates this. Decide whether the backup re-encrypts keys under the passphrase and whether it will include the CA.
- The format shows a bcrypt owner hash; the node now hashes the owner password with argon2id. Update the format to match.
- Automatic cloud backup, backup to a peer, partial restore, and scheduled backups are out of scope for now. Restore is all or nothing; backups are manual.

</details>

## Tasks

- [ ] Define the backup format
  - [ ] Document the schema
  - [ ] Add a version field
  - [ ] List the included data
  - [ ] List the excluded data
- [ ] Export a backup through the API
  - [ ] Require an owner session
  - [ ] Require a passphrase in the request body
  - [ ] Return an encrypted JSON file
  - [ ] Use the `.idk-backup` file extension
- [ ] Encrypt the backup file
  - [ ] Require the passphrase to decrypt
  - [ ] Encrypt with AES-256-GCM
  - [ ] Use a random salt
  - [ ] Make the file unreadable without the passphrase
- [ ] Export a backup from the dashboard
  - [ ] Put export in Settings
  - [ ] Ask for the passphrase twice
  - [ ] Download the file automatically
  - [ ] Show a clear success message
  - [ ] Put the date in the file name
- [ ] Import a backup through the API
  - [ ] Accept an encrypted backup file
  - [ ] Decrypt with the passphrase
  - [ ] Validate the backup format
  - [ ] Return an error for a wrong passphrase
  - [ ] Return an error for a damaged file
- [ ] Restore a backup during first setup
  - [ ] Offer restore in the setup flow
  - [ ] Accept a file upload
  - [ ] Decrypt with the passphrase
  - [ ] Restore the identity and the trust store
  - [ ] Go to the dashboard after the restore
- [ ] Restore a backup from Settings
  - [ ] Put import in Settings
  - [ ] Warn clearly that the restore replaces current data
  - [ ] Require the current owner password
  - [ ] Show a confirmation after a successful restore
  - [ ] Ask the owner to log in again when needed
- [ ] Validate a backup before restore
  - [ ] Check that the version is compatible
  - [ ] Reject a backup with missing fields
  - [ ] Check that the key pair matches
  - [ ] Give clear error messages
- [ ] Remind the owner to make a backup
  - [ ] Show a reminder 30 days after the last backup
  - [ ] Link the reminder to export
  - [ ] Let the owner dismiss the reminder
  - [ ] Show the reminder again after another 30 days
