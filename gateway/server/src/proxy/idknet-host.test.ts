import { test, expect } from 'vitest';
import { parseIdknetHost, resolveOwnerServiceTarget } from './idknet-host.js';

const OWNER_MAP = { guestbook: 'http://guestbook:3001', social: 'http://gotosocial:8080' };

test('routes <service>.<own hash>.idknet to its upstream, with or without a port', () => {
  expect(resolveOwnerServiceTarget('guestbook.abcd1234.idknet', 'abcd1234', OWNER_MAP)).toEqual({
    service: 'guestbook',
    upstream: 'http://guestbook:3001',
  });
  expect(resolveOwnerServiceTarget('social.abcd1234.idknet:443', 'abcd1234', OWNER_MAP)).toEqual({
    service: 'social',
    upstream: 'http://gotosocial:8080',
  });
});

test("refuses another node's hash, so the node never answers as a friend", () => {
  expect(resolveOwnerServiceTarget('guestbook.deadbeef.idknet', 'abcd1234', OWNER_MAP)).toBeNull();
});

test("refuses the bare apex, which is the node's own identity", () => {
  expect(resolveOwnerServiceTarget('abcd1234.idknet', 'abcd1234', OWNER_MAP)).toBeNull();
});

test('refuses an unknown service, a non-.idknet host, a malformed host, and no host', () => {
  expect(resolveOwnerServiceTarget('ghost.abcd1234.idknet', 'abcd1234', OWNER_MAP)).toBeNull();
  expect(resolveOwnerServiceTarget('example.com', 'abcd1234', OWNER_MAP)).toBeNull();
  expect(resolveOwnerServiceTarget('a.b.abcd1234.idknet', 'abcd1234', OWNER_MAP)).toBeNull();
  expect(resolveOwnerServiceTarget(undefined, 'abcd1234', OWNER_MAP)).toBeNull();
});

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
