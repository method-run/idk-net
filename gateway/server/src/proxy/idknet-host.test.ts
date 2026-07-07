import { test, expect } from 'vitest';
import { parseIdknetHost } from './idknet-host.js';

test('parses a bare hash domain (no service)', () => {
  expect(parseIdknetHost('abcd1234.idknet')).toEqual({ hashDomain: 'abcd1234' });
});

test('parses a service subdomain', () => {
  expect(parseIdknetHost('guestbook.abcd1234.idknet')).toEqual({ hashDomain: 'abcd1234', service: 'guestbook' });
});

test('strips a :port from the host header', () => {
  expect(parseIdknetHost('guestbook.abcd1234.idknet:3001')).toEqual({ hashDomain: 'abcd1234', service: 'guestbook' });
  expect(parseIdknetHost('abcd1234.idknet:8080')).toEqual({ hashDomain: 'abcd1234' });
});

test('returns null for non-.idknet hosts', () => {
  expect(parseIdknetHost('example.com')).toBeNull();
  expect(parseIdknetHost('abcd1234.example.com')).toBeNull();
});

test('returns null for more than two labels before .idknet', () => {
  expect(parseIdknetHost('a.b.abcd1234.idknet')).toBeNull();
});
