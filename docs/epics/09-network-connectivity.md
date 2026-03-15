# Epic 9: Network Connectivity

> **Status: SPECIFICATION — PARTIALLY IMPLEMENTED.** Manual endpoint configuration and STUN-based IP detection are implemented. UPnP, CGNAT detection, connection self-test, and gossip protocol are not yet built. See [docs/CROSS_NETWORK_SETUP.md](../CROSS_NETWORK_SETUP.md) for current setup instructions.

**Phase:** 4 - Multi-Node Communication
**Estimated Complexity:** High (external dependencies)

---

## Services

**Implements:**
- `network-service` - Network discovery and connectivity

**Public APIs Created:**
- `network-service.detectPublicIp()` - Detect current public IP
- `network-service.onIpChange(callback)` - Subscribe to IP change events
- `network-service.startMdns(hostname)` - Start mDNS broadcasting
- `network-service.requestUpnpForward(port)` - Request UPnP port forwarding
- `network-service.testConnectivity()` - Self-test external reachability

**Depends On:**
- `identity-service.getContactCard()` - To update contact card with new endpoints
- `identity-service.updateEndpoints(endpoints)` - To persist endpoint changes (new API)
- `@idk-net/peer-client` - For connectivity self-test (optional)

---

## Description

Implement the networking layer that enables nodes to be reachable from the internet and discoverable on local networks. This includes mDNS for local discovery, public IP detection, and UPnP for automatic port forwarding.

**Risk:** This epic has the highest uncertainty. mDNS, UPnP, and NAT behavior vary by router, ISP, and network configuration. Extensive testing on real hardware is required.

---

## Demo

"My node is reachable from the internet via my public IP. On local network, it's discoverable as `idk-net.local`. The UI shows my current public IP and port forwarding status."

---

## Stories

### 9.1 Public IP Detection

**As a** node
**I want** to know my public IP address
**So that** peers on other networks can reach me

**Tasks:**
- Create service that queries external IP detection APIs
- Use multiple providers for redundancy (ipify, ifconfig.me)
- Handle failures gracefully
- Store current public IP in database
- Run on startup and periodically (every 10 minutes)

**Acceptance Criteria:**
- [ ] Detects public IP on startup
- [ ] Handles API failures (retry, fallback)
- [ ] Stores IP with timestamp
- [ ] Returns null/error if all providers fail
- [ ] Works behind standard NAT

```typescript
interface PublicIpResult {
  ip: string;
  detectedAt: Date;
  provider: string;
}

async function detectPublicIp(): Promise<PublicIpResult | null>;
```

---

### 9.2 IP Change Detection

**As a** node
**I want** to detect when my public IP changes
**So that** I can notify peers

**Tasks:**
- Compare current IP to stored IP on each check
- Trigger event when IP changes
- Store IP history (last N changes)
- Log IP changes

