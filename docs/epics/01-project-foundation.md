# Epic 1: Project Foundation

**Phase:** 1 - Core Primitives
**Estimated Complexity:** Low

---

## Services

**Implements:**
- `@idk-net/types` - Shared TypeScript types and interfaces
- Infrastructure (tooling, database, Docker)

**Depends On:**
- None (this is the foundation)

---

## Description

Set up the development environment, project structure, and tooling that all other epics will build on. This is pure infrastructure with no business logic.

---

## Demo

"I can run `npm test` and see passing tests. I can run `docker compose up` and see containers start."

---

## Stories

### 1.1 Initialize TypeScript Project

**As a** developer
**I want** a properly configured TypeScript project
**So that** I have type safety and modern JS features

**Tasks:**
- Initialize npm project with `package.json`
- Configure TypeScript (`tsconfig.json`)
- Set up ESLint + Prettier
- Configure path aliases (`@/` → `src/`)
- Add `nodemon` or `tsx` for dev mode

**Acceptance Criteria:**
- [ ] `npm run build` compiles TypeScript to JS
- [ ] `npm run dev` starts a dev server with hot reload
- [ ] `npm run lint` checks code style
- [ ] Import paths use `@/` prefix

---

### 1.2 Configure Testing Framework

**As a** developer
**I want** a testing setup
**So that** I can write tests from day one (TDD)

**Tasks:**
- Install and configure Vitest (fast, native ESM)
- Set up test directory structure (`src/**/*.test.ts`)
- Add coverage reporting
- Create first passing test (smoke test)

**Acceptance Criteria:**
- [ ] `npm test` runs all tests
- [ ] `npm run test:coverage` shows coverage report
- [ ] Tests can import source files using same path aliases

---

### 1.3 Set Up Fastify Application Shell

**As a** developer
**I want** a minimal Fastify server
**So that** I have a foundation for building APIs

**Tasks:**
- Install Fastify with TypeScript types
- Create app factory function (for testing)
- Add health check endpoint (`GET /health`)
- Configure graceful shutdown

**Acceptance Criteria:**
- [ ] `npm run dev` starts server on configurable port
- [ ] `GET /health` returns `{ status: "ok" }`
- [ ] Ctrl+C shuts down cleanly
- [ ] App can be instantiated in tests without starting server

---

### 1.4 Docker Development Environment

**As a** developer
**I want** Docker containers for local development
**So that** I can run services consistently

**Tasks:**
- Create `Dockerfile` for Node.js app (multi-stage build)
- Create `docker-compose.yml` with:
  - App service (gateway placeholder)
  - PostgreSQL service
- Configure volumes for hot reload in dev
- Add `.dockerignore`

**Acceptance Criteria:**
- [ ] `docker compose up` starts all services
- [ ] App can connect to PostgreSQL
- [ ] Code changes reflect without rebuilding container
- [ ] `docker compose down` cleans up

---

### 1.5 Database Setup

**As a** developer
**I want** PostgreSQL with a migration system
**So that** I can evolve the schema safely

**Tasks:**
- Add database client library (e.g., `pg` + `kysely` or `drizzle`)
- Set up migration tooling
- Create initial migration (empty, just proves system works)
- Add connection pooling

**Acceptance Criteria:**
- [ ] `npm run db:migrate` applies migrations
- [ ] `npm run db:reset` drops and recreates database
- [ ] App connects to database on startup
- [ ] Connection string configurable via env var

---

### 1.6 Environment Configuration

**As a** developer
**I want** environment-based configuration
**So that** I can run in dev/test/prod modes

**Tasks:**
- Set up dotenv for local development
- Create configuration module that reads env vars
- Define config schema with defaults
- Add `.env.example` with documented variables

**Acceptance Criteria:**
- [ ] App reads `DATABASE_URL` from environment
- [ ] Missing required config fails fast with clear error
- [ ] `.env` file is gitignored
- [ ] `.env.example` is committed with safe defaults

---

## Technical Notes

### Project Structure

```
idk-net/
├── src/
│   ├── index.ts              # Entry point
│   ├── app.ts                # Fastify app factory
│   ├── config.ts             # Environment config
│   ├── db/
│   │   ├── client.ts         # Database connection
│   │   └── migrations/       # SQL migrations
│   └── modules/              # Feature modules (later epics)
├── tests/
│   └── setup.ts              # Test utilities
├── docker/
│   └── Dockerfile
├── docker-compose.yml
├── package.json
├── tsconfig.json
└── .env.example
```

### Technology Choices

| Concern | Choice | Rationale |
|---------|--------|-----------|
| Runtime | Node.js 20+ | LTS, native ESM |
| Language | TypeScript 5+ | Type safety |
| Framework | Fastify | Performance, plugins |
| Database | PostgreSQL 15+ | Proven, JSON support |
| ORM | Drizzle or Kysely | Type-safe queries |
| Testing | Vitest | Fast, ESM native |
| Container | Docker | Consistency |

---

## Open Questions

1. **Monorepo vs single package?** - Start with single package, split later if needed
2. **Which ORM/query builder?** - Recommend Drizzle (simpler) or Kysely (more explicit)
3. **Shared code between services?** - For MVP, all in one app; containerize later
