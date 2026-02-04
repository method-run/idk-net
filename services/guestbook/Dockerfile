FROM node:22-alpine AS client-build
WORKDIR /app
COPY services/guestbook/client/package.json services/guestbook/client/package-lock.json* services/guestbook/client/
RUN cd services/guestbook/client && npm install
COPY services/guestbook/client/ services/guestbook/client/
RUN cd services/guestbook/client && npm run build

FROM node:22-alpine AS server-build
WORKDIR /app
COPY services/guestbook/server/package.json services/guestbook/server/package-lock.json* services/guestbook/server/
RUN cd services/guestbook/server && npm install
COPY services/guestbook/server/ services/guestbook/server/
RUN cd services/guestbook/server && npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=server-build /app/services/guestbook/server/dist ./server/dist
COPY --from=server-build /app/services/guestbook/server/drizzle ./server/drizzle
COPY --from=server-build /app/services/guestbook/server/package.json ./server/
RUN cd server && npm install --omit=dev
COPY --from=client-build /app/services/guestbook/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 3001
CMD ["node", "server/dist/index.js"]
