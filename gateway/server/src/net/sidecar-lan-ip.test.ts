import { test, expect } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchSidecarLanIp, firstPrivateIpv4 } from './sidecar-lan-ip.js';

async function start(body: string, status = 200): Promise<{ port: number; close: () => void }> {
  const server = createServer((_req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, close: () => server.close() };
}

test('fetchSidecarLanIp returns the reported IPv4', async () => {
  const server = await start('{"ip":"192.168.4.35"}');

  try {
    expect(await fetchSidecarLanIp(`http://127.0.0.1:${server.port}`)).toBe('192.168.4.35');
  } finally {
    server.close();
  }
});

test('fetchSidecarLanIp returns null when the sidecar reports no IP', async () => {
  const server = await start('{"ip":null}');

  try {
    expect(await fetchSidecarLanIp(`http://127.0.0.1:${server.port}`)).toBeNull();
  } finally {
    server.close();
  }
});

test('fetchSidecarLanIp rejects a non-IP value (no garbage into the cert SAN)', async () => {
  const server = await start('{"ip":"evil.example.com"}');

  try {
    expect(await fetchSidecarLanIp(`http://127.0.0.1:${server.port}`)).toBeNull();
  } finally {
    server.close();
  }
});

test('fetchSidecarLanIp returns null when the sidecar is unreachable', async () => {
  const server = await start('{}');
  const port = server.port;
  server.close(); // now nothing listens on `port`

  expect(await fetchSidecarLanIp(`http://127.0.0.1:${port}`, 1000)).toBeNull();
});

test('firstPrivateIpv4 picks the first home-network address among the names set by hand', () => {
  expect(firstPrivateIpv4(['node.example', '203.0.113.7', '192.168.4.35', '10.0.0.2'])).toBe('192.168.4.35');
  expect(firstPrivateIpv4(['172.16.0.9'])).toBe('172.16.0.9');
  expect(firstPrivateIpv4(['172.32.0.9', '127.0.0.1', 'fd00::1', '192.168.1'])).toBeNull();
  expect(firstPrivateIpv4([])).toBeNull();
});
