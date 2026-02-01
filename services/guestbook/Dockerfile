FROM node:22-alpine AS build
WORKDIR /app
COPY services/guestbook/server/package.json services/guestbook/server/package-lock.json* ./server/
RUN cd server && npm install
COPY services/guestbook/server/ ./server/
RUN cd server && npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/server/package.json ./
RUN npm install --omit=dev
ENV NODE_ENV=production
EXPOSE 3001
CMD ["node", "dist/index.js"]
