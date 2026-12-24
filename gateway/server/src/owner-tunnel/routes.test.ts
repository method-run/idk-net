import { expect, test } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { SESSION_COOKIE } from '../constants.js';
import { createMockOwnerTunnelDb } from '../db/test-helpers.js';
import { registerOwnerTunnelRoutes } from './routes.js';
import { createOwnerTunnelService, type OwnerTunnelService } from './service.js';
import type { TunnelFileStore } from './config-files.js';
import type { TunnelEndpoint } from './endpoint.js';

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters!!';

/** A file store in memory; `fail` makes each write throw. */
function memoryFiles() {
  const files = {
    fail: false,
    async write() {
      if (files.fail) throw new Error('disk full');
    },
    async remove() {},
    async readApplied() {
      return null;
    },
  };
  return files satisfies TunnelFileStore;
}

function tunnel(
  endpoint: TunnelEndpoint | null = { host: '203.0.113.7', source: 'public-endpoint', warning: null },
  files: TunnelFileStore = memoryFiles(),
) {
  return createOwnerTunnelService({
    db: createMockOwnerTunnelDb(),
    encryptionSecret: 'test-encryption-secret-at-least-32-chars!!',
    files,
    subnetBase: '10.77.0',
    publicPort: 51820,
    ownHashDomain: 'ab12cd34',
    getEndpoint: async () => endpoint,
    isTunnelUp: () => true,
    log: { error: () => {} },
  });
}

async function buildApp(ownerTunnel: OwnerTunnelService | null): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await registerOwnerTunnelRoutes(app, { ownerTunnel });
  await app.ready();
  return app;
}

function adminCookie(app: FastifyInstance): string {
  return `${SESSION_COOKIE}=${app.jwt.sign({ username: 'owner' })}`;
}

function deviceCookie(app: FastifyInstance): string {
  return `${SESSION_COOKIE}=${app.jwt.sign({ username: 'owner', scope: 'device' })}`;
}

test('every route needs a password session; a trusted device session is not enough', async () => {
  const app = await buildApp(tunnel());
  const calls = [
    { method: 'GET' as const, url: '/owner-tunnel' },
    { method: 'POST' as const, url: '/owner-tunnel/devices', payload: { name: 'Pixel' } },
    { method: 'POST' as const, url: '/owner-tunnel/devices/00000000-0000-0000-0000-000000000000/revoke' },
  ];

  for (const call of calls) {
    expect((await app.inject(call)).statusCode, call.url).toBe(401);
    expect((await app.inject({ ...call, headers: { cookie: deviceCookie(app) } })).statusCode, call.url).toBe(401);
  }

  await app.close();
});

