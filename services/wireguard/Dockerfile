# The owner tunnel: kernel WireGuard, a firewall, and a DNS server for your phones.
# It runs in the gateway's network namespace (network_mode: "service:gateway" in
# docker-compose.yml), so wg0 appears inside the gateway, and the gateway needs no
# new capability. Only this container gets NET_ADMIN.
#
# The base image is pinned by digest, and each package by version: wg (wireguard-tools),
# ip (iproute2, for "ip link add type wireguard"), iptables, and dnsmasq. When Alpine
# drops one of these versions from its mirrors, the build fails: move the pins to the
# release's current versions. The WireGuard module comes from the host kernel (Linux 5.6
# or later, and Docker Desktop's kernel).
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f

RUN apk add --no-cache \
    wireguard-tools-wg=1.0.20250521-r0 \
    iproute2=6.15.0-r0 \
    iptables=1.8.11-r1 \
    dnsmasq=2.91-r1

COPY services/wireguard/tunnel.sh /usr/local/bin/tunnel.sh

CMD ["/bin/sh", "/usr/local/bin/tunnel.sh"]
