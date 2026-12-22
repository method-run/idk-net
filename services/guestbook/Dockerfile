# Builds the guestbook image from the repo root (see docker-compose.yml).
# Installs come from the lockfiles, so the image gets the same versions the
# tests ran against. The server is an npm workspace: its versions live in the
# root package-lock.json, so each server stage copies the root package files and
# every workspace's package.json, then installs only the guestbook's dependencies.

FROM node:24-alpine AS client-build
WORKDIR /app
COPY services/guestbook/client/package.json services/guestbook/client/package-lock.json services/guestbook/client/
RUN cd services/guestbook/client && npm ci
COPY services/guestbook/client/ services/guestbook/client/
RUN cd services/guestbook/client && npm run build

FROM node:24-alpine AS server-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/guestbook
COPY services/guestbook/server/ services/guestbook/server/
RUN npm run build --workspace=@idk-net/guestbook

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/server/package.json gateway/server/
COPY services/guestbook/server/package.json services/guestbook/server/
COPY services/messenger/server/package.json services/messenger/server/
COPY services/lan-sidecar/package.json services/lan-sidecar/
RUN npm ci --workspace=@idk-net/guestbook --omit=dev
COPY --from=server-build /app/services/guestbook/server/dist ./services/guestbook/server/dist
COPY --from=server-build /app/services/guestbook/server/drizzle ./services/guestbook/server/drizzle
COPY --from=client-build /app/services/guestbook/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 3001
CMD ["node", "services/guestbook/server/dist/index.js"]
