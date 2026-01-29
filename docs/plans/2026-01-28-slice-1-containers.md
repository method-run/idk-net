# Slice 1: All Containers Running

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Four Docker containers (gateway, gateway-db, guestbook, guestbook-db) running with `docker compose up`. Gateway serves a React hello page and proxies `/guestbook` to the guestbook container, which returns 200 JSON.

**Architecture:** npm workspaces monorepo. Gateway is a Fastify server that serves a Vite+React build as static files and reverse-proxies `/guestbook/*` to the guestbook service. Guestbook is a Fastify server with a single GET endpoint. Each service has its own Dockerfile and its own Postgres container (unused in this slice but present to establish the pattern).

**Tech Stack:** Node 22, TypeScript, Fastify 5, Vite 6, React 19, Vitest, Docker, npm workspaces

---

### Task 1: Wipe old code

Remove all v1 files. Keep only docs, markdown, and git config.

**Step 1: Delete old code**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture
rm -rf src/ services/ config/ Dockerfile docker-compose.yml \
  package.json package-lock.json tsconfig.json tsup.config.ts \
  vitest.config.ts drizzle.config.ts eslint.config.js \
  .env.example .prettierrc .dockerignore idk-net.code-workspace
```

**Step 2: Verify only docs and markdown remain**

```bash
ls -la
```

Expected: `.git`, `.gitignore`, `ABOUT.md`, `ARCHITECTURE.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `docs/`

**Step 3: Commit**

```bash
git add -A
git commit -m "Remove v1 code to start fresh

Keep documentation and architecture plan."
```

---

### Task 2: Set up npm workspaces monorepo

Create root `package.json` with workspace definitions. No dependencies at root -- each workspace owns its own.

**Step 1: Create root package.json**

Create `/Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/package.json`:

```json
{
  "name": "idk-net",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "workspaces": [
    "gateway/server",
    "services/guestbook/server"
  ],
  "scripts": {
    "test": "npm test --workspaces --if-present",
    "build": "npm run build --workspaces --if-present"
  },
  "engines": {
    "node": ">=22.0.0"
  }
}
```

**Step 2: Commit**

```bash
git add package.json
git commit -m "Add root package.json with workspace config"
```

---

### Task 3: Guestbook server - failing test

Create the guestbook workspace with a test that defines the expected behavior: `GET /` returns 200 with `{ message: "Hello from Guestbook" }`.

**Step 1: Create guestbook package.json**

Create `services/guestbook/server/package.json`:

```json
{
  "name": "@idk-net/guestbook",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc",
    "dev": "tsx watch src/index.ts",
    "start": "node dist/index.js",
    "test": "vitest run"
  },
  "dependencies": {
    "fastify": "^5.6.2"
  },
  "devDependencies": {
    "tsx": "^4.21.0",
    "typescript": "^5.9.3",
    "vitest": "^4.0.16"
  }
}
```

**Step 2: Create guestbook tsconfig.json**

Create `services/guestbook/server/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "declaration": true,
    "sourceMap": true,
    "noEmit": false
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**Step 3: Create guestbook vitest config**

Create `services/guestbook/server/vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
  },
});
```

**Step 4: Create the app module stub**

We need the test file to import from somewhere. Create the module file as an empty export so the test can import and fail on behavior, not on missing module.

Create `services/guestbook/server/src/app.ts`:

```typescript
// Guestbook Fastify app - implementation pending TDD
```

**Step 5: Write the failing test**

Create `services/guestbook/server/src/app.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { buildApp } from './app.js';

test('GET / returns 200 with hello message', async () => {
  const app = buildApp();

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});
```

**Step 6: Install dependencies and run test to verify it fails**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture
npm install
npm test --workspace=@idk-net/guestbook
```

Expected: FAIL — `buildApp` is not exported from `./app.js`

---

### Task 4: Guestbook server - make test pass

Write minimal code to pass the test.

**Step 1: Implement buildApp**

Replace `services/guestbook/server/src/app.ts` with:

```typescript
import Fastify from 'fastify';

/** @complexity O(1) */
export function buildApp() {
  const app = Fastify();

  app.get('/', async () => {
    return { message: 'Hello from Guestbook' };
  });

  return app;
}
```

**Step 2: Run test to verify it passes**

```bash
npm test --workspace=@idk-net/guestbook
```

Expected: PASS

**Step 3: Create the entry point**

Create `services/guestbook/server/src/index.ts`:

```typescript
import { buildApp } from './app.js';

const GUESTBOOK_PORT = parseInt(process.env.GUESTBOOK_PORT || '3001', 10);
const HOST = '0.0.0.0';

const app = buildApp();

app.listen({ port: GUESTBOOK_PORT, host: HOST }, (err, address) => {
  if (err) {
    app.log.error(err);
    process.exit(1);
  }

  console.log(`Guestbook listening at ${address}`);
});
```

**Step 4: Commit**

```bash
git add services/guestbook/
git commit -m "Add guestbook server with GET / returning hello JSON

TDD: test written first, then minimal implementation."
```

---

