# Cross-Network Setup Guide

Connect two idk-net nodes running on different home networks. Follow this guide with a friend — one of you is **Person A**, the other is **Person B**. Both people follow the same steps on their own machine.

## Prerequisites

Each person needs:

- **Docker** and **Docker Compose** installed
- **Git** to clone the repo
- **Router access** for port forwarding (you'll need to log into your home router's admin panel)
- A **web browser**

## Part 1: Start Your Node

Both people do these steps independently on their own machine.

### 1. Clone and configure

```bash
git clone https://codeberg.org/pixelbandito/idk-net.git
cd idk-net
cp .env.example .env
```

Edit `.env` if you want to change the port (default is 8080):

```
IDK_PORT=8080
```

### 2. Build and start

```bash
docker compose build
docker compose up -d
```

Wait about 10 seconds for the databases to initialize and services to start. You can check with:

```bash
docker compose ps
```

All services should show "Up" and "(healthy)" for the databases.

### 3. Create your owner password

Open http://localhost:8080/admin/ in your browser.

You'll see the **IDK-Net Setup** page. Create a password (minimum 8 characters). This password protects your node's admin panel — it's stored locally and never shared with peers.

After setup, you'll be redirected to the admin dashboard.

### 4. Set your nickname

Go to **Settings** (link in the navigation bar).

Enter a nickname for your node (e.g., "alice-node" or "bob-home") and click **Save Nickname**. This name appears in your contact card and is how peers will see you.

## Part 2: Configure Your Public Endpoint

Your node needs to be reachable from the internet so your friend's node can connect to it.

### 5. Find your public IP

On the **Settings** page, click the **Detect IP** button. This uses a STUN protocol query to discover your public IP address and pre-fills the endpoint field with `http://<your-ip>:8080`.

If detection doesn't work, find your public IP manually:
- Search "what is my IP" in your browser
- Enter `http://<your-ip>:8080` in the **Public Endpoint** field

Click **Save Endpoint**.

### 6. Set up port forwarding

Your router blocks incoming connections by default. You need to forward port 8080 (or whatever you set in `.env`) to your machine.

1. Log into your router's admin panel (usually http://192.168.1.1 or http://192.168.0.1 — check your router's documentation)
2. Find the **Port Forwarding** section (sometimes called "Virtual Server" or "NAT Forwarding")
3. Add a rule:
   - **External port:** 8080
   - **Internal IP:** Your computer's local IP (find it with `ifconfig` or `ipconfig`)
   - **Internal port:** 8080
   - **Protocol:** TCP
4. Save the rule

### 7. Verify reachability

Ask your friend to try opening `http://<your-public-ip>:8080/admin/login` in their browser. If they see the login page, your node is reachable. (They won't be able to log in — that's expected.)

If it doesn't work, see **Troubleshooting** below.

## Part 3: Exchange Contact Cards

Now that both nodes are running and reachable, exchange contact cards.

### 8. Copy your contact card

On the **Settings** page, find the **Contact Card** section. It shows your card as JSON, something like:

```json
{
  "version": 2,
  "nickname": "alice-node",
  "public_key": "ed25519:ABC123...",
  "hash_domain": "3f8a1c2b",
  "endpoints": ["http://203.0.113.45:8080"]
}
```

Click **Copy** to copy the JSON to your clipboard.

Send it to your friend via any channel — text message, email, chat, etc. Your friend does the same and sends you their contact card.

**Check before sending:** Make sure the `endpoints` array contains your public IP (not `localhost` or a private IP like `192.168.x.x`). If it's wrong, go back to step 5 and set your public endpoint.

### 9. Add your friend as a peer

On the **Settings** page, scroll to **Add Peer**.

1. Paste your friend's contact card JSON into the text area
2. Optionally add a note (e.g., "Bob's home node")
3. Click **Add Peer**

Your node will automatically send a signed invite to your friend's node. The peer will appear in your peer list with one of these statuses:

| Status | Meaning |
|--------|---------|
| **Invited** | Invite sent, waiting for them to add you back |
| **Invite Failed** | Couldn't reach their node (check their endpoint/port forwarding) |
| **Pending (inbound)** | They added you first — click **Accept** to complete the connection |
| **Trusted** | Mutual trust established — you can access each other's services |

Once both people have added each other, the status should show **Trusted** on both sides.

## Part 4: Test with Guestbook

### 10. Visit the guestbook

Go to http://localhost:8080/guestbook/ on your machine.

You'll see your local guestbook with a form to sign it. Write something and click **Sign Guestbook**.

### 11. View your friend's guestbook

On the guestbook page, you'll see a **Peer Guestbooks** section with a link to your friend's guestbook. Click it.

You can read their entries and sign their guestbook. When you post, your entry is signed with your node's key, sent through your gateway to theirs, verified, and stored. Your friend will see your entry with your node's nickname as the author.

### 12. Verify it works both ways

Have your friend visit your guestbook link from their node and sign it. You should see their entry appear on your guestbook page.

## Troubleshooting

### "Invite Failed" when adding a peer

The most common issue. Your node couldn't reach your friend's node.

- **Check their endpoint:** Does the contact card have a public IP in `endpoints`? Not `localhost`, not `192.168.x.x`.
- **Check port forwarding:** Have them verify their port forwarding rule is active and points to the right local IP.
- **Check firewalls:** Some machines have a software firewall (Windows Firewall, macOS firewall) that blocks incoming connections even after router port forwarding is set up.
- **Try the reachability test** from step 7 — can you open their `http://<ip>:8080/admin/login` in your browser?
- **Click Retry** on the peer in your Settings page to try the invite again after they fix their setup.

### CGNAT — "I can't port forward"

Some ISPs use Carrier-Grade NAT (CGNAT), which means you share a public IP with other customers and can't port forward. Signs of CGNAT:

- Your router's "WAN IP" (shown in router admin) is different from what "what is my IP" shows in your browser
- Your WAN IP starts with `100.64.x.x` (CGNAT range)

If you're behind CGNAT, you'll need to contact your ISP and ask for a public IP, or use a VPN/tunnel service as a workaround.

### "Detect IP" button doesn't work

Some browsers or network configurations block WebRTC STUN queries. Find your public IP manually by searching "what is my IP" in your browser, then enter `http://<ip>:8080` in the endpoint field.

### Peer is "Trusted" but guestbook posts fail with 502

- Check that the peer's endpoint is still correct (their IP may have changed)
- Check that their node is still running (`docker compose ps`)
- Check gateway logs: `docker compose logs gateway`

### Port 8080 is already in use

Change the port in `.env`:

```
IDK_PORT=8081
```

Then rebuild and restart:

```bash
docker compose down
docker compose up -d
```

Remember to update your port forwarding rule and public endpoint to match.

### Database errors on startup

If you see database connection errors, wait a few seconds — the database containers may still be initializing. If it persists:

```bash
docker compose down
docker compose up -d
```

### Starting fresh

To wipe all data and start over:

```bash
docker compose down -v
docker compose up -d
```

The `-v` flag removes the database volumes. You'll need to create a new password and re-exchange contact cards.
