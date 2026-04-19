# Contributing to IDK-Net

## Prerequisites

- Node.js 20+
- Docker and Docker Compose

## Quick Start

```bash
# Install dependencies
npm install

# Start PostgreSQL
docker-compose up -d db

# Wait for database to be ready
docker-compose exec db pg_isready -U idk -d postgres

# Create databases (first time only)
docker-compose exec db createdb -U idk idk_net       # Development
docker-compose exec db createdb -U idk idk_net_test  # Testing

# Run migrations on both databases
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net" npm run db:migrate
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net_test" npm run db:migrate

# Run tests (uses test database)
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net_test" npm test

# Start development server (uses dev database)
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net" \
JWT_SECRET="dev-jwt-secret-for-gateway" \
SERVER_SECRET="dev-secret-at-least-32-characters!" \
npm run dev
```

## Database Strategy

We use **separate databases** to avoid conflicts:

| Database | Purpose | SERVER_SECRET |
|----------|---------|---------------|
| `idk_net` | Local development | Your choice (consistent) |
| `idk_net_test` | Automated tests | Test fixtures use their own |

Tests automatically truncate tables before each run, so test data never leaks into dev.

## Services

### Database Only

```bash
docker-compose up -d db
```

PostgreSQL will be available at `localhost:5432`.

### Full Stack (Database + App)

```bash
docker-compose up -d
```

This starts both PostgreSQL and the application container.

In memory-constrained environments, build sequentially instead:

```bash
docker compose build gateway
docker compose build guestbook
docker compose up -d
```

## Database Management

### Create Database

```bash
docker-compose exec db createdb -U idk idk_net
```

### Reset Database (danger!)

Drops and recreates the dev database, wiping all data including your identity:

```bash
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net" npm run db:danger:reset
```

This is useful when you want a clean slate for testing.

### Run Migrations

```bash
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net" npm run db:migrate
```

### Generate New Migration

After modifying `src/db/schema/*.ts`:

```bash
npm run db:generate
```

### Inspect Database (Drizzle Studio)

```bash
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net" npm run db:studio
```

## Testing

### Unit Tests Only (no database needed)

```bash
npm test
```

Tests requiring a database will be skipped.

### Full Test Suite (with test database)

```bash
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net_test" npm test
```

The test suite automatically truncates tables before running.

### Watch Mode

```bash
DATABASE_URL="postgres://idk:idk@localhost:5432/idk_net_test" npm run test:watch
```

## Code Quality

```bash
npm run lint        # Check for issues
npm run lint:fix    # Auto-fix issues
npm run format      # Format with Prettier
npm run typecheck   # TypeScript check
```

## Cleanup

### Stop Services

```bash
docker-compose down
```

### Stop and Remove Volumes (full reset)

```bash
docker-compose down -v
```

This deletes all database data. You'll need to recreate the database and run migrations again.

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | Yes | - | PostgreSQL connection string |
| `JWT_SECRET` | Yes | - | Secret for gateway internal JWTs |
| `SERVER_SECRET` | No | - | Secret for identity key derivation (32+ chars) |
| `PORT` | No | 3000 | HTTP server port |
| `HOST` | No | 0.0.0.0 | HTTP server host |
| `NODE_ENV` | No | development | Environment mode |

## API Endpoints

### Health Check

```bash
curl http://localhost:3000/health
```

### Identity

```bash
# Check if identity exists
curl http://localhost:3000/identity

# Create identity
curl -X POST http://localhost:3000/identity \
  -H "Content-Type: application/json" \
  -d '{"nickname": "my-node"}'

# Get contact card
curl http://localhost:3000/identity/contact-card
```
