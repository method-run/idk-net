# Story 1.4: Docker Development Environment

**Epic:** 01 - Project Foundation
**Estimated Effort:** 1 day

---

## Description

Create Docker configuration for local development with hot reload, PostgreSQL database, and proper volume mounting.

---

## Approach: TDD

For infrastructure:
1. Write docker-compose.yml
2. Test: `docker compose up` starts services
3. Test: App can connect to database
4. Test: Code changes reflect without rebuild
5. Iterate on configuration

---

## Tasks

### Task 1.4.1: Create Dockerfile (0.5 days)

**Input:** Fastify app from Story 1.3
**Output:** Multi-stage Dockerfile for development and production

**Interface Requirements:**
```dockerfile
# Dockerfile

# Base stage with dependencies
FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./
RUN npm ci

# Development stage with hot reload
FROM base AS development
COPY . .
CMD ["npm", "run", "dev"]

# Build stage
FROM base AS build
COPY . .
RUN npm run build

# Production stage
FROM node:20-alpine AS production
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/package*.json ./
RUN npm ci --omit=dev
CMD ["node", "dist/index.js"]
```

**Test (TDD):**
```bash
# Test 1: Build succeeds
docker build --target development -t idk-net:dev .
# Expected: Build completes without error

# Test 2: Container runs
docker run --rm idk-net:dev npm run build
# Expected: TypeScript compiles

# Test 3: Production build works
docker build --target production -t idk-net:prod .
docker run --rm -e PORT=3000 idk-net:prod
# Expected: Server starts (then Ctrl+C)
```

**Acceptance Criteria:**
- [ ] Development stage builds successfully
- [ ] Production stage builds successfully
- [ ] Production image is smaller (no dev dependencies)
- [ ] Container runs app correctly

---

### Task 1.4.2: Create Docker Compose Configuration (0.5 days)

**Input:** Dockerfile from 1.4.1
**Output:** docker-compose.yml for local development

**Interface Requirements:**
```yaml
# docker-compose.yml
version: '3.8'

services:
  app:
    build:
      context: .
      target: development
    ports:
      - "${PORT:-3000}:3000"
    volumes:
      - ./src:/app/src:ro          # Mount source for hot reload
      - ./package.json:/app/package.json:ro
    environment:
      - NODE_ENV=development
      - PORT=3000
      - DATABASE_URL=postgres://idk:idk@db:5432/idk_dev
    depends_on:
      db:
        condition: service_healthy
    command: npm run dev

  db:
    image: postgres:15-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=idk
      - POSTGRES_DB=idk_dev
    volumes:
      - postgres_data:/var/lib/postgresql/data
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk -d idk_dev"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  postgres_data:
```

**Test (TDD):**
```bash
# Test 1: Services start
docker compose up -d
docker compose ps
# Expected: Both services running

# Test 2: App can reach database
docker compose exec app sh -c 'nc -z db 5432 && echo "DB reachable"'
# Expected: "DB reachable"

# Test 3: Health check works
curl http://localhost:3000/health
# Expected: {"status":"ok",...}

# Cleanup
docker compose down
```

**Acceptance Criteria:**
- [ ] `docker compose up` starts app and database
- [ ] App waits for database to be healthy
- [ ] App is accessible on configured port
- [ ] Database data persists in volume

---

### Task 1.4.3: Configure Hot Reload in Docker (0.25 days)

**Input:** Docker Compose from 1.4.2
**Output:** Code changes reflect without container restart

**Interface Requirements:**
- Source files mounted as volumes
- `tsx watch` or `nodemon` watches for changes
- Changes trigger restart within container

**Test (TDD):**
```bash
# Start services
docker compose up -d

# Get current response
curl http://localhost:3000/health
# Note the version

# Modify source (e.g., change version string)
echo 'export const VERSION = "0.0.2";' >> src/version.ts

# Wait a moment, request again
sleep 3
curl http://localhost:3000/health
# Expected: New version reflected

# Revert change
git checkout src/version.ts
```

**Acceptance Criteria:**
- [ ] Source file changes trigger app restart
- [ ] No manual container restart needed
- [ ] Restart happens within seconds
- [ ] Works for TypeScript files

---

### Task 1.4.4: Add .dockerignore (0.1 days)

**Input:** Docker setup
**Output:** Optimized Docker context

**Interface Requirements:**
```
# .dockerignore
node_modules
dist
.git
.env
.env.*
coverage
*.log
.DS_Store
```

**Test (TDD):**
```bash
# Build should be fast because node_modules isn't copied
time docker build --target development -t test .
# Expected: < 30 seconds on subsequent builds
```

**Acceptance Criteria:**
- [ ] `node_modules` not copied to Docker context
- [ ] Build is fast
- [ ] `.env` files not included in image

---

## Docker Commands Summary

| Command | Purpose |
|---------|---------|
| `docker compose up` | Start all services |
| `docker compose up -d` | Start in background |
| `docker compose down` | Stop and remove containers |
| `docker compose logs -f app` | Follow app logs |
| `docker compose exec app sh` | Shell into app container |
| `docker compose exec db psql -U idk idk_dev` | PostgreSQL shell |

---

## Definition of Done

- [ ] All tasks completed
- [ ] `docker compose up` starts app + database
- [ ] Hot reload works for source changes
- [ ] Database persists data across restarts
- [ ] Production build creates optimized image
- [ ] README documents Docker usage
