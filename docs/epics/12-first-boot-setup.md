# Epic 12: First-Boot Setup

> **Status: SPECIFICATION — NOT YET IMPLEMENTED.** This describes a planned interactive setup wizard. Current first-boot is a simple password creation page. See [docs/CROSS_NETWORK_SETUP.md](../CROSS_NETWORK_SETUP.md) for actual setup instructions.

**Phase:** 5 - Full Experience
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `management-ui` - Setup wizard (extends Epic 7)
- `auth-gateway` - Setup mode routing (extends Epic 5)

**Public APIs Created:**
- `GET /setup/status` - Check if setup is required
- `POST /setup/owner` - Create owner account
- `POST /setup/identity` - Create node identity
- `POST /setup/complete` - Finalize setup

**Depends On:**
- `identity-service.createIdentity()` - To generate node identity
- `network-service.detectPublicIp()` - To show network status during setup
- `network-service.requestUpnpForward()` - To configure port forwarding
- `network-service.startMdns()` - To enable local discovery during setup
- `management-ui` base from Epic 7

---

## Description

Implement the first-boot experience that guides new users through setting up their node. This includes the setup wizard, network detection, identity creation, and owner account setup. The goal is plug-and-play simplicity.

---

## Demo

"I plug in the device, connect to its WiFi, and a setup wizard walks me through creating my identity and account. The device is ready to use in under 5 minutes."

---

## Stories

### 12.1 First-Boot Detection

**As a** node
**I want** to detect first-boot state
**So that** I can trigger the setup wizard

**Tasks:**
- Check for existing identity on startup
- Check for existing owner account
- If either missing, enter setup mode
- Redirect all requests to setup wizard

**Acceptance Criteria:**
- [ ] Fresh install triggers setup mode
- [ ] Setup mode blocks other routes
- [ ] Existing identity skips setup
- [ ] Setup state persisted (not re-triggered on restart)

---

### 12.2 mDNS Announcement During Setup

**As a** user on local network
**I want** to find my device at `idk-net.local`
**So that** I don't need to know its IP

**Tasks:**
- Start mDNS broadcasting immediately on boot
- Announce before setup complete
- Use consistent name (`idk-net.local`)
- Continue after setup

**Acceptance Criteria:**
- [ ] `idk-net.local` resolves during setup
- [ ] Works on fresh device
- [ ] Works on common OSes (macOS, iOS, Android)

---

### 12.3 Ad-Hoc WiFi Setup Network

**As a** user without mDNS
**I want** the device to create a WiFi network
**So that** I can connect and set it up

**Tasks:**
- Create temporary WiFi network on boot (e.g., `IDK-NET-XXXX`)
- No password for setup simplicity
- Captive portal redirects to setup wizard
- Disable after setup complete

**Acceptance Criteria:**
- [ ] WiFi network visible on boot
- [ ] Connection redirects to setup page
- [ ] Network disabled after setup
- [ ] SSID includes random suffix

**Hardware Requirement:** Raspberry Pi has built-in WiFi for this.

**Note:** This requires specific hardware support and may be deferred to post-MVP for software-only development.

---

### 12.4 Setup Wizard UI

**As a** new user
**I want** a step-by-step setup wizard
**So that** I can configure my node easily

**Tasks:**
- Create multi-step wizard component
- Steps: Welcome → Account → Identity → Network → Complete
- Progress indicator
- Back/Next navigation
- Save progress between steps

**Acceptance Criteria:**
- [ ] Clean, simple wizard UI
- [ ] Progress visible (step 1 of 5)
- [ ] Can go back to previous steps
- [ ] Mobile-friendly layout

---

### 12.5 Owner Account Creation

**As a** new user
**I want** to create an admin account
**So that** I can manage my node

**Tasks:**
- Username and password form
- Password strength requirements (min 8 chars)
- Confirm password field
- Store securely (bcrypt hash)

**Acceptance Criteria:**
- [ ] Username required
- [ ] Password minimum length enforced
- [ ] Confirmation must match
- [ ] Clear error messages
- [ ] Password stored securely

---

### 12.6 Identity Creation (Nickname Selection)

**As a** new user
**I want** to choose my node's nickname
**So that** peers know who I am

