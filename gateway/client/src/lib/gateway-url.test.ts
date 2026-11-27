import { test, expect, beforeEach } from 'vitest';
import { getGatewayUrl, setGatewayUrl } from './gateway-url.ts';
import { idbDelete } from './idb.ts';

beforeEach(async () => {
  await idbDelete('config', 'gateway-url');
});

test('getGatewayUrl is null before anything is set (caller defaults to the install origin)', async () => {
  expect(await getGatewayUrl()).toBeNull();
});

test('setGatewayUrl persists and getGatewayUrl reads it back', async () => {
  await setGatewayUrl('https://home.example:8443');
  expect(await getGatewayUrl()).toBe('https://home.example:8443');
});

test('setGatewayUrl trims trailing slashes so path concatenation is clean', async () => {
  await setGatewayUrl('https://home.example:8443///');
  expect(await getGatewayUrl()).toBe('https://home.example:8443');
});

test('setGatewayUrl overwrites on an IP change (survives the gateway moving)', async () => {
  await setGatewayUrl('https://1.1.1.1:8443');
  await setGatewayUrl('https://2.2.2.2:8443');
  expect(await getGatewayUrl()).toBe('https://2.2.2.2:8443');
});