test('you add a device, get its config once with no-store, see it in the list, and revoke it', async () => {
  const app = await buildApp(tunnel());
  const headers = { cookie: adminCookie(app) };

  const add = await app.inject({ method: 'POST', url: '/owner-tunnel/devices', headers, payload: { name: ' Pixel ' } });
  expect(add.statusCode).toBe(201);
  expect(add.headers['cache-control']).toBe('no-store');
  const { device, config } = add.json();
  expect(device).toMatchObject({ name: 'Pixel', address: '10.77.0.2' });
  expect(config).toContain('Endpoint = 203.0.113.7:51820');

  const list = (await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json();
  expect(list).toMatchObject({ configured: true, running: true, nodeAddress: '10.77.0.1', port: 51820 });
  expect(list.endpoint).toEqual({ host: '203.0.113.7', source: 'public-endpoint', warning: null });
  expect(list.devices).toHaveLength(1);
  expect(JSON.stringify(list)).not.toContain('PrivateKey');
  expect(list.devices[0]).not.toHaveProperty('publicKey');

  const revoke = await app.inject({ method: 'POST', url: `/owner-tunnel/devices/${device.id}/revoke`, headers });
  expect(revoke.statusCode).toBe(200);
  const again = await app.inject({ method: 'POST', url: `/owner-tunnel/devices/${device.id}/revoke`, headers });
  expect(again.statusCode).toBe(404);

  await app.close();
});

test('a device name must be 1 to 64 characters with no control characters', async () => {
  const app = await buildApp(tunnel());
  const headers = { cookie: adminCookie(app) };

  for (const name of [undefined, '', '   ', 'x'.repeat(65), 'Pixel\nAllowedIPs = 0.0.0.0/0', 42]) {
    const res = await app.inject({ method: 'POST', url: '/owner-tunnel/devices', headers, payload: { name } });
    expect(res.statusCode, JSON.stringify(name)).toBe(400);
  }

  await app.close();
});

test('without a public address, adding a device says to set one in Settings', async () => {
  const app = await buildApp(tunnel(null));
  const res = await app.inject({
    method: 'POST',
    url: '/owner-tunnel/devices',
    headers: { cookie: adminCookie(app) },
    payload: { name: 'Pixel' },
  });

  expect(res.statusCode).toBe(409);
  expect(res.json().error).toContain('Settings');
  await app.close();
});

test('a revoke with an id that is not a UUID gets 404', async () => {
  const app = await buildApp(tunnel());
  const res = await app.inject({
    method: 'POST',
    url: '/owner-tunnel/devices/not-an-id/revoke',
    headers: { cookie: adminCookie(app) },
  });

  expect(res.statusCode).toBe(404);
  await app.close();
});

test('a node without the tunnel says so, and refuses to add a device', async () => {
  const app = await buildApp(null);
  const headers = { cookie: adminCookie(app) };

  expect((await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json()).toEqual({
    configured: false,
    thisDeviceId: null,
    running: false,
    applying: false,
    writeFailed: false,
    port: null,
    endpoint: null,
    nodeAddress: null,
    hashDomain: null,
    nodeKeyFingerprint: null,
    devices: [],
  });
  const add = await app.inject({ method: 'POST', url: '/owner-tunnel/devices', headers, payload: { name: 'Pixel' } });
  expect(add.statusCode).toBe(503);
  // The answer points to the log lines that say why.
  expect(add.json().error).toContain('[tunnel]');
  await app.close();
});

test('a revoke that the node can not write says that it is not applied yet, and that the tunnel is off', async () => {
  const files = memoryFiles();
  const app = await buildApp(tunnel(undefined, files));
  const headers = { cookie: adminCookie(app) };
  const add = await app.inject({ method: 'POST', url: '/owner-tunnel/devices', headers, payload: { name: 'Pixel' } });
  files.fail = true;

  const revoke = await app.inject({
    method: 'POST',
    url: `/owner-tunnel/devices/${add.json().device.id}/revoke`,
    headers,
  });
  expect(revoke.statusCode).toBe(503);
  expect(revoke.json().error).toBe(
    'The revoke is not applied yet. The tunnel is off until the node can write its settings.',
  );
  expect((await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json().writeFailed).toBe(true);
  await app.close();
});

test('the status names the device you use now, when you came through the tunnel, and a revoked one leaves the list', async () => {
  const service = tunnel();
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  let through: { id: string } | null = null;
  app.addHook('onRequest', async (request) => {
    request.tunnelDevice = through;
  });
  await registerOwnerTunnelRoutes(app, { ownerTunnel: service });
  await app.ready();
  const headers = { cookie: adminCookie(app) };
  const pixel = (await service.addDevice('Pixel')).device;
  const ipad = (await service.addDevice('iPad')).device;

  expect((await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json().thisDeviceId).toBeNull();

  through = { id: pixel.id };
  expect((await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json().thisDeviceId).toBe(pixel.id);

  await service.revokeDevice(ipad.id);
  const list = (await app.inject({ method: 'GET', url: '/owner-tunnel', headers })).json();
  expect(list.devices.map((d: { name: string }) => d.name)).toEqual(['Pixel']);

  await app.close();
});