### Task 5: Gateway server - failing test for proxy

Create the gateway workspace with a test that verifies it proxies `/guestbook` to an upstream service.

**Step 1: Create gateway package.json**

Create `gateway/server/package.json`:

```json
{
  "name": "@idk-net/gateway",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc",
    "dev": "tsx watch src/index.ts",
    "start": "node dist/index.js",
    "test": "vitest run"
  },
  "dependencies": {
    "@fastify/http-proxy": "^11.4.1",
    "@fastify/static": "^8.1.0",
    "fastify": "^5.6.2"
  },
  "devDependencies": {
    "tsx": "^4.21.0",
    "typescript": "^5.9.3",
    "vitest": "^4.0.16"
  }
}
```

**Step 2: Create gateway tsconfig.json**

Create `gateway/server/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "declaration": true,
    "sourceMap": true,
    "noEmit": false
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**Step 3: Create gateway vitest config**

Create `gateway/server/vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
  },
});
```

**Step 4: Create the app module stub**

Create `gateway/server/src/app.ts`:

```typescript
// Gateway Fastify app - implementation pending TDD
```

**Step 5: Write the failing proxy test**

This test spins up a real Fastify server as the "guestbook" upstream, then tests that the gateway proxies to it. No mocks.

Create `gateway/server/src/app.test.ts`:

```typescript
import { test, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

let upstream: FastifyInstance;
let upstreamUrl: string;

beforeAll(async () => {
  upstream = Fastify();
  upstream.get('/', async () => ({ message: 'Hello from Guestbook' }));
  upstreamUrl = await upstream.listen({ port: 0 });
});

afterAll(async () => {
  await upstream.close();
});

test('GET /guestbook proxies to guestbook service', async () => {
  const app = buildApp({ guestbookUrl: upstreamUrl });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});
```

**Step 6: Install dependencies and run test to verify it fails**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture
npm install
npm test --workspace=@idk-net/gateway
```

Expected: FAIL — `buildApp` is not exported from `./app.js`

---

### Task 6: Gateway server - make proxy test pass

**Step 1: Implement buildApp with proxy**

Replace `gateway/server/src/app.ts` with:

```typescript
import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';

export interface GatewayOptions {
  guestbookUrl: string;
}

/** @complexity O(1) */
export function buildApp(options: GatewayOptions) {
  const app = Fastify();

  app.register(proxy, {
    upstream: options.guestbookUrl,
    prefix: '/guestbook',
  });

  return app;
}
```

**Step 2: Run test to verify it passes**

```bash
npm test --workspace=@idk-net/gateway
```

Expected: PASS

**Step 3: Commit**

```bash
git add gateway/server/
git commit -m "Add gateway server with proxy to guestbook

TDD: test uses real upstream server, no mocks."
```

---

### Task 7: Gateway server - failing test for static files

Test that the gateway serves static files from a directory.

**Step 1: Add static file test**

Append to `gateway/server/src/app.test.ts`:

```typescript
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('GET / serves static index.html', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});
```

**Step 2: Run test to verify it fails**

```bash
npm test --workspace=@idk-net/gateway
```

Expected: FAIL — `staticDir` is not a property of `GatewayOptions` (TypeScript error), or the GET / route returns 404 because static serving isn't implemented.

---

### Task 8: Gateway server - make static file test pass

**Step 1: Update buildApp to serve static files**

Replace `gateway/server/src/app.ts` with:

```typescript
import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';

export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
}

/** @complexity O(1) */
export function buildApp(options: GatewayOptions) {
  const app = Fastify();

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(proxy, {
    upstream: options.guestbookUrl,
    prefix: '/guestbook',
  });

  return app;
}
```

**Step 2: Run test to verify all tests pass**

```bash
npm test --workspace=@idk-net/gateway
```

Expected: all PASS

**Step 3: Create the entry point**

Create `gateway/server/src/index.ts`:

```typescript
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const GUESTBOOK_URL = process.env.GUESTBOOK_URL || 'http://localhost:3001';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const HOST = '0.0.0.0';

const app = buildApp({
  guestbookUrl: GUESTBOOK_URL,
  staticDir: STATIC_DIR,
});

app.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {
  if (err) {
    app.log.error(err);
    process.exit(1);
  }

  console.log(`Gateway listening at ${address}`);
});
```

**Step 4: Commit**

```bash
git add gateway/server/
git commit -m "Add static file serving to gateway

TDD: test creates temp dir with index.html, verifies serving."
```

---

### Task 9: Gateway React client

The client is a Vite + React app with a single page. No logic to TDD — it is a static page with a heading and a link. (TDD exception: pure UI/configuration.)

**Step 1: Create client package.json**

Create `gateway/client/package.json`:

```json
{
  "name": "@idk-net/gateway-client",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^19.1.0",
    "react-dom": "^19.1.0"
  },
  "devDependencies": {
    "@types/react": "^19.1.0",
    "@types/react-dom": "^19.1.0",
    "@vitejs/plugin-react": "^4.5.2",
    "typescript": "^5.9.3",
    "vite": "^6.3.5"
  }
}
```

**Step 2: Create client tsconfig.json**

Create `gateway/client/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "react-jsx",
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "noEmit": true
  },
  "include": ["src"]
}
```

**Step 3: Create vite.config.ts**

Create `gateway/client/vite.config.ts`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
  },
});
```

**Step 4: Create index.html**

Create `gateway/client/index.html`:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>IDK-Net</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

**Step 5: Create main.tsx**

Create `gateway/client/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

