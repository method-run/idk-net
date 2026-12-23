#!/bin/sh
# The owner tunnel, in the gateway's network namespace. The gateway writes two files on
# the shared config volume, and this script applies them:
#   wg0.conf  the node's WireGuard key and one [Peer] for each of your devices (mode 600)
#   dns.conf  the names that the tunnel DNS answers itself
# It sets the firewall first, then brings up wg0 at the node's tunnel address, starts the
# DNS server, and applies each change to the files within a few seconds. After each
# check, it writes the checksum of the applied wg0.conf and the time to the state volume,
# so the gateway and Docker's health check know that changes still apply.
#
# "tunnel.sh health" is the health check: wg0 is up, and the state is fresh.
set -eu
umask 077

CONFIG_DIR="${IDK_WG_CONFIG_DIR:-/wireguard}"
WG_CONF="$CONFIG_DIR/wg0.conf"
DNS_CONF="$CONFIG_DIR/dns.conf"
STATE_DIR="${IDK_WG_STATE_DIR:-/wireguard-state}"
APPLIED_FILE="$STATE_DIR/applied"
# A private copy of wg0.conf, so the checksum is of the exact text that wg applied.
APPLY_COPY=/tmp/wg0.conf
# The node is .1 in the tunnel's /24. The gateway reads the same setting.
SUBNET_BASE="${IDK_WG_SUBNET_BASE:-10.77.0}"
NODE_IP="$SUBNET_BASE.1"
PREFIX_LENGTH=24
# The admin door inside the gateway. Port 443 on the tunnel goes to it, as Docker sends
# port 443 on the home network to it.
ADMIN_PORT="${GATEWAY_ADMIN_HTTPS_PORT:-8444}"
APPS_PORT=443
DNS_PORT=53
# DNS over TLS. The node does not serve it, so a phone that asks gets a reset at once and
# uses plain DNS to the node, with no wait for a time-out.
DOT_PORT=853
# Other names go to these servers (comma-separated). Empty: the gateway's own resolver.
UPSTREAM="${IDK_WG_DNS_UPSTREAM:-}"
POLL_SECONDS=2
# The health check fails when the state is older than this. The gateway uses 10 seconds too.
HEALTH_MAX_AGE_SECONDS=10
IFACE=wg0
CHAIN_IN=IDK_TUNNEL_IN
CHAIN_NAT=IDK_TUNNEL_NAT

DNS_PID=""
LAST_LOG=""
APPLIED_SUM=""

log() {
  echo "[tunnel] $*"
}

# Log a line only when it differs from the last one, so a wait does not fill the log.
log_once() {
  if [ "$*" != "$LAST_LOG" ]; then
    log "$@"
    LAST_LOG="$*"
  fi
}

health() {
  [ -f "$APPLIED_FILE" ] || return 1
  read -r _sum stamp <"$APPLIED_FILE"
  [ $(($(date +%s) - stamp)) -le "$HEALTH_MAX_AGE_SECONDS" ] && ip link show "$IFACE" >/dev/null 2>&1
}

if [ "${1:-}" = health ]; then
  health
  exit $?
fi

# Rules outside the chains, which stay in place: what the chains do not accept from the
# tunnel is dropped, also while a chain is empty during a refill.
guards_up() {
  iptables -C INPUT -i "$IFACE" -j DROP 2>/dev/null || iptables -I INPUT 1 -i "$IFACE" -j DROP
  iptables -C INPUT ! -i lo -d "$NODE_IP" -j DROP 2>/dev/null || iptables -I INPUT 2 ! -i lo -d "$NODE_IP" -j DROP
  # The node passes no traffic between the tunnel and its Docker networks.
  iptables -C FORWARD -i "$IFACE" -j DROP 2>/dev/null || iptables -I FORWARD 1 -i "$IFACE" -j DROP
  iptables -C FORWARD -o "$IFACE" -j DROP 2>/dev/null || iptables -I FORWARD 1 -o "$IFACE" -j DROP
}

guards_down() {
  iptables -D INPUT -i "$IFACE" -j DROP 2>/dev/null || true
  iptables -D INPUT ! -i lo -d "$NODE_IP" -j DROP 2>/dev/null || true
  iptables -D FORWARD -i "$IFACE" -j DROP 2>/dev/null || true
  iptables -D FORWARD -o "$IFACE" -j DROP 2>/dev/null || true
}

# Make the chain empty, or make it.
empty_chain() {
  iptables -t "$1" -N "$2" 2>/dev/null || iptables -t "$1" -F "$2"
}

# Jump to the chain from the top of the built-in chain, above the guards, once.
jump_first() {
  while iptables -t "$1" -D "$2" -j "$3" 2>/dev/null; do :; done
  iptables -t "$1" -I "$2" 1 -j "$3"
}

drop_chain() {
  while iptables -t "$1" -D "$2" -j "$3" 2>/dev/null; do :; done
  iptables -t "$1" -F "$3" 2>/dev/null || true
  iptables -t "$1" -X "$3" 2>/dev/null || true
}

