---
id: owner-tunnel
title: Owner tunnel
summary: >-
  A WireGuard tunnel from your phone, tablet, or computer to your node. Through it, your
  devices open your apps at their `.idknet` names and the admin page, at home and on the road.
parent: gateway
parents:
  concern: security.owner-auth
  feature: connect.owner-access
kind: module
code:
  - gateway/server/src/owner-tunnel/
  - gateway/server/src/db/owner-tunnel-db.ts
  - services/wireguard/
aliases: [WireGuard, tunnel, owner devices, wg0, tunnel DNS, Owner tunnel]
tags: [system/gateway/owner-tunnel, feature/connect/owner-access/owner-tunnel, concern/security/owner-auth/owner-tunnel]
---

# Owner tunnel

You install the official WireGuard app on a device. On the admin page, you add the device by name, and the node shows a QR code and a `.conf` file. You scan the code or import the file. While the tunnel is on, the device opens `https://<svc>.<hash>.idknet/` and the admin page, at home and on cellular.

The tunnel carries only traffic to your node. Websites and other apps go direct. The node is the device's DNS server while the tunnel is on: it answers your node's `.idknet` names and passes other names on. The tunnel belongs to the private mode. In the easy mode, your apps and the road screen have public names, the admin page stays on the home network, and no device needs the tunnel (D16, D18, and D19 on Owner access). The tunnel DNS does not answer your Duck DNS names. The plan and the test results are on [Owner access](../../../../docs/features/owner-access.md "owner-access").

The tunnel needs a public IPv4 address on your router and a forward of the UDP port. It does not work behind carrier-grade NAT (CGNAT): the bore tunnel for friends carries TCP only.

<details>
<summary>How it works</summary>

### Two containers, one network namespace

The `wireguard` service in [docker-compose.yml](../../../../docker-compose.yml) joins the gateway's network namespace (`network_mode: "service:gateway"`). So `wg0` appears inside the gateway. Only the `wireguard` container gets `NET_ADMIN`. The gateway gets no new capability. The UDP port is published on the `gateway` service, because the ports belong to the namespace owner: `IDK_WG_PORT` (default 51820) on the computer goes to 51820 on `wg0`.

