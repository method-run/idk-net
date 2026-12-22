import { test, expect } from 'vitest';
import { isRefusedForFriends } from './friend-paths.js';
import { GOTOSOCIAL_FRIEND_REFUSED_PATHS } from '../services/friend-access.js';

const refused = (url: string) => isRefusedForFriends(url, GOTOSOCIAL_FRIEND_REFUSED_PATHS);

test('a friend may reach the federation paths of an app', () => {
  for (const url of [
    '/.well-known/webfinger?resource=acct:bob@social.abcd1234.idknet',
    '/.well-known/nodeinfo',
    '/nodeinfo/2.0',
    '/users/bob',
    '/users/bob/inbox',
    '/users/bob/outbox?page=true',
    '/fileserver/01ABC/attachment/original/01DEF.jpg',
    '/entries',
    '/',
    '/apis',
    '/users/api',
  ]) {
    expect(refused(url), url).toBe(false);
  }
});

test("a friend's node never reaches sign-in, OAuth, the client API, settings, admin, or metrics", () => {
  for (const url of [
    '/auth/sign_in',
    '/oauth/authorize?client_id=x',
    '/oauth/token',
    '/api/v1/accounts/verify_credentials',
    '/api',
    '/settings/user/profile',
    '/admin/accounts',
    '/metrics',
  ]) {
    expect(refused(url), url).toBe(true);
  }
});

test('a disguised path is read the way the app reads it, and refused', () => {
  for (const url of [
    '/%61pi/v1/accounts',
    '//api/v1',
    '/x/../api/v1',
    '/./oauth/token',
    '/API/v1',
    '\\api\\v1',
    '/%2Fapi',
  ]) {
    expect(refused(url), url).toBe(true);
  }
});

test('a path that does not decode is refused', () => {
  expect(refused('/users/%E0%A4%A')).toBe(true);
});

test('the caller picks the refused segments', () => {
  expect(isRefusedForFriends('/entries', ['entries'])).toBe(true);
  expect(isRefusedForFriends('/api/v1', [])).toBe(false);
});
