FROM node:22-alpine AS client-build
WORKDIR /app
COPY gateway/client/package.json gateway/client/package-lock.json* gateway/client/
RUN cd gateway/client && npm install
COPY gateway/client/ gateway/client/
RUN cd gateway/client && npm run build

FROM node:22-alpine AS server-build
WORKDIR /app
COPY gateway/server/package.json gateway/server/package-lock.json* gateway/server/
RUN cd gateway/server && npm install
COPY gateway/server/ gateway/server/
RUN cd gateway/server && npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=server-build /app/gateway/server/dist ./server/dist
COPY --from=server-build /app/gateway/server/drizzle ./server/drizzle
COPY --from=server-build /app/gateway/server/package.json ./server/
RUN cd server && npm install --omit=dev
COPY --from=client-build /app/gateway/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