The image ([services/wireguard/Dockerfile](../../../../services/wireguard/Dockerfile)) is Alpine 3.22, pinned by digest, with `wg`, `ip`, `iptables`, and `dnsmasq`, each pinned by version. WireGuard runs in the host kernel (Linux 5.6 or later, and Docker Desktop's kernel). It needs no sysctl: the script does not use `wg-quick` or policy routing.

The container drops every capability and adds back only `NET_ADMIN` (wg0 and the firewall), `NET_BIND_SERVICE` (port 53), `SETUID` and `SETGID` (dnsmasq drops to its own user), and `KILL` (to stop dnsmasq). It runs with `no-new-privileges` and a read-only root, and writes only to `/tmp`, `/run`, and its state volume. CI checks the script with shellcheck and builds the image.

### The gateway owns the state

- **The node's key.** The gateway makes the node's WireGuard key on the first boot with the tunnel. It stores the key in `owner_tunnel_server`, encrypted at rest with the same AEAD as the node's other keys. No log line holds it.
- **The node's key, checked.** The table holds one row. At each load, the gateway derives the public key from the stored private key and compares it with the stored public key. When they differ, the tunnel stays off and the log says so. The admin page shows the first 8 characters of the public key, so you can match it with the key in a device's WireGuard app.
- **The devices.** `owner_tunnel_devices` holds each device's name, public key, tunnel address, and the add and revoke times. It also holds what the device's config names: the node's public address, the UDP port, and the tunnel's /24. The node makes the device's key pair when you add it. The private key goes only into the config that the admin page shows once. The node does not keep it. To get a new config, revoke the device and add it again.
- **The addresses.** The tunnel is one private /24, `IDK_WG_SUBNET_BASE` (default `10.77.0`). The node is `.1`. A new device gets the free address from `.2` to `.254` that was used least recently: an address that no device had, or else the one whose device was revoked longest ago.
- **A config that names an old address.** When the node's public address, `IDK_WG_PORT`, or `IDK_WG_SUBNET_BASE` changes, a device's config still names the old one. The admin page marks that device: revoke it and add it again.

### The files and the apply loop

The gateway writes two files to the `wireguard_config` volume, at boot and after each add or revoke ([config-files.ts](config-files.ts)):

| File | Mode | What it holds |
|---|---|---|
| `wg0.conf` | 600 | The node's private key and port, and one `[Peer]` for each active device, with `AllowedIPs` set to that device's address only. No device names. |
| `dns.conf` | 644 | The names that the tunnel DNS answers itself. |

The gateway writes each file to a temporary name and renames it, so a reader never sees half a file. It writes one change at a time, so an older list never lands after a newer one. Both containers run as root, and only root can read `wg0.conf`. The `wireguard` container mounts the volume read-only.

**A failed write takes the tunnel down.** When the gateway can not write the files, for example after a revoke, it writes a `wg0.conf` with no devices. When that fails too, it removes both files, and the container takes `wg0` down. The gateway logs an error, and the admin page says: "The revoke is not applied yet. The tunnel is off until the node can write its settings." The gateway tries the write again at boot and each time the admin page reads the tunnel's state.

**A tunnel that is off has no files.** When the tunnel is off (no `IDK_WG_CONFIG_DIR`, a bad subnet or port), the gateway removes the files at boot. The container then takes `wg0` down, and a device list from before can not stay in.

[tunnel.sh](../../../../services/wireguard/tunnel.sh) puts the firewall in place first, so no packet from the tunnel meets an open port. It then waits for both files, makes `wg0` at the node's tunnel address, and starts the DNS server. While it waits, it logs the wait once. Every 2 seconds it checks both files. A change to `wg0.conf` goes in with `wg syncconf`, so a revoked device is out within seconds, and the other devices keep their sessions. If `wg syncconf` fails, the container stops and takes `wg0` down: a revoke that does not apply must not leave a device in. When the files are gone, the container stops the same way. When the container stops, it removes `wg0` and its firewall rules, because nothing applies a revoke without it.

**The applied file.** After each check, the script writes the SHA-256 of the `wg0.conf` that `wg` applied, and the time, to `applied` on the `wireguard_state` volume. The gateway reads it (read-only). When the file is older than 10 seconds, or its checksum is not the one of the last config after 10 seconds, the admin page says that the tunnel is not applying changes. A kill or the memory limit stops the script without its clean-up, so this is how you see it. Docker's health check on `wireguard` uses the same file. `restart: always` brings the container back after a crash, or after the kernel kills it, such as at the memory limit. After `docker stop` or `docker kill`, Docker leaves it stopped until Docker itself restarts, and the admin page shows the warning.

When the gateway restarts, it gets a new network namespace. Compose starts the `wireguard` container again with it (`depends_on` with `restart: true`). If Docker restarts the gateway on its own, the script sees that the gateway's network links are gone, and stops. Docker then starts it again in the new namespace.

**When you rebuild the gateway, rebuild the tunnel with it.** `docker compose up -d gateway` makes a new gateway container, and the `wireguard` container then stops and stays stopped: Compose restarts it only when it is in the same command. So run `docker compose up -d gateway wireguard`. On Docker Desktop for Mac, also check that the computer listens on the tunnel's UDP port: `lsof -nP -iUDP:51820` must show `com.docker`. A test saw `docker ps` list the port while nothing listened on it, so no device could connect. `docker compose up -d --force-recreate gateway wireguard` fixed it.

### The firewall

| From the tunnel to the node's tunnel address | Result |
|---|---|
| UDP and TCP port 53 | The tunnel DNS server |
| TCP port 443 | Sent to the admin door (8444), as Docker does for the home network |
| TCP port 8444 | The admin door |
| TCP port 853 (DNS over TLS) | A reset at once, so a phone with Private DNS on "Automatic" falls back to plain DNS with no wait |
| Ping | Answered |
| Answers to the node's own packets, and ICMP errors such as "packet too big" | Let through |
| Any other port or address | Dropped |

The tunnel address answers only on `wg0`: a packet for it from a Docker network is dropped. The node passes no traffic between the tunnel and its Docker networks. The allow rules live in their own chains (`IDK_TUNNEL_IN`, `IDK_TUNNEL_NAT`), so a restart replaces them and leaves Docker's own rules alone. Below the jump to `IDK_TUNNEL_IN`, guard rules in `INPUT` and `FORWARD` drop everything from `wg0` and everything for the tunnel address. They come first at start and stay while the script refills the chain, so the tunnel is never open, not for a moment.

### Routing on the tunnel

The tunnel ends at the admin door, the same listener as on the home network. A request for `<svc>.<own hash>.idknet` goes to the owner routing, and every other name goes to the admin app (see [Proxy](../proxy/README.md "proxy")). So the rules are the same as at home: an app with its own login, such as GoToSocial or Phanpy, gets the request straight through, and the admin page and the path services need your session. The tunnel adds no new way past a sign-in. The leaf already carries `<hash>.idknet` and `*.<hash>.idknet` under the personal CA, so a device that trusts the CA opens the names with no warning. The gateway sees the device's tunnel address as the caller.

### The tunnel DNS

`dnsmasq` listens on the node's tunnel address, port 53, and on no other address. No port 53 is published on the computer.

- `<hash>.idknet` and every name under it: the node's tunnel address. Other record types, such as AAAA, get "no record".
- Another node's `.idknet` name: "no such name". It never goes out.
- `resolver.arpa` and `_dns.resolver.arpa`: "no such name", so a device does not move its lookups to an outside encrypted resolver.
- A one-label name, and a reverse lookup for a private address: answered on the node, never sent out. So the node's container names, such as `gateway-db`, stay hidden.
- An answer from outside with a private address: dropped (`--stop-dns-rebind`), except under `.idknet`. So a Docker name such as `<container>.<network>` does not leak, and an outside name can not point a device at your home network.
- Every other name: the gateway's own resolver (Docker's, then the node's [DNS](../../../../dns/README.md "dns")), or the servers in `IDK_WG_DNS_UPSTREAM`. No outside service gets your lookups unless you set one there. The node logs no lookups: dnsmasq writes only its own start-up lines, to the container log.

### A device's config

```ini
[Interface]
PrivateKey = <the device's key, shown once>
Address = 10.77.0.2/32
DNS = 10.77.0.1

[Peer]
PublicKey = <the node's key>
Endpoint = <public address>:<IDK_WG_PORT>
AllowedIPs = 10.77.0.1/32
PersistentKeepalive = 25
```

The endpoint is, in order: your Duck DNS name when you turned Duck DNS on and its last update worked (the apps look it up each time the tunnel starts); the address in your contact card, the Public Endpoint in Settings; then the public IP from the last connectivity check. A local name or a private address is skipped. When the last Duck DNS update failed, the node uses the next one and warns you, and uses the Duck DNS name only when there is no other. With none, the node does not add the device and says to set the Public Endpoint. At home, the device uses the same public address, and the router's NAT loopback sends it to the node.

The config holds the address, the port, and the tunnel's /24. After you change `IDK_WG_PORT` or `IDK_WG_SUBNET_BASE`, or the node's public address changes, revoke each device and add it again. A detected IP can change when your provider gives you a new one; Duck DNS avoids that.

### When the tunnel is off

The gateway logs why in a line that starts with `[tunnel]`, and the admin page points there. The tunnel is off when:

- `IDK_WG_CONFIG_DIR` is not set.
- `IDK_WG_SUBNET_BASE` is not a private /24, or it overlaps one of the node's networks: `INTERNAL_CIDRS`, the apps network, or a network of the gateway's own interfaces, such as the database network.
- `IDK_WG_PORT` is not a port from 1 to 65535.

### On the admin page

Settings has a part, "Tunnel for your devices" ([OwnerTunnel.tsx](../../../client/src/pages/OwnerTunnel.tsx)). It says that the tunnel is different from trusted devices: a trusted device signs in without the password, and the tunnel is the way in from outside your home. It says whether the tunnel is on, where devices connect, and the first 8 characters of the node's key, or what is wrong:

- The tunnel is off: the page points to the gateway log lines that start with `[tunnel]`.
- The node could not write its settings: the tunnel is off, and a revoke is not applied yet.
- No public address: the page links to it.
- Duck DNS failed its last update: new devices use the next address.
- The tunnel is not applying changes: a warning above the device list.

You name a device and add it. When the endpoint is the detected IP, the page warns that the address can change, and that Duck DNS avoids this. The page shows the config once, as a QR code and a `.conf` download named for the device (`idk-pixel.conf`, at most 15 characters before `.conf`, so every WireGuard app accepts it as the tunnel's name). The focus moves to the steps, and back to the name after Done. The steps say:

- To scan from another device: **Scan from QR code** on Android, **Create from QR code** on iPhone and iPad. On iOS, tap **Allow** for the new VPN configuration. It is the button on the left. "Don't Allow" gives "Reading or writing the configuration failed".
- To set up the phone that shows the page: download the file, then **Import from file or archive** on Android, or **Create from file or archive** on iOS. The Mac app imports a file only.
- Delete the downloaded file after you import it: it holds the device's key.
- The tunnel name is at most 15 characters. Delete the old tunnel in the app before you add a device again.
- Private DNS on "Automatic" works: the node resets DNS over TLS (port 853) at once, so Android falls back to plain DNS through the tunnel. If `.idknet` names still fail on Android, set Private DNS to Off (Settings → Network → Private DNS).
- While the tunnel is on, every name lookup goes to the node. When the node is down, turn the tunnel off.

The list shows each active device with its tunnel address, and Revoke. The device you use now, when you came through the tunnel, says "(this device)". Revoke asks first, and for this device it says that the page stops working here at once. After that revoke, the page does not load the list again, because this device can not reach the node now. It takes the row off and says what happened. A revoked device leaves the list. The node keeps its row, to pick free addresses. A device whose config names an old address, port, or subnet says: "This device has the old address. Revoke it and add it again." The page also says that a revoke ends the tunnel and a password sign-in made through it, but not a sign-in that the device made on your home network.

### Admin API

All three routes need a password session. A trusted device's session is not enough, so a lost phone can not add a device or remove yours.

| Route | What it does |
|---|---|
| `GET /owner-tunnel` | Whether the tunnel runs (the gateway sees `wg0`), whether it applies changes, whether the last write failed, the port, the endpoint, the node's tunnel address, hash, and key fingerprint, and the active devices. Each device says if its config is out of date. `thisDeviceId` names the device you came through, or null. |
| `POST /owner-tunnel/devices` `{ name }` | Add a device. The answer holds its config once, with `Cache-Control: no-store`. |
| `POST /owner-tunnel/devices/:id/revoke` | Revoke a device. Its tunnel stops within seconds. When the node can not write the files, the answer is 503 and the tunnel is off. |

A revoke ends the device's tunnel and every password sign-in made through it. When you sign in with the password through the tunnel, the session names the tunnel device, and the admin door accepts it only through that device's tunnel (see "A sign-in through the tunnel" on [Owner authentication](../auth/README.md "auth")). So a revoked phone is out at once, and a copied cookie does not work on the home network. A sign-in that the device made on the home network, not through the tunnel, is not tied to the device. It lasts until it ends, at most 7 days after you signed in on it.

</details>

<details>
<summary>Why it works this way</summary>

- **A separate container, not a capability on the gateway.** The gateway faces the internet. `NET_ADMIN` there would let a bug in the gateway change the node's network. The `wireguard` container runs one shell script and no network service of its own except the DNS server on the tunnel address.
- **Kernel WireGuard, not `wireguard-go`.** Docker Desktop's kernel and Linux 5.6 or later have it, and it needs no extra process.
- **dnsmasq in the `wireguard` container, not CoreDNS.** The DNS server must listen on the tunnel address only, and that address exists only after `wg0` is up. The script starts dnsmasq after `wg0`, in the same namespace. dnsmasq can say "no record" for the other record types of the node's names, and "no such name" for other `.idknet` names, without a forward.
- **Port 443 by a firewall rule, not a second listener.** A second admin app on port 443 would have its own login limits. The rule sends port 443 to the one admin door, as Docker does for the home network, and the gateway sees the device's tunnel address.
- **`10.77.0.0/24`.** Home routers and phone carriers seldom use it. Set `IDK_WG_SUBNET_BASE` if a network your devices use clashes with it.
- **The device's private key is not stored.** A copy of the database then can not join the tunnel. The cost: a lost config means a new device entry.
- **Fail closed.** Each step that can fail takes the tunnel down: a failed write, a failed `wg syncconf`, missing files, a stopped container. A revoke must never stay half done. The cost: a disk error turns the tunnel off for every device until the node can write again.

</details>

## Tasks

- [x] Run kernel WireGuard in a `wireguard` container in the gateway's network namespace, with `NET_ADMIN` on that container only ([docker-compose.yml](../../../../docker-compose.yml))
- [x] Make the node's WireGuard key once and store it encrypted at rest
- [x] Add, list, and revoke devices, with a key pair and a tunnel address for each
- [x] Write the node's config and the DNS names to the shared volume, and apply each change within seconds
- [x] Answer the node's `.idknet` names on the tunnel DNS, keep other `.idknet` names in, and answer `resolver.arpa` with "no such name"
- [x] Send port 443 on the tunnel to the admin door, and drop every other port
- [x] Take the tunnel down when the container stops, a change does not apply, or the node can not write its config
- [x] Tell the admin page when the tunnel stops applying changes, and restart the container when it stops
- [x] Refuse a tunnel subnet that overlaps the node's networks
- [x] Mark a device whose config names an old address, port, or subnet
- [ ] Show the tunnel's last handshake for each device on the admin page
- [ ] Rotate the node's WireGuard key, and re-issue every device's config
