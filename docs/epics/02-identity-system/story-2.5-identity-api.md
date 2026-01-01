# Story 2.5: Identity API Endpoints

**Epic:** 02 - Identity System
**Estimated Effort:** 1 day

---

## Description

Expose identity functionality via REST API endpoints. These endpoints allow the UI and other services to interact with the identity system.

---

## Approach: TDD

1. Write test for GET /identity (no identity) → Red
2. Implement 404 response → Green
3. Write test for POST /identity → Red
4. Implement creation → Green
5. Write test for GET /identity (with identity) → Red
6. Implement 200 response → Green
7. Continue for all endpoints

---

## API Specification

### GET /identity

Returns the node's public identity information.

**Response (no identity):** 404
```json
{
  "error": {
    "code": "NO_IDENTITY",
    "message": "Node identity has not been created yet"
  }
}
```

**Response (has identity):** 200
```json
{
  "nickname": "alice.home",
  "public_key": "ed25519:AAAA...",
  "endpoints": ["192.168.1.50:8080", "alice.local"],
  "created_at": "2025-01-01T12:00:00.000Z"
}
```

### POST /identity

Create the node's identity. Can only be called once.

**Request:**
```json
{
  "nickname": "alice.home"
}
```

**Response (success):** 201
```json
{
  "nickname": "alice.home",
  "public_key": "ed25519:AAAA...",
  "created_at": "2025-01-01T12:00:00.000Z"
}
```

**Response (already exists):** 409
```json
{
  "error": {
    "code": "IDENTITY_EXISTS",
    "message": "Node identity already exists"
  }
}
```

**Response (invalid nickname):** 400
```json
{
  "error": {
    "code": "INVALID_NICKNAME",
    "message": "Nickname must be 1-64 alphanumeric characters, dots, hyphens, or underscores"
  }
}
```

### GET /identity/contact-card

Returns the full contact card JSON (for QR code generation).

**Response (no identity):** 404

**Response (has identity):** 200
```json
{
  "version": 1,
  "nickname": "alice.home",
  "public_key": "ed25519:AAAA...",
  "endpoints": ["192.168.1.50:8080", "alice.local"]
}
```

---

## Tests (TDD)

```typescript
// src/routes/identity.test.ts
import { createApp } from '@/app';
import { createIdentityService } from '@/identity/identity';
import { getDatabase } from '@/db/client';
import { nodeIdentity } from '@/db/schema/identity';

describe('Identity API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    // Clear identity
    const db = getDatabase();
    await db.delete(nodeIdentity);

    app = await createApp();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /identity', () => {
    it('returns 404 when no identity exists', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('NO_IDENTITY');
    });

    it('returns 200 with identity when exists', async () => {
      // Create identity first
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
      expect(body.created_at).toBeDefined();
    });

    it('never exposes private key', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      const body = JSON.parse(response.body);
      expect(body).not.toHaveProperty('private_key');
      expect(body).not.toHaveProperty('privateKey');
    });
  });

  describe('POST /identity', () => {
    it('creates identity with valid nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
    });

    it('returns 409 if identity exists', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'bob.home' },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('IDENTITY_EXISTS');
    });

    it('returns 400 for empty nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: '' },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('INVALID_NICKNAME');
    });

    it('returns 400 for invalid nickname characters', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'invalid!@#$' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for missing nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('GET /identity/contact-card', () => {
    it('returns 404 when no identity exists', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns complete contact card', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.version).toBe(1);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
      expect(body.endpoints).toBeInstanceOf(Array);
    });

    it('contact card is valid JSON for QR encoding', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      // Should be parseable
      const body = JSON.parse(response.body);
      const reEncoded = JSON.stringify(body);
      expect(() => JSON.parse(reEncoded)).not.toThrow();
    });
  });
});
```

---

## Route Implementation

```typescript
// src/routes/identity.ts
import { FastifyPluginAsync } from 'fastify';
import { createIdentityService } from '@/identity/identity';
import { generateContactCard, serializeContactCard } from '@/identity/contact-card';

const identityRoutes: FastifyPluginAsync = async (app) => {
  const identityService = app.identityService; // Injected via plugin

  app.get('/identity', async (request, reply) => {
    const identity = await identityService.getIdentity();
    if (!identity) {
      return reply.status(404).send({
        error: { code: 'NO_IDENTITY', message: 'Node identity has not been created yet' }
      });
    }
    return {
      nickname: identity.nickname,
      public_key: identity.publicKey,
      endpoints: app.config.endpoints,
      created_at: identity.createdAt.toISOString(),
    };
  });

  app.post('/identity', async (request, reply) => {
    const { nickname } = request.body as { nickname?: string };

    if (!nickname || typeof nickname !== 'string') {
      return reply.status(400).send({
        error: { code: 'INVALID_NICKNAME', message: 'Nickname is required' }
      });
    }

    try {
      const identity = await identityService.createIdentity(nickname);
      return reply.status(201).send({
        nickname: identity.nickname,
        public_key: identity.publicKey,
        created_at: identity.createdAt.toISOString(),
      });
    } catch (err) {
      if (err.message.includes('already exists')) {
        return reply.status(409).send({
          error: { code: 'IDENTITY_EXISTS', message: 'Node identity already exists' }
        });
      }
      if (err.message.includes('Invalid nickname') || err.message.includes('Nickname')) {
        return reply.status(400).send({
          error: { code: 'INVALID_NICKNAME', message: err.message }
        });
      }
      throw err;
    }
  });

  app.get('/identity/contact-card', async (request, reply) => {
    const identity = await identityService.getIdentity();
    if (!identity) {
      return reply.status(404).send({
        error: { code: 'NO_IDENTITY', message: 'Node identity has not been created yet' }
      });
    }

    const card = generateContactCard(identity, app.config.endpoints);
    return card;
  });
};

export default identityRoutes;
```

---

## Acceptance Criteria

- [ ] GET /identity returns 404 when no identity
- [ ] GET /identity returns public info (never private key)
- [ ] POST /identity creates identity
- [ ] POST /identity returns 409 if exists
- [ ] POST /identity validates nickname
- [ ] GET /identity/contact-card returns full card
- [ ] All responses match documented schema
