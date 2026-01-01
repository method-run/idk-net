# Story 1.6: Environment Configuration

**Epic:** 01 - Project Foundation
**Estimated Effort:** 0.5 days

---

## Description

Set up environment-based configuration with validation, type safety, and sensible defaults.

---

## Approach: TDD

1. Write test for config loading → Red
2. Implement config module → Green
3. Write test for missing required config → Red
4. Add validation → Green
5. Write test for defaults → verify behavior

---

## Tasks

### Task 1.6.1: Create Configuration Module (0.5 days)

**Input:** Project foundation
**Output:** Type-safe environment configuration

**Interface Requirements:**
```typescript
// src/config.ts

export interface Config {
  // Server
  port: number;
  host: string;
  nodeEnv: 'development' | 'test' | 'production';

  // Database
  databaseUrl: string;

  // Security (will grow in later epics)
  jwtSecret?: string;
  serverSecret?: string;
}

/**
 * Load and validate configuration from environment.
 * Throws descriptive error if required config is missing.
 */
export function loadConfig(): Config {
  const config: Config = {
    port: parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || '0.0.0.0',
    nodeEnv: parseNodeEnv(process.env.NODE_ENV),
    databaseUrl: requireEnv('DATABASE_URL'),
    jwtSecret: process.env.JWT_SECRET,
    serverSecret: process.env.SERVER_SECRET,
  };

  validate(config);
  return config;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseNodeEnv(value?: string): Config['nodeEnv'] {
  if (value === 'production') return 'production';
  if (value === 'test') return 'test';
  return 'development';
}

function validate(config: Config): void {
  if (config.port < 1 || config.port > 65535) {
    throw new Error(`Invalid PORT: ${config.port}`);
  }

  if (!config.databaseUrl.startsWith('postgres://')) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection string');
  }
}
```

**Test (TDD):**
```typescript
// src/config.test.ts
import { loadConfig } from './config';

describe('Configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    // Reset to known state
    process.env = {
      ...originalEnv,
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('loadConfig', () => {
    it('loads config with defaults', () => {
      const config = loadConfig();

      expect(config.port).toBe(3000);
      expect(config.host).toBe('0.0.0.0');
      expect(config.nodeEnv).toBe('development');
    });

    it('respects PORT environment variable', () => {
      process.env.PORT = '8080';
      const config = loadConfig();
      expect(config.port).toBe(8080);
    });

    it('throws on missing DATABASE_URL', () => {
      delete process.env.DATABASE_URL;
      expect(() => loadConfig()).toThrow('Missing required environment variable: DATABASE_URL');
    });

    it('throws on invalid PORT', () => {
      process.env.PORT = '99999';
      expect(() => loadConfig()).toThrow('Invalid PORT');
    });

    it('throws on non-postgres DATABASE_URL', () => {
      process.env.DATABASE_URL = 'mysql://localhost/db';
      expect(() => loadConfig()).toThrow('must be a PostgreSQL connection string');
    });

    it('parses NODE_ENV correctly', () => {
      process.env.NODE_ENV = 'production';
      expect(loadConfig().nodeEnv).toBe('production');

      process.env.NODE_ENV = 'test';
      expect(loadConfig().nodeEnv).toBe('test');

      process.env.NODE_ENV = 'anything-else';
      expect(loadConfig().nodeEnv).toBe('development');
    });
  });
});
```

**Acceptance Criteria:**
- [ ] `loadConfig()` returns typed config object
- [ ] Missing required env vars throw clear error
- [ ] Invalid values throw clear error
- [ ] Defaults work for optional values
- [ ] NODE_ENV parsed correctly

---

### Task 1.6.2: Create Environment File Template (0.1 days)

**Input:** Config module
**Output:** `.env.example` with documented variables

**Interface Requirements:**
```bash
# .env.example

# Server Configuration
PORT=3000
HOST=0.0.0.0
NODE_ENV=development

# Database
DATABASE_URL=postgres://idk:idk@localhost:5432/idk_dev

# Security (required in production)
# JWT_SECRET=your-secure-jwt-secret-here
# SERVER_SECRET=your-secure-server-secret-here
```

**Acceptance Criteria:**
- [ ] `.env.example` committed to repo
- [ ] `.env` in `.gitignore`
- [ ] All config vars documented with comments
- [ ] Example values are safe/obvious placeholders

---

### Task 1.6.3: Integrate Config with App (0.1 days)

**Input:** Config module, Fastify app
**Output:** App uses config module

**Interface Requirements:**
```typescript
// src/index.ts
import { loadConfig } from './config';
import { createApp } from './app';

async function main() {
  const config = loadConfig();
  const app = await createApp({
    logger: config.nodeEnv !== 'test'
  });

  await app.listen({ port: config.port, host: config.host });
}
```

**Test (TDD):**
```typescript
// Integration test: app starts with config
describe('App with Config', () => {
  it('starts on configured port', async () => {
    process.env.PORT = '4567';
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';

    const config = loadConfig();
    expect(config.port).toBe(4567);

    // App creation doesn't throw
    const app = await createApp({ logger: false });
    expect(app).toBeDefined();
    await app.close();
  });
});
```

**Acceptance Criteria:**
- [ ] App reads port from config
- [ ] App reads database URL from config
- [ ] Logger disabled in test mode
- [ ] Missing config prevents startup with clear error

---

## Definition of Done

- [ ] All tasks completed
- [ ] All tests pass
- [ ] `.env.example` exists and is documented
- [ ] Config validation catches common mistakes
- [ ] Error messages are helpful