**Acceptance Criteria:**
- [ ] IP change triggers `ip_changed` event
- [ ] Event includes old and new IP
- [ ] History kept for debugging (last 10 changes)
- [ ] Rate limited (don't flood on flapping)

---

### 9.3 Contact Card Endpoint Update

**As a** node
**I want** my contact card to reflect current endpoints
**So that** new peers get accurate connection info

**Tasks:**
- Regenerate contact card when endpoints change
- Include public IP if available
- Include local mDNS name
- Include gateway port
- Update stored contact card

**Acceptance Criteria:**
- [ ] Contact card includes public IP when detected
- [ ] Contact card includes `idk-net.local` (or configured name)
- [ ] Port matches gateway configuration
- [ ] QR code updates when endpoints change

---

### 9.4 mDNS Broadcasting

**As a** node on a local network
**I want** to announce myself via mDNS
**So that** local devices can discover me

**Tasks:**
- Implement mDNS responder for `idk-net.local`
- Broadcast on startup
- Re-broadcast periodically
- Include service port in record

**Acceptance Criteria:**
- [ ] `idk-net.local` resolves to node's local IP
- [ ] Works on macOS, Linux (different mDNS stacks)
- [ ] Survives network reconnection
- [ ] Doesn't conflict with other .local names

**Libraries:**
- `bonjour-service` (Node.js)
- `mdns` (native bindings)

---

### 9.5 mDNS Custom Hostname

**As a** node owner
**I want** to configure my mDNS hostname
**So that** I can have a memorable local name

**Tasks:**
- Make mDNS hostname configurable (default: `idk-net.local`)
- Derive from node nickname if desired (`alice.local`)
- Validate hostname format
- Update mDNS when hostname changes

**Acceptance Criteria:**
- [ ] Default hostname is `idk-net.local`
- [ ] Can be changed in settings
- [ ] Invalid hostnames rejected
- [ ] Change takes effect without restart

---

### 9.6 UPnP Port Forwarding

**As a** node behind a NAT router
**I want** automatic port forwarding
**So that** peers can reach me from the internet

**Tasks:**
- Implement UPnP client using `nat-upnp-ts` or similar
- Request port forwarding on startup
- Renew periodically before lease expires
- Handle routers that don't support UPnP
- Store forwarding status

**Acceptance Criteria:**
- [ ] Attempts UPnP on startup
- [ ] Success: port is forwarded, status saved
- [ ] Failure: clear error message, fallback offered
- [ ] Lease renewed before expiration
- [ ] Works with common consumer routers

---

### 9.7 Port Forwarding Status Display

**As a** node owner
**I want** to see my port forwarding status
**So that** I know if peers can reach me

**Tasks:**
- Add network status to Management UI
- Show: public IP, port, forwarding method
- Show: success/failure of UPnP
- Provide manual forwarding instructions if UPnP failed

**Acceptance Criteria:**
- [ ] Dashboard shows public IP
- [ ] Shows "Port forwarding: UPnP active" or "Manual required"
- [ ] Link to manual forwarding instructions
- [ ] Shows last check timestamp

---

### 9.8 Connection Self-Test

**As a** node owner
**I want** to verify I'm reachable from the internet
**So that** I know my setup is correct

**Tasks:**
- Create endpoint that external service can hit
- Use external service to test connectivity
- Report success/failure in UI
- Run on demand and optionally on IP change

**Acceptance Criteria:**
- [ ] "Test Connectivity" button in UI
- [ ] Uses external service to verify reachability
- [ ] Shows success with response time
- [ ] Shows failure with diagnostic hints
- [ ] Works behind UPnP and manual forwarding

**Option A:** Use public "port check" service
**Option B:** Build simple echo service for idk-net users

---

### 9.9 CGNAT Detection

**As a** node owner behind CGNAT
**I want** to know I can't be reached externally
**So that** I understand my limitations

**Tasks:**
- Detect CGNAT by comparing public IP to gateway IP
- Display warning in UI if CGNAT detected
- Explain limitations (local network only)
- Suggest alternatives (peer-assisted relay, future feature)

**Acceptance Criteria:**
- [ ] CGNAT detected automatically
- [ ] Clear warning displayed
- [ ] Explains what CGNAT means
- [ ] Node still works for local network
- [ ] Doesn't repeatedly warn

---

### 9.10 Email Notification for IP Changes

**As a** node owner
**I want** email notifications when my IP changes
**So that** I can manually update peers if needed

**Tasks:**
- Add email configuration to settings
- Send email when public IP changes
- Include old IP, new IP, timestamp
- Throttle notifications (max 1 per hour)

**Acceptance Criteria:**
- [ ] Email config optional
- [ ] Email sent on IP change
- [ ] Includes useful information
- [ ] Rate limited
- [ ] Failed sends logged, don't crash node

---

## Technical Notes

### mDNS Libraries

| Library | Pros | Cons |
|---------|------|------|
| `bonjour-service` | Pure JS, cross-platform | May have edge cases |
| `mdns` | Native bindings, reliable | Requires build tools |
| Custom | Full control | More work |

Recommend starting with `bonjour-service`, fall back to native if issues.

### UPnP Libraries

| Library | Notes |
|---------|-------|
| `nat-upnp-ts` | TypeScript, active maintenance |
| `nat-upnp` | Original, less maintained |
| `node-upnp-control` | Alternative |

### Testing Strategy

Network features are hard to test automatically:
- **Unit tests:** Mock network APIs
- **Integration tests:** Docker network simulation
- **Manual tests:** Real hardware required
  - Consumer routers (Netgear, TP-Link, etc.)
  - ISP routers (often have UPnP disabled)
  - Mesh systems (Eero, Google Wifi)

### Failure Modes

| Failure | Detection | User Action |
|---------|-----------|-------------|
| No public IP | All providers fail | Check internet connection |
| CGNAT | Public != Gateway IP | Contact ISP or use local only |
| UPnP disabled | UPnP request fails | Enable in router or manual forward |
| Port blocked | Self-test fails | Try different port, check firewall |

---

## Open Questions

1. **Multiple network interfaces?** - Use first non-loopback; let user override
2. **IPv6?** - Out of MVP scope; IPv4 only
3. **Dynamic DNS in this epic?** - Move to future epic; manual hostname for now
4. **VPN detection?** - Warn if traffic might not work (low priority)
