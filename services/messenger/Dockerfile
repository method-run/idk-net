# Builds the messenger image from the repo root (see docker-compose.yml).
# It works like the guestbook's: installs come from the lockfiles, so the image gets the
# same versions the tests ran against. The server is an npm workspace: its versions live
# in the root package-lock.json, so each server stage copies the root package files and
# every workspace's package.json, then installs only the messenger's dependencies.

FROM node:24-alpine AS client-build
WORKDIR /app
COPY services/messenger/client/package.json services/messenger/client/package-lock.json services/messenger/client/
RUN cd services/messenger/client && npm ci
COPY services/messenger/client/ services/messenger/client/
RUN cd services/messenger/client && npm run build

FROM node:24-alpine AS server-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/messenger
COPY services/messenger/server/ services/messenger/server/
RUN npm run build --workspace=@idk-net/messenger

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/messenger --omit=dev
COPY --from=server-build /app/services/messenger/server/dist ./services/messenger/server/dist
COPY --from=server-build /app/services/messenger/server/drizzle ./services/messenger/server/drizzle
COPY --from=client-build /app/services/messenger/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 3002
CMD ["node", "services/messenger/server/dist/index.js"]
