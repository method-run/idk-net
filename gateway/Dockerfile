# Builds the gateway image from the repo root (see docker-compose.yml).
# Installs come from the lockfiles, so the image gets the same versions the
# tests ran against. The server is an npm workspace: its versions live in the
# root package-lock.json, so each server stage copies the root package files and
# every workspace's package.json, then installs only the gateway's dependencies.

FROM node:24-alpine AS client-build
WORKDIR /app
COPY gateway/client/package.json gateway/client/package-lock.json gateway/client/
RUN cd gateway/client && npm ci
COPY gateway/client/ gateway/client/
RUN cd gateway/client && npm run build

FROM node:24-alpine AS server-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/gateway
COPY gateway/server/ gateway/server/
RUN npm run build --workspace=@idk-net/gateway

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/gateway --omit=dev
COPY --from=server-build /app/gateway/server/dist ./gateway/server/dist
COPY --from=server-build /app/gateway/server/drizzle ./gateway/server/drizzle
COPY --from=client-build /app/gateway/client/dist ./client/dist
# jsQR's browser build, for the public apps door's trust page (IDK_JSQR_FILE).
COPY --from=client-build /app/gateway/client/node_modules/jsqr/dist/jsQR.js ./client/vendor/jsQR.js
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
ENV IDK_JSQR_FILE=/app/client/vendor/jsQR.js
EXPOSE 8080
CMD ["node", "gateway/server/dist/index.js"]