**Tasks:**
- Nickname input field
- Validate format (alphanumeric, dots, max 64 chars)
- Suggest based on device name or username
- Generate key pair on completion

**Acceptance Criteria:**
- [ ] Nickname suggestions offered
- [ ] Validation with clear errors
- [ ] Key pair generated automatically
- [ ] Contact card created

---

### 12.7 Network Configuration Step

**As a** new user
**I want** to configure network settings
**So that** peers can reach my node

**Tasks:**
- Detect public IP automatically
- Check for CGNAT (warn if detected)
- Attempt UPnP port forwarding
- Show result with explanation
- Offer manual port forwarding instructions

**Acceptance Criteria:**
- [ ] Public IP displayed
- [ ] CGNAT warning if applicable
- [ ] UPnP result shown (success/failure)
- [ ] Link to manual instructions if UPnP fails
- [ ] Clear next steps

---

### 12.8 Port Selection

**As a** new user
**I want** to choose my gateway port
**So that** I can avoid conflicts

**Tasks:**
- Default to 8080
- Allow changing to different port
- Check if port is available locally
- Update UPnP forwarding if changed

**Acceptance Criteria:**
- [ ] Default port pre-filled
- [ ] Port conflict detected and warned
- [ ] Common ports suggested (8080, 8443, 3000)
- [ ] UPnP updated with new port

---

### 12.9 Setup Completion

**As a** new user
**I want** to complete setup and start using my node
**So that** I can begin adding peers

**Tasks:**
- Summary of configuration
- "Complete Setup" button
- Disable setup mode
- Redirect to dashboard
- Show identity QR code prominently

**Acceptance Criteria:**
- [ ] Summary shows all choices
- [ ] Completion finalizes configuration
- [ ] Redirects to dashboard
- [ ] QR code displayed for sharing
- [ ] PWA install prompt offered

---

### 12.10 Setup Skip for Development

**As a** developer
**I want** to skip or automate setup
**So that** I can develop faster

**Tasks:**
- Environment variable to skip setup
- Seed script for development identity
- Auto-generate owner account in dev mode
- Document development shortcuts

**Acceptance Criteria:**
- [ ] `SKIP_SETUP=true` bypasses wizard
- [ ] `npm run seed` creates test identity
- [ ] Development docs explain setup
- [ ] Production mode requires real setup

---

### 12.11 WiFi Credential Configuration (WiFi-Only Devices)

**As a** user with a WiFi-only device
**I want** to enter my home WiFi credentials
**So that** the device can join my network

**Tasks:**
- WiFi network selection (scan available networks)
- Password entry
- Test connection before committing
- Reconnection handling

**Acceptance Criteria:**
- [ ] Available networks listed
- [ ] Password can be entered
- [ ] Connection tested
- [ ] Error handling for wrong password
- [ ] Device joins home network after setup

**Note:** This is more complex and may be post-MVP.

---

## Technical Notes

### Setup State Machine

```
┌─────────────┐
│   BOOT      │
└──────┬──────┘
       │
       ▼
┌─────────────┐     ┌─────────────┐
│ Check for   │──→  │  NORMAL     │ (identity exists)
│ identity    │     │  OPERATION  │
└──────┬──────┘     └─────────────┘
       │ (no identity)
       ▼
┌─────────────┐
│   SETUP     │──→ (on completion) ──→ NORMAL OPERATION
│   MODE      │
└─────────────┘
```

### Ad-Hoc WiFi Implementation

Raspberry Pi can run in AP mode using:
- `hostapd` for access point
- `dnsmasq` for DHCP
- Captive portal via iptables redirect

This is hardware-specific and may be a separate installable component.

### Security During Setup

- Setup happens on local network only
- No internet exposure during setup
- Password set before any external access possible
- Consider: timeout for setup mode (restart setup after 24h of no progress?)

---

## Open Questions

1. **Ethernet vs WiFi priority?** - If both available, use Ethernet
2. **What if setup interrupted?** - Save progress, resume on next visit
3. **Factory reset?** - Add later; for now, reinstall
4. **Multiple users?** - One owner account for MVP
5. **Ad-hoc WiFi in MVP?** - May defer; mDNS is primary discovery
