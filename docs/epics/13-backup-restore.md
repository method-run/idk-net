# Epic 13: Backup & Restore

**Phase:** 5 - Full Experience
**Estimated Complexity:** Low

---

## Services

**Implements:**
- `identity-service` - Backup and restore features (extends Epic 4)

**Public APIs Created:**
- `POST /backup/export` - Generate encrypted backup file
- `POST /backup/import` - Restore from encrypted backup

**Depends On:**
- `identity-service.getIdentity()` - To export identity
- `identity-service.listPeers()` - To export trust store
- `@idk-net/crypto` - For backup encryption (AES-256-GCM)

---

## Description

Implement backup and restore functionality for critical node data: identity (key pair) and trust store (peer relationships). This enables disaster recovery and migration between devices.

---

## Demo

"I export a backup of my node. I set up a new device and restore the backup. My identity and all my peer relationships are preserved."

---

## Stories

### 13.1 Define Backup Format

**As a** system architect
**I want** a well-defined backup format
**So that** backups are portable and future-proof

**Tasks:**
- Define JSON schema for backup file
- Include: identity, trust store, owner account hash
- Version the format
- Document what's included and excluded

**Acceptance Criteria:**
- [ ] Schema documented
- [ ] Version field for compatibility
- [ ] Clear list of included data
- [ ] Clear list of excluded data

**Backup Format:**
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

---

### 13.2 Export Backup API

**As a** node owner
**I want** an API endpoint to create backups
**So that** I can download my data

**Tasks:**
- Create `POST /backup/export` endpoint
- Require owner authentication
- Require passphrase for encryption
- Return encrypted backup file

**Acceptance Criteria:**
- [ ] Endpoint requires owner auth
- [ ] Passphrase required in request body
- [ ] Returns encrypted JSON file
- [ ] File extension is `.idk-backup`

---

### 13.3 Encrypt Backup File

**As a** node owner
**I want** my backup encrypted
**So that** my private key is protected

**Tasks:**
- Derive encryption key from user passphrase
- Use AES-256-GCM for encryption
- Include salt and IV in output
- Wrap in identifiable format

**Acceptance Criteria:**
- [ ] Passphrase required to decrypt
- [ ] Strong encryption (AES-256-GCM)
- [ ] Salt prevents rainbow tables
- [ ] File is not readable without passphrase

**Encryption Flow:**
```
passphrase → PBKDF2 (100k iterations) → key
key + plaintext → AES-256-GCM → ciphertext
output = { salt, iv, ciphertext }
```

---

### 13.4 Export Backup UI

**As a** node owner
**I want** to export backups from the UI
**So that** I can save my data easily

**Tasks:**
- Add "Export Backup" button to Settings
- Prompt for passphrase
- Require passphrase confirmation
- Download file to device
- Show success confirmation

**Acceptance Criteria:**
- [ ] Export accessible from Settings
- [ ] Passphrase entered twice (confirmation)
- [ ] File downloads automatically
- [ ] Clear success message
- [ ] Filename includes date

---

### 13.5 Import Backup API

**As a** node owner
**I want** an API endpoint to restore from backup
**So that** I can recover my node

**Tasks:**
- Create `POST /backup/import` endpoint
- Accept backup file and passphrase
- Decrypt and validate backup
- Overwrite current data (with confirmation)

**Acceptance Criteria:**
- [ ] Accepts encrypted backup file
- [ ] Decrypts with passphrase
- [ ] Validates backup format
- [ ] Returns error for wrong passphrase
- [ ] Returns error for corrupted file

---

### 13.6 Restore Backup During Setup

**As a** user setting up a new device
**I want** to restore from backup during setup
**So that** I can migrate easily

**Tasks:**
- Add "Restore from Backup" option in setup wizard
- Upload backup file
- Enter passphrase
- Import data and complete setup

**Acceptance Criteria:**
- [ ] Option available during setup
- [ ] File upload works
- [ ] Passphrase decrypts
- [ ] Identity and trust store restored
- [ ] Proceeds to dashboard after restore

---

### 13.7 Restore Backup from Settings

**As a** node owner
**I want** to restore a backup on an existing node
**So that** I can recover or sync data

**Tasks:**
- Add "Import Backup" to Settings
- Show warning about overwriting
- Require current owner password
- Upload and restore

**Acceptance Criteria:**
- [ ] Import accessible from Settings
- [ ] Clear warning about data loss
- [ ] Requires current password
- [ ] Successful restore shows confirmation
- [ ] Session may require re-login

---

### 13.8 Validate Backup Before Restore

**As a** node
**I want** to validate backups before restoring
**So that** corrupted data doesn't break things

**Tasks:**
- Check version compatibility
- Validate all required fields present
- Verify public/private key match
- Validate trust store entries

**Acceptance Criteria:**
- [ ] Version checked for compatibility
- [ ] Missing fields cause rejection
- [ ] Key pair integrity verified
- [ ] Clear error messages for failures

---

### 13.9 Backup Reminder

**As a** node owner
**I want** reminders to backup
**So that** I don't lose my data

**Tasks:**
- Track last backup date
- Show reminder on dashboard after 30 days
- Dismissible reminder
- Setting to disable reminders

**Acceptance Criteria:**
- [ ] Reminder appears after 30 days
- [ ] Links to export function
- [ ] Can be dismissed
- [ ] Reappears after another 30 days

---

## Technical Notes

### What's Backed Up

| Data | Included | Reason |
|------|----------|--------|
| Identity (keys) | Yes | Core identity |
| Trust store | Yes | Peer relationships |
| Owner credentials | Yes | Access control |
| Guestbook entries | No (MVP) | Can add later |
| Service data | No | Service-specific |
| Logs | No | Transient |
| Network config | No | Device-specific |

### Security Considerations

1. **Passphrase strength** - Enforce minimum length? Warn on weak?
2. **Backup storage** - User's responsibility; remind about secure storage
3. **Key exposure** - Even encrypted, backup is sensitive

### Encryption Parameters

```javascript
const PBKDF2_ITERATIONS = 100000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const KEY_LENGTH = 32; // 256 bits
const ALGORITHM = 'aes-256-gcm';
```

### Migration Considerations

- Version field allows future format changes
- Unknown fields should be preserved (forward compatibility)
- Document migration path for breaking changes

---

## Open Questions

1. **Include guestbook entries?** - Nice to have, not MVP. Add later.
2. **Automatic cloud backup?** - Out of scope. User manages files.
3. **Backup to peer?** - Interesting future feature; out of MVP.
4. **Partial restore?** - No, all-or-nothing for MVP.
5. **Backup schedule?** - Manual only for MVP. Auto-backup later.
