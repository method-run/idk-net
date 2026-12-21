import { test, expect } from 'vitest';
import { _test } from './PublicAddressSection.tsx';

const { isPlaceholderAddress, parseNodeUrl } = _test;

test('the addresses that a new node starts with are placeholders', () => {
  expect(isPlaceholderAddress('https://localhost:8443')).toBe(true);
  expect(isPlaceholderAddress('https://127.0.0.1:8443')).toBe(true);
  expect(isPlaceholderAddress('https://host.docker.internal:9443')).toBe(true);
});

test('a public IP, a name, or text that is not an address is not a placeholder', () => {
  expect(isPlaceholderAddress('https://203.0.113.7:8443')).toBe(false);
  expect(isPlaceholderAddress('https://alice.duckdns.org:8443')).toBe(false);
  expect(isPlaceholderAddress('https://localhost.example:8443')).toBe(false);
  expect(isPlaceholderAddress('not an address')).toBe(false);
});

test('the saved address splits into the IP or name and the port, with the default port of its scheme', () => {
  expect(parseNodeUrl('https://203.0.113.7:9443')).toEqual({ host: '203.0.113.7', port: '9443' });
  expect(parseNodeUrl('https://bore.pub')).toEqual({ host: 'bore.pub', port: '443' });
  expect(parseNodeUrl(null)).toEqual({ host: '', port: '8443' });
});