**Step 6: Create App.tsx**

Create `gateway/client/src/App.tsx`:

```tsx
export function App() {
  return (
    <main>
      <h1>IDK-Net</h1>
      <p>Your personal internet, running at home.</p>
      <nav>
        <a href="/guestbook">Guestbook</a>
      </nav>
    </main>
  );
}
```

**Step 7: Install client deps and build**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/client
npm install
npm run build
```

Expected: `gateway/client/dist/` directory created with built files.

**Step 8: Commit**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture
git add gateway/client/
git commit -m "Add gateway React client with hello page

Vite + React. Single page with heading and guestbook link."
```

---

### Task 10: Dockerfiles

**Step 1: Create gateway Dockerfile**

Create `gateway/Dockerfile`:

```dockerfile
FROM node:22-alpine AS client-build
WORKDIR /app
COPY gateway/client/package.json gateway/client/
RUN cd gateway/client && npm install
COPY gateway/client/ gateway/client/
RUN cd gateway/client && npm run build

FROM node:22-alpine AS server-build
WORKDIR /app
COPY gateway/server/package.json gateway/server/
RUN cd gateway/server && npm install
COPY gateway/server/ gateway/server/
RUN cd gateway/server && npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=server-build /app/gateway/server/dist ./server/dist
COPY --from=server-build /app/gateway/server/package.json ./server/
RUN cd server && npm install --omit=dev
COPY --from=client-build /app/gateway/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
```

**Step 2: Create guestbook Dockerfile**

Create `services/guestbook/Dockerfile`:

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY services/guestbook/server/package.json ./server/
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
```

**Step 3: Create .dockerignore at repo root**

Create `.dockerignore`:

```
node_modules
dist
.git
.env
.env.local
*.log
coverage
```

**Step 4: Commit**

```bash
git add gateway/Dockerfile services/guestbook/Dockerfile .dockerignore
git commit -m "Add Dockerfiles for gateway and guestbook

Multi-stage builds. Gateway builds client + server.
Guestbook is server-only."
```

---

### Task 11: Docker Compose and env config

**Step 1: Create docker-compose.yml**

Create `docker-compose.yml`:

```yaml
services:
  gateway:
    build:
      context: .
      dockerfile: gateway/Dockerfile
    ports:
      - "${IDK_PORT:-8080}:8080"
    environment:
      - GUESTBOOK_URL=http://guestbook:3001
      - GATEWAY_PORT=8080
    depends_on:
      gateway-db:
        condition: service_healthy

  gateway-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GATEWAY_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GATEWAY_DB:-idk_gateway}
    volumes:
      - gateway_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5

  guestbook:
    build:
      context: .
      dockerfile: services/guestbook/Dockerfile
    environment:
      - GUESTBOOK_PORT=3001
    depends_on:
      guestbook-db:
        condition: service_healthy

  guestbook-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GUESTBOOK_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GUESTBOOK_DB:-idk_guestbook}
    volumes:
      - guestbook_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  gateway_postgres_data:
  guestbook_postgres_data:
```

**Step 2: Create .env.example**

Create `.env.example`:

```bash
# External port the gateway listens on
IDK_PORT=8080

# Database passwords (defaults work for local dev)
IDK_GATEWAY_DB_PASSWORD=idk
IDK_GUESTBOOK_DB_PASSWORD=idk

# Database names
IDK_GATEWAY_DB=idk_gateway
IDK_GUESTBOOK_DB=idk_guestbook
```

**Step 3: Update .gitignore**

Add `dist` entries for workspaces if not already covered. The existing `.gitignore` already has `dist/` which covers all nested dist directories.

**Step 4: Commit**

```bash
git add docker-compose.yml .env.example
git commit -m "Add docker-compose with 4 containers and env config

Gateway, gateway-db, guestbook, guestbook-db.
Each service gets its own Postgres from day one."
```

---

### Task 12: Smoke test with Docker Compose

**Step 1: Build and start all containers**

```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture
docker compose build
docker compose up -d
```

**Step 2: Verify all containers are running**

```bash
docker compose ps
```

Expected: 4 containers, all `Up` or `running`

**Step 3: Test gateway hello page**

```bash
curl -s http://localhost:8080/ | head -5
```

Expected: HTML containing `IDK-Net`

**Step 4: Test guestbook proxy**

```bash
curl -s http://localhost:8080/guestbook
```

Expected: `{"message":"Hello from Guestbook"}`

**Step 5: Tear down**

```bash
docker compose down -v
```

**Step 6: Final commit with any fixes**

If smoke test required fixes, commit them. Otherwise, no commit needed.
