import { test, expect } from 'vitest';
import { isIdknetName, parseIdknetHost, resolveOwnerServiceTarget } from './idknet-host.js';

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

test('isIdknetName matches any .idknet name, in any case, with a port or a trailing dot', () => {
  for (const host of [
    'abcd1234.idknet',
    'social.abcd1234.idknet:8443',
    'A.B.ABCD1234.IDKNET',
    'abcd1234.idknet.',
    'idknet',
  ]) {
    expect(isIdknetName(host), host).toBe(true);
  }

  for (const host of [undefined, '', 'example.com', '192.168.1.10:8443', 'idknet.example.com', 'notidknet']) {
    expect(isIdknetName(host), String(host)).toBe(false);
  }
});

test('parseIdknetHost reads any case and a trailing dot the same as lower case', () => {
  expect(parseIdknetHost('Social.ABCD1234.IDKNET:8443')).toEqual({ hashDomain: 'abcd1234', service: 'social' });
  expect(parseIdknetHost('abcd1234.idknet.')).toEqual({ hashDomain: 'abcd1234' });
  expect(parseIdknetHost('A.B.ABCD1234.IDKNET')).toBeNull();
});
