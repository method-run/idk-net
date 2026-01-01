import { describe, it, expect, afterEach } from 'vitest';
import { createApp } from './app';
import type { FastifyInstance } from 'fastify';

describe('App Factory', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('creates a Fastify instance', async () => {
    app = await createApp();
    expect(app).toBeDefined();
    expect(typeof app.listen).toBe('function');
  });

  it('creates independent instances', async () => {
    const app1 = await createApp();
    const app2 = await createApp();
    expect(app1).not.toBe(app2);
    await app1.close();
    await app2.close();
  });
});

describe('GET /health', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns 200 with status ok', async () => {
    app = await createApp();

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);

    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
    expect(body.timestamp).toBeDefined();
    expect(body.version).toBeDefined();
  });
});

describe('Graceful Shutdown', () => {
  it('closes without hanging connections', async () => {
    const app = await createApp();
    await app.listen({ port: 0 }); // Random port

    const address = app.addresses()[0];
    expect(address).toBeDefined();

    await expect(app.close()).resolves.not.toThrow();
  });
});
