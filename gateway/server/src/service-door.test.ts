import { test, expect } from 'vitest';
import Fastify from 'fastify';
import fjwt from '@fastify/jwt';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildServiceDoorApp } from './app.js';
import { SESSION_COOKIE } from './constants.js';

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters!!';

async function signToken(payload: object, secret = JWT_SECRET): Promise<string> {
  const app = Fastify();
  await app.register(fjwt, { secret });
  await app.ready();
  const token = app.jwt.sign(payload);
  await app.close();
  return token;
}

/** A stand-in service that records the cookie header it receives. */
async function startUpstream(): Promise<{ url: string; close: () => void; lastCookie: () => string | undefined }> {
  let lastCookie: string | undefined;
  const server = createServer((req, res) => {
    lastCookie = req.headers.cookie;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('upstream-ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, close: () => server.close(), lastCookie: () => lastCookie };
}

test('the door refuses a request with no session', async () => {
  const upstream = await startUpstream();
  const door = buildServiceDoorApp({ upstream: upstream.url, jwtSecret: JWT_SECRET });

  try {
    const res = await door.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(401);
  } finally {
    await door.close();
    upstream.close();
  }
});

test('the door lets a trusted device in, and removes the session cookie before it forwards', async () => {
  const upstream = await startUpstream();
  const door = buildServiceDoorApp({ upstream: upstream.url, jwtSecret: JWT_SECRET });
  const token = await signToken({ username: 'owner', scope: 'device' });

  try {
    const res = await door.inject({ method: 'GET', url: '/', cookies: { [SESSION_COOKIE]: token, other: 'keep-me' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('upstream-ok');
    // The service never sees the node's session. Its own cookies still reach it.
    expect(upstream.lastCookie() ?? '').not.toContain(SESSION_COOKIE);
    expect(upstream.lastCookie() ?? '').toContain('other=keep-me');
  } finally {
    await door.close();
    upstream.close();
  }
});

test('the door lets an admin session in', async () => {
  const upstream = await startUpstream();
  const door = buildServiceDoorApp({ upstream: upstream.url, jwtSecret: JWT_SECRET });
  const token = await signToken({ username: 'owner', scope: 'admin' });

  try {
    const res = await door.inject({ method: 'GET', url: '/', cookies: { [SESSION_COOKIE]: token } });
    expect(res.statusCode).toBe(200);
  } finally {
    await door.close();
    upstream.close();
  }
});

test('the door refuses a token signed with another secret', async () => {
  const upstream = await startUpstream();
  const door = buildServiceDoorApp({ upstream: upstream.url, jwtSecret: JWT_SECRET });
  const forged = await signToken({ username: 'attacker', scope: 'device' }, 'a-totally-different-secret-32-chars!!');

  try {
    const res = await door.inject({ method: 'GET', url: '/', cookies: { [SESSION_COOKIE]: forged } });
    expect(res.statusCode).toBe(401);
  } finally {
    await door.close();
    upstream.close();
  }
});