firewall_up() {
  empty_chain filter "$CHAIN_IN"
  # The gateway's own calls to itself.
  iptables -A "$CHAIN_IN" -i lo -j RETURN
  # Answers to the node's own packets, and ICMP errors such as "packet too big".
  iptables -A "$CHAIN_IN" -i "$IFACE" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  # A device on the tunnel reaches the DNS server and the admin door, and nothing else.
  iptables -A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p udp --dport "$DNS_PORT" -j ACCEPT
  iptables -A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$DNS_PORT" -j ACCEPT
  iptables -A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$ADMIN_PORT" -j ACCEPT
  iptables -A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p icmp --icmp-type echo-request -j ACCEPT
  iptables -A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$DOT_PORT" -j REJECT --reject-with tcp-reset
  iptables -A "$CHAIN_IN" -i "$IFACE" -j DROP
  # The tunnel address answers only on the tunnel, never from a Docker network.
  iptables -A "$CHAIN_IN" -d "$NODE_IP" -j DROP
  jump_first filter INPUT "$CHAIN_IN"

  empty_chain nat "$CHAIN_NAT"
  # Your apps by name: port 443 on the tunnel goes to the admin door.
  iptables -t nat -A "$CHAIN_NAT" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$APPS_PORT" \
    -j REDIRECT --to-ports "$ADMIN_PORT"
  jump_first nat PREROUTING "$CHAIN_NAT"
}

firewall_down() {
  drop_chain nat PREROUTING "$CHAIN_NAT"
  drop_chain filter INPUT "$CHAIN_IN"
  guards_down
}

# Copy wg0.conf, and give the checksum of the copy.
take_copy() {
  cp "$WG_CONF" "$APPLY_COPY"
  sha256sum "$APPLY_COPY" | cut -d ' ' -f 1
}

write_applied() {
  printf '%s %s\n' "$APPLIED_SUM" "$(date +%s)" >"$APPLIED_FILE.tmp"
  mv "$APPLIED_FILE.tmp" "$APPLIED_FILE"
}

tunnel_up() {
  # A wg0 from an earlier run stays in the gateway's namespace. Start clean.
  ip link del "$IFACE" 2>/dev/null || true
  ip link add "$IFACE" type wireguard
  APPLIED_SUM=$(take_copy)
  wg setconf "$IFACE" "$APPLY_COPY"
  ip address add "$NODE_IP/$PREFIX_LENGTH" dev "$IFACE"
  ip link set "$IFACE" up
  write_applied
}

dns_start() {
  # Names that Docker's resolver answers, such as the node's containers, resolve to private
  # addresses. --stop-dns-rebind drops such answers from upstream, and --domain-needed
  # keeps one-label names on the node, so a device can not list the node's containers.
  set -- --keep-in-foreground --conf-file="$DNS_CONF" \
    --listen-address="$NODE_IP" --bind-interfaces --except-interface=lo --port="$DNS_PORT" \
    --no-hosts --domain-needed --bogus-priv --stop-dns-rebind --rebind-domain-ok=/idknet/ \
    --log-facility=- --pid-file=

  if [ -n "$UPSTREAM" ]; then
    set -- "$@" --no-resolv

    for server in $(echo "$UPSTREAM" | tr ',' ' '); do
      set -- "$@" --server="$server"
    done
  fi

  dnsmasq "$@" &
  DNS_PID=$!
}

dns_stop() {
  if [ -n "$DNS_PID" ]; then
    kill "$DNS_PID" 2>/dev/null || true
    wait "$DNS_PID" 2>/dev/null || true
    DNS_PID=""
  fi
}

dns_running() {
  [ -n "$DNS_PID" ] && kill -0 "$DNS_PID" 2>/dev/null
}

# The gateway's Docker networks (veth links) are gone when the gateway stops. This
# container then sits in an empty namespace, so it stops, and Docker starts it again in
# the new one.
gateway_network_gone() {
  [ -z "$(ip -o link show type veth)" ]
}

cleanup() {
  dns_stop
  # Without this container, nothing applies a revoke, so the tunnel goes down with it.
  ip link del "$IFACE" 2>/dev/null || true
  rm -f "$APPLIED_FILE" "$APPLIED_FILE.tmp" "$APPLY_COPY"
  firewall_down
  log "stopped"
}

trap cleanup EXIT
trap 'exit 0' TERM INT

# The firewall comes first, so no packet from the tunnel meets an open port.
guards_up
firewall_up

until [ -f "$WG_CONF" ] && [ -f "$DNS_CONF" ]; do
  log_once "waiting for the gateway to write $WG_CONF and $DNS_CONF"
  sleep "$POLL_SECONDS"
done

tunnel_up
dns_start
dns_sum=$(cksum <"$DNS_CONF")
log "up at $NODE_IP with $(wg show "$IFACE" peers | wc -l) device(s)"

while :; do
  sleep "$POLL_SECONDS" &
  wait $!

  if gateway_network_gone; then
    log "the gateway's network is gone; stopping"
    exit 1
  fi

  # The gateway removes the files when the tunnel is off, or when it can not write them.
  if [ ! -f "$WG_CONF" ] || [ ! -f "$DNS_CONF" ]; then
    log "the gateway removed the tunnel's config; taking the tunnel down"
    exit 0
  fi

  if [ "$(sha256sum "$WG_CONF" | cut -d ' ' -f 1)" != "$APPLIED_SUM" ]; then
    sum=$(take_copy)

    # Fail closed: a revoke that does not apply must not leave the device in.
    if ! wg syncconf "$IFACE" "$APPLY_COPY"; then
      log "could not apply $WG_CONF; taking the tunnel down"
      exit 1
    fi

    APPLIED_SUM=$sum
    log "applied the device list: $(wg show "$IFACE" peers | wc -l) device(s)"
  fi

  write_applied
  sum=$(cksum <"$DNS_CONF")

  if [ "$sum" != "$dns_sum" ] || ! dns_running; then
    dns_stop
    dns_start
    dns_sum=$sum
    log "started the DNS server"
  fi
done
