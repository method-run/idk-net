# Minimal sidecar that runs scripts/upnp-keepalive.mjs against the host's LAN.
# Requires network_mode: host (configured in docker-compose.yml) so it can do
# SSDP multicast discovery — on Linux Docker that gives the container the host's
# real network. On Docker Desktop Mac/Windows, host networking gives the VM's
# internal network instead and UPnP won't see the real router; admin should run
# `npm run upnp` from the host in that case.
FROM node:22-alpine

WORKDIR /app

# nat-upnp is the only runtime dep we need; declared in the root package.json
# for the host-script path. Re-declared here so the sidecar image is self-contained.
RUN npm install --omit=dev --no-save nat-upnp@1.1.1

COPY scripts/upnp-keepalive.mjs ./scripts/upnp-keepalive.mjs

CMD ["node", "/app/scripts/upnp-keepalive.mjs"]
