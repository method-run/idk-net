import { test, expect, describe } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { createTunnelDeviceIdentifier, registerTunnelDeviceHook } from './tunnel-access.js';
import { authenticateSession } from './middleware.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

const PIXEL = { id: 'dev-1', address: '10.77.0.3' };

function identifierWith(devices: { id: string; address: string }[]) {
  return createTunnelDeviceIdentifier({
    nodeAddress: '10.77.0.1',
    subnetBase: '10.77.0',
    findActiveByAddress: async (address) => devices.find((d) => d.address === address) ?? null,
  });
}

describe('createTunnelDeviceIdentifier', () => {
  test('names an active device that reached the node on the tunnel', async () => {
    const identify = identifierWith([PIXEL]);

    expect(await identify({ remoteAddress: '10.77.0.3', localAddress: '10.77.0.1' })).toEqual({
      onTunnel: true,
      device: { id: 'dev-1' },
    });
  });

  test('reads an IPv4 address in IPv6 form', async () => {
    const identify = identifierWith([PIXEL]);

    expect(await identify({ remoteAddress: '::ffff:10.77.0.3', localAddress: '::ffff:10.77.0.1' })).toEqual({
      onTunnel: true,
      device: { id: 'dev-1' },
    });
  });

  test.each([
    ['a call to another address of the node', { remoteAddress: '10.77.0.3', localAddress: '172.20.0.3' }],
    ['a call from outside the tunnel', { remoteAddress: '192.168.65.1', localAddress: '10.77.0.1' }],
    ['a call from the node itself', { remoteAddress: '10.77.0.1', localAddress: '10.77.0.1' }],
    ['a call with no addresses', { remoteAddress: undefined, localAddress: undefined }],
  ])('says %s is not on the tunnel', async (_label, socket) => {
    expect(await identifierWith([PIXEL])(socket)).toEqual({ onTunnel: false, device: null });
  });

  test('says a tunnel address with no active device is on the tunnel, with no device', async () => {
    expect(await identifierWith([PIXEL])({ remoteAddress: '10.77.0.9', localAddress: '10.77.0.1' })).toEqual({
      onTunnel: true,
      device: null,
    });
  });

  test('does not take a subnet that only starts with the same digits', async () => {
    const identify = identifierWith([{ ...PIXEL, address: '10.77.01.3' }]);

    expect(await identify({ remoteAddress: '10.77.01.3', localAddress: '10.77.0.1' })).toEqual({
      onTunnel: false,
      device: null,
    });
  });

  test('names no device when the lookup fails, so a call fails closed, and says why once a minute', async () => {
    const warnings: string[] = [];
    let clock = 0;
    const identify = createTunnelDeviceIdentifier({
      nodeAddress: '10.77.0.1',
      subnetBase: '10.77.0',
      findActiveByAddress: async () => {
        throw new Error('db down');
      },
      warn: (message) => warnings.push(message),
      now: () => clock,
    });
    const socket = { remoteAddress: '10.77.0.3', localAddress: '10.77.0.1' };

    expect(await identify(socket)).toEqual({ onTunnel: true, device: null });
    await identify(socket);
    clock = 60_000;
    await identify(socket);
    expect(warnings).toEqual([
      'could not look up the tunnel device at 10.77.0.3: db down',
      'could not look up the tunnel device at 10.77.0.3: db down',
    ]);
  });
});

describe('a password sign-in made through the tunnel', () => {
  async function appOn(device: { id: string } | null) {
    const app = Fastify();
    app.register(cookie);
    app.register(jwt, { secret: JWT_SECRET });
    registerTunnelDeviceHook(app, async () => ({ onTunnel: device !== null, device }));
    app.get('/me', async (request) => ({ signedIn: authenticateSession(app, request) }));
    await app.ready();
    return app;
  }

  async function signedInWith(claims: object, device: { id: string } | null) {
    const app = await appOn(device);
    const token = app.jwt.sign(claims);
    const res = await app.inject({ method: 'GET', url: '/me', cookies: { idk_session: token } });
    await app.close();
    return res.json().signedIn;
  }

  test('works through the same device', async () => {
    expect(await signedInWith({ username: 'owner', tunnelDeviceId: 'dev-1' }, { id: 'dev-1' })).toBe(true);
  });

  test('does not work through another device', async () => {
    expect(await signedInWith({ username: 'owner', tunnelDeviceId: 'dev-1' }, { id: 'dev-2' })).toBe(false);
  });

  test('does not work off the tunnel, or after a revoke', async () => {
    expect(await signedInWith({ username: 'owner', tunnelDeviceId: 'dev-1' }, null)).toBe(false);
  });

  test('a sign-in at home works on the tunnel too', async () => {
    expect(await signedInWith({ username: 'owner' }, { id: 'dev-1' })).toBe(true);
  });
});
