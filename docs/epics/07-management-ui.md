# Epic 7: Management UI

**Phase:** 3 - User Interface
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `management-ui` - React web frontend

**Public APIs Created:**
- None (consumes APIs from other services)

**Depends On:**
- `identity-service.getIdentity()` - Display node identity
- `identity-service.getContactCard()` - Generate QR code
- `identity-service.listPeers()` - Display peer list
- `identity-service.addPeer()` - Add new peers
- `identity-service.updatePeer()` - Manage peer permissions
- `guestbook` API - Read/write guestbook entries (optional, for full demo)

---

## Description

Build a React web interface for managing the node - viewing identity, managing peers, reading/writing guestbook entries, and configuring settings. This is the primary way users interact with their node.

---

## Demo

"I can open the management UI in a browser, see my node's identity and QR code, view and accept pending peer requests, and read my guestbook."

---

## Stories

### 7.1 React Project Setup

**As a** developer
**I want** a React frontend setup
**So that** I can build the management UI

**Tasks:**
- Initialize Vite + React + TypeScript project
- Configure path aliases to match backend
- Set up Tailwind CSS (or similar utility CSS)
- Create component library foundation
- Add to docker-compose as static file server

**Acceptance Criteria:**
- [ ] `npm run dev` starts dev server with HMR
- [ ] `npm run build` produces production bundle
- [ ] TypeScript strict mode enabled
- [ ] Basic styling system in place
- [ ] Served by gateway at `/` or `/admin`

---

### 7.2 API Client Layer

**As a** frontend developer
**I want** a typed API client
**So that** I can call backend APIs safely

**Tasks:**
- Create API client module with fetch wrapper
- Add types matching all backend endpoints
- Handle authentication (owner session)
- Handle errors consistently

**Acceptance Criteria:**
- [ ] All backend endpoints have typed client functions
- [ ] Errors are caught and surfaced to UI
- [ ] Auth token managed automatically
- [ ] Loading states are easy to track

```typescript
// Example usage
const peers = await api.peers.list();
await api.peers.updateStatus(publicKey, 'trusted');
```

---

### 7.3 Owner Authentication

**As a** node owner
**I want** to log in to the management UI
**So that** only I can manage my node

**Tasks:**
- Create login page with username/password form
- Create session-based auth (not peer signatures)
- Store session token in localStorage/cookie
- Add logout functionality
- Redirect to login when session expires

**Acceptance Criteria:**
- [ ] Login form validates inputs
- [ ] Invalid credentials show error message
- [ ] Successful login redirects to dashboard
- [ ] Session persists across page refresh
- [ ] Logout clears session and redirects

---

### 7.4 Dashboard Page

**As a** node owner
**I want** a dashboard overview
**So that** I can see my node's status at a glance

**Tasks:**
- Create dashboard page component
- Show node nickname and status (online/offline)
- Show peer count (total, pending, trusted)
- Show recent guestbook entries
- Show any alerts/warnings (IP changed, pending requests)

**Acceptance Criteria:**
- [ ] Dashboard loads on login
- [ ] Shows node identity info
- [ ] Shows peer statistics
- [ ] Shows recent activity
- [ ] Links to other sections

---

### 7.5 Identity Page

**As a** node owner
**I want** to view and share my identity
**So that** peers can add me

**Tasks:**
- Create identity page
- Display QR code of contact card
- Show text version of contact card (copyable)
- Show public key (copyable)
- Show list of endpoints

**Acceptance Criteria:**
- [ ] QR code is scannable and contains valid contact card
- [ ] Contact card JSON can be copied to clipboard
- [ ] Public key displayed in standard format
- [ ] Endpoints listed with status (reachable/unreachable)

---

### 7.6 Peer List Page

**As a** node owner
**I want** to view and manage my peers
**So that** I can control who accesses my node

**Tasks:**
- Create peer list page
- Show all peers in a table/list
- Filter by status (pending, trusted, all)
- Show key info: nickname, status, last seen
- Link to peer detail view

**Acceptance Criteria:**
- [ ] Peers displayed in sortable list
- [ ] Status filter works
- [ ] Search by nickname works
- [ ] Click peer to see details
- [ ] Empty state when no peers

