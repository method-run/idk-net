# Epic 11: Mobile PWA

**Phase:** 5 - Full Experience
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `management-ui` - PWA enhancements (extends Epic 7)

**Public APIs Created:**
- None (frontend-only features)

**Depends On:**
- `management-ui` base from Epic 7
- `identity-service.getContactCard()` - For offline caching
- `identity-service.addPeer()` - For QR code scanning flow

---

## Description

Enhance the Management UI to work as a Progressive Web App (PWA) on mobile devices. This includes installability, offline caching of the contact card, QR code scanning, and responsive design optimizations for phone screens.

---

## Demo

"I install the PWA on my phone. I can show my QR code offline. I can scan a friend's QR code to add them as a peer. The UI works well on a small screen."

---

## Stories

### 11.1 PWA Manifest and Service Worker

**As a** mobile user
**I want** to install the app on my home screen
**So that** it feels like a native app

**Tasks:**
- Create `manifest.json` with app metadata
- Configure icons for different sizes
- Set up service worker for basic caching
- Configure theme colors and display mode

**Acceptance Criteria:**
- [ ] "Add to Home Screen" prompt appears on supported browsers
- [ ] Installed app has proper icon and name
- [ ] Opens in standalone mode (no browser chrome)
- [ ] Splash screen appears on launch

**Manifest Example:**
```json
{
  "name": "IDK-Net",
  "short_name": "IDK-Net",
  "start_url": "/",
  "display": "standalone",
  "theme_color": "#1a1a1a",
  "background_color": "#ffffff",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

---

### 11.2 Offline Contact Card Cache

**As a** mobile user
**I want** my contact card available offline
**So that** I can share it even without internet

**Tasks:**
- Store contact card in IndexedDB on fetch
- Update cache when contact card changes
- Display cached card when offline
- Show "offline" indicator

**Acceptance Criteria:**
- [ ] Contact card stored after first fetch
- [ ] Cache updates when endpoints change
- [ ] Offline mode shows cached card with QR
- [ ] Clear indicator when offline

---

### 11.3 QR Code Camera Scanning

**As a** mobile user
**I want** to scan a friend's QR code
**So that** I can add them as a peer easily

**Tasks:**
- Implement QR scanner using camera API
- Request camera permission gracefully
- Parse scanned contact card JSON
- Pre-fill "Add Peer" form with scanned data

**Acceptance Criteria:**
- [ ] "Scan QR" button opens camera
- [ ] Camera permission requested with explanation
- [ ] Valid QR code populates add peer form
- [ ] Invalid QR shows error message
- [ ] Works on Android Chrome

**Libraries:**
- `html5-qrcode` - widely compatible
- `@zxing/browser` - more features

---

### 11.4 Camera API Fallback

**As a** mobile user on iOS Safari
**I want** an alternative to camera scanning
**So that** I can add peers despite PWA limitations

**Tasks:**
- Detect when camera API unavailable
- Show copy/paste fallback instructions
- Allow pasting contact card JSON directly
- Native camera app can scan QR, user copies result

**Acceptance Criteria:**
- [ ] Fallback shown when camera unavailable
- [ ] Clear instructions for manual flow
- [ ] Paste field accepts contact card JSON
- [ ] Validation same as camera flow

**Fallback Flow:**
1. Open phone's native camera
2. Scan QR code
3. QR contains JSON text
4. Copy the JSON
5. Paste into "Add Peer" field

---

### 11.5 Local Network Discovery

**As a** mobile user on home WiFi
**I want** the app to auto-detect my node
**So that** I don't have to type the address

**Tasks:**
- Try `https://idk-net.local:8080` automatically
- Try common port variations
- Store successful endpoint
- Allow manual override

**Acceptance Criteria:**
- [ ] App tries local discovery on open
- [ ] Success connects automatically
- [ ] Failure falls back to manual entry
- [ ] "Change server" option in settings

---

### 11.6 Responsive Mobile Layout

**As a** mobile user
**I want** the UI to work well on small screens
**So that** I can manage my node comfortably

**Tasks:**
- Review all pages for mobile breakpoints
- Convert tables to cards on small screens
- Collapsible navigation (hamburger menu)
- Touch-friendly button sizes (min 44px)
- Test on various screen sizes

**Acceptance Criteria:**
- [ ] All pages usable on 375px width
- [ ] No horizontal scrolling
- [ ] Navigation accessible via hamburger
- [ ] Buttons easily tappable
- [ ] Forms work with mobile keyboard

---

### 11.7 Share Contact Card via Native Share

**As a** mobile user
**I want** to share my contact card using the share sheet
**So that** I can send it via any app

**Tasks:**
- Use Web Share API when available
- Share contact card as JSON text
- Fallback to copy-to-clipboard
- Option to share just the QR code image

**Acceptance Criteria:**
- [ ] "Share" button uses native share sheet
- [ ] Can share as text (JSON)
- [ ] Can share as image (QR code)
- [ ] Fallback copies to clipboard

---

### 11.8 HTTPS Certificate Warning Handling

**As a** mobile user
**I want** clear guidance on accepting self-signed certificates
**So that** I can access my node securely

**Tasks:**
- Document certificate acceptance flow per browser
- In-app guidance when connection fails
- Instructions for iOS Safari, Android Chrome
- Consider certificate pinning after first visit

**Acceptance Criteria:**
- [ ] Clear error message when cert rejected
- [ ] Link to help documentation
- [ ] Step-by-step for each major browser
- [ ] Works after user accepts cert

---

### 11.9 Push Notification Preparation

**As a** system architect
**I want** to prepare for push notifications
**So that** we can add them later

**Tasks:**
- Research Web Push API requirements
- Document what's needed (VAPID keys, service worker)
- Stub notification permission request
- Note: actual notifications are post-MVP

**Acceptance Criteria:**
- [ ] Documentation of push notification requirements
- [ ] Service worker capable of handling push
- [ ] No actual notifications sent (yet)
- [ ] Clear path to enable later

---

## Technical Notes

### Browser Support Matrix

| Browser | PWA Install | Camera API | Web Share |
|---------|-------------|------------|-----------|
| Chrome Android | Yes | Yes | Yes |
| Safari iOS | Limited | Limited | Yes |
| Firefox Android | Limited | Yes | Yes |
| Chrome iOS | No | No | Yes |

### iOS Limitations

- PWAs on iOS have restricted capabilities
- Camera API may not work
- Push notifications limited
- Storage may be cleared after 7 days of non-use

Design with fallbacks for all features.

### Testing Devices

Recommend testing on:
- Modern Android phone (Pixel, Samsung)
- iPhone (latest iOS)
- iPad
- Various screen sizes

### Offline Strategy

Cache only:
- Static assets (JS, CSS, images)
- User's own contact card

Don't cache:
- Peer list (stale data is confusing)
- Guestbook entries
- Dynamic settings

---

## Open Questions

1. **Push notifications in MVP?** - No, stub only. Add later.
2. **Biometric auth?** - Out of MVP scope. Password only.
3. **NFC for contact sharing?** - Out of MVP scope. QR is enough.
4. **Background sync?** - Out of MVP scope. Manual refresh.
