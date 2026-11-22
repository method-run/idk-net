# Minimal LAN sidecar. Runs services/lan-sidecar/src/server.mjs with host
# networking so it can see the host's real LAN address. Configured via
# environment variables (see src/server.mjs for the full list).
FROM node:22-alpine

WORKDIR /app

COPY services/lan-sidecar/package.json ./services/lan-sidecar/
COPY services/lan-sidecar/src ./services/lan-sidecar/src

# No runtime deps — pure node:http. npm install is a no-op but
# kept for consistency with other service builds.
RUN cd services/lan-sidecar && npm install --omit=dev --no-save

CMD ["node", "/app/services/lan-sidecar/src/server.mjs"]