---

### 7.7 Peer Detail and Permissions

**As a** node owner
**I want** to manage a specific peer
**So that** I can change their access

**Tasks:**
- Create peer detail page/modal
- Show all peer info (nickname, public key, endpoints, notes)
- Allow changing status (pending → trusted, remove)
- Allow editing notes
- Show last seen timestamp

**Acceptance Criteria:**
- [ ] All peer fields displayed
- [ ] "Accept" button for pending peers
- [ ] "Remove" button with confirmation
- [ ] Notes are editable and saveable
- [ ] Changes reflected immediately in UI

---

### 7.8 Add Peer Flow

**As a** node owner
**I want** to add a peer from their contact card
**So that** I can establish trust

**Tasks:**
- Create "Add Peer" form/modal
- Accept contact card JSON (paste)
- Validate and preview peer info
- Confirm to add as pending
- Show success/error feedback

**Acceptance Criteria:**
- [ ] Text area accepts contact card JSON
- [ ] Invalid JSON shows error
- [ ] Preview shows peer nickname and key
- [ ] "Add" creates pending peer
- [ ] Duplicate public key shows appropriate error

---

### 7.9 Guestbook Page

**As a** node owner
**I want** to view my guestbook
**So that** I can read messages from peers

**Tasks:**
- Create guestbook page
- List all entries with peer info and timestamp
- Pagination for long lists
- Show message content formatted nicely

**Acceptance Criteria:**
- [ ] Entries shown newest first
- [ ] Peer nickname and avatar/initial displayed
- [ ] Message text rendered (plain text for MVP)
- [ ] Load more / pagination works
- [ ] Empty state when no entries

---

### 7.10 Write in Peer's Guestbook

**As a** node owner
**I want** to write in a peer's guestbook
**So that** I can communicate with them

**Tasks:**
- Add "Write to peer" action on peer detail
- Create message composition form
- Sign and send message via client
- Show success/failure feedback
- Handle connection errors gracefully

**Acceptance Criteria:**
- [ ] Text area for message composition
- [ ] "Send" button signs and sends
- [ ] Success shows confirmation
- [ ] Failure shows error with retry option
- [ ] Loading state while sending

---

### 7.11 Navigation and Layout

**As a** user
**I want** consistent navigation
**So that** I can move between sections easily

**Tasks:**
- Create app shell with navigation
- Sidebar or top nav with sections
- Active state for current section
- Mobile-responsive navigation

**Acceptance Criteria:**
- [ ] All sections accessible from nav
- [ ] Current section highlighted
- [ ] Works on mobile screens
- [ ] Consistent header/footer

**Navigation Sections:**
- Dashboard
- Identity
- Peers
- Guestbook
- Settings

---

### 7.12 Settings Page

**As a** node owner
**I want** to configure my node
**So that** I can customize behavior

**Tasks:**
- Create settings page
- Allow changing owner password
- Show network settings (port, public IP)
- Future: email notifications, backup

**Acceptance Criteria:**
- [ ] Password change form with confirmation
- [ ] Password change requires current password
- [ ] Network info displayed (read-only for MVP)
- [ ] Settings save with feedback

---

## Technical Notes

### Component Library

Recommend using a lightweight UI library:
- **Shadcn/ui** - Headless components, copy-paste into project
- **Radix UI** - Accessible primitives
- **Tailwind CSS** - Utility-first styling

### State Management

For MVP, simple approaches:
- React Query for server state (API calls with caching)
- React Context for auth state
- URL state for filters/pagination

### QR Code Generation

Use `qrcode` or `qrcode.react` library:
```typescript
import QRCode from 'qrcode.react';

<QRCode value={JSON.stringify(contactCard)} size={256} />
```

### Responsive Design

- Mobile-first approach
- Sidebar collapses to hamburger on mobile
- Tables become cards on small screens
- Touch-friendly buttons (min 44px)

---

## Open Questions

1. **Dark mode?** - Nice to have, not MVP
2. **Localization?** - English only for MVP
3. **Offline support?** - No for management UI; PWA features in Epic 11
4. **Real-time updates?** - Polling for MVP; WebSocket later
