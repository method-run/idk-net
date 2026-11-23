import { test, expect } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchSidecarLanIp } from './sidecar-lan-ip.js';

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
