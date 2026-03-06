import { test, expect } from 'vitest';
import Fastify from 'fastify';
import { registerInboundRouter, _test } from './inbound.js';

const { parseInboundHost } = _test;

test('parseInboundHost extracts service and hash domain', () => {
  expect(parseInboundHost('guestbook.abcd1234.idknet')).toEqual({
    service: 'guestbook',
    hashDomain: 'abcd1234',
  });
});

test('parseInboundHost handles port in host header', () => {
  expect(parseInboundHost('guestbook.abcd1234.idknet:3001')).toEqual({
    service: 'guestbook',
    hashDomain: 'abcd1234',
  });
});

test('parseInboundHost returns null for bare hash domain (no service)', () => {
  expect(parseInboundHost('abcd1234.idknet')).toBeNull();
});

test('parseInboundHost returns null for non-idknet hosts', () => {
  expect(parseInboundHost('example.com')).toBeNull();
});

test('inbound router proxies to local service for own hash domain', async () => {
  // Create a fake upstream service
  const upstream = Fastify();
  upstream.post('/entries', async (request) => {
    return {
      ok: true,
      receivedBody: request.body,
      peerHeader: request.headers['x-peer-publickey'],
    };
  });
  await upstream.listen({ port: 0 });
  const upstreamPort = (upstream.server.address() as any).port;

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: `http://localhost:${upstreamPort}` },
  });

  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
      'x-peer-publickey': 'ed25519:testkey',
      'x-peer-nickname': 'test-peer',
    },
    payload: JSON.stringify({ body: 'Hello from peer' }),
  });

  await app.close();
  await upstream.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.ok).toBe(true);
  expect(result.peerHeader).toBe('ed25519:testkey');
});

test('inbound router skips non-own hash domain', async () => {
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
  });

  // Add a fallback route
  app.get('/test', async () => ({ fallback: true }));

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'guestbook.other1234.idknet' },
  });

  await app.close();

  // Should pass through (outbound proxy would handle this, but it's not registered here)
  expect(response.statusCode).toBe(200);
  expect(response.json().fallback).toBe(true);
});

test('inbound router returns 502 for unknown service', async () => {
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'unknown.abcd1234.idknet' },
  });

  await app.close();

  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Unknown service: unknown');
});
