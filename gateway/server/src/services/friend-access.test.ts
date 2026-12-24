import { expect, test, vi } from 'vitest';
import type { Service } from '../db/services-db.js';
import { createMockServicesDb } from '../db/test-helpers.js';
import { isRefusedForFriends } from '../proxy/friend-paths.js';
import {
  GOTOSOCIAL_FRIEND_REFUSED_PATHS,
  MESSENGER_FRIEND_REFUSED_PATHS,
  defaultFriendRefusedPaths,
  friendRefusedPathsFor,
  friendServiceLookup,
  isOpenToFriends,
  type OpenFriendService,
} from './friend-access.js';

function row(name: string, fields: Pick<Service, 'exposure' | 'egress' | 'enabled'>): Service {
  return {
    id: name,
    name,
    tier: 'managed',
    upstreamUrl: `http://app-${name}:8080`,
    app: null,
    partOf: null,
    publicHost: null,
    friendRefusedPaths: ['api'],
    createdAt: new Date(),
    ...fields,
  };
}

test.each<[string, Parameters<typeof isOpenToFriends>[0], boolean]>([
  ['a service on a path with no egress', { enabled: true, exposure: 'path', egress: 'none' }, true],
  [
    'a service on a path that calls friends, such as the messenger',
    { enabled: true, exposure: 'path', egress: 'peers' },
    true,
  ],
  ['a federated app, such as GoToSocial', { enabled: true, exposure: 'host', egress: 'peers' }, true],
  ['a web client, such as Phanpy', { enabled: true, exposure: 'host', egress: 'none' }, false],
  ['an app with internet egress only', { enabled: true, exposure: 'host', egress: 'internet' }, false],
  ['a dedicated-port service', { enabled: true, exposure: 'dedicated-port', egress: 'peers' }, false],
  ['an app that is off', { enabled: false, exposure: 'host', egress: 'peers' }, false],
  ['a service on a path that is off', { enabled: false, exposure: 'path', egress: 'none' }, false],
])('open to friends: %s', (_label, service, open) => {
  expect(isOpenToFriends(service)).toBe(open);
});

test('the lookup says open, off, or none for each name a friend asks for', async () => {
  const lookup = friendServiceLookup(
    createMockServicesDb([
      row('social', { exposure: 'host', egress: 'peers', enabled: true }),
      row('social-web', { exposure: 'host', egress: 'none', enabled: true }),
      row('stopped', { exposure: 'host', egress: 'peers', enabled: false }),
      row('stopped-web', { exposure: 'host', egress: 'none', enabled: false }),
    ]),
  );

  expect(await lookup('social')).toEqual({
    kind: 'open',
    upstreamUrl: 'http://app-social:8080',
    refusedPaths: ['api'],
  });
  expect(await lookup('social-web')).toEqual({ kind: 'none' });
  expect(await lookup('stopped')).toEqual({ kind: 'off' });
  expect(await lookup('stopped-web')).toEqual({ kind: 'none' });
  expect(await lookup('unknown')).toEqual({ kind: 'none' });
});

test("the lookup gives each service's own refuse list, or the default for its kind", async () => {
  const lookup = friendServiceLookup(
    createMockServicesDb([
      row('social', { exposure: 'host', egress: 'peers', enabled: true }),
      { ...row('guestbook', { exposure: 'path', egress: 'none', enabled: true }), friendRefusedPaths: [] },
      { ...row('photos', { exposure: 'host', egress: 'peers', enabled: true }), friendRefusedPaths: null },
    ]),
  );

  expect(await lookup('social')).toMatchObject({ kind: 'open', refusedPaths: ['api'] });
  expect(await lookup('guestbook')).toMatchObject({ kind: 'open', refusedPaths: [] });
  expect(await lookup('photos')).toMatchObject({ kind: 'open', refusedPaths: GOTOSOCIAL_FRIEND_REFUSED_PATHS });
});

test('a stored list in another form refuses the same paths: case and slashes do not count', async () => {
  const lookup = friendServiceLookup(
    createMockServicesDb([
      { ...row('notes', { exposure: 'host', egress: 'peers', enabled: true }), friendRefusedPaths: ['API', '/Admin/'] },
    ]),
  );
  const answer = await lookup('notes');

  expect(answer).toMatchObject({ kind: 'open', refusedPaths: ['api', 'admin'] });

  const { refusedPaths } = answer as OpenFriendService;

  expect(isRefusedForFriends('/api/v1/accounts', refusedPaths)).toBe(true);
  expect(isRefusedForFriends('/admin', refusedPaths)).toBe(true);
  expect(isRefusedForFriends('/users/bob/inbox', refusedPaths)).toBe(false);
});

test.each<[string, Pick<Service, 'app'>]>([
  ['a GoToSocial app', { app: 'gotosocial' }],
  ['a service with no app, such as a built-in one', { app: null }],
  ['an app of a kind the node does not know', { app: 'other' }],
  ['an app name that only a plain object knows', { app: 'constructor' }],
])('the default refuse list for %s is the GoToSocial list', (_label, service) => {
  expect(defaultFriendRefusedPaths(service)).toEqual(GOTOSOCIAL_FRIEND_REFUSED_PATHS);
});

test('the GoToSocial list refuses sign-in, the client API, and the admin pages', () => {
  expect(GOTOSOCIAL_FRIEND_REFUSED_PATHS).toEqual(['auth', 'oauth', 'api', 'settings', 'admin', 'metrics']);
});

test('each default is a new list, so a change to one does not change the next', () => {
  const first = defaultFriendRefusedPaths({ app: null });
  first.push('photos');

  expect(defaultFriendRefusedPaths({ app: null })).toEqual(GOTOSOCIAL_FRIEND_REFUSED_PATHS);
});

test.each<[string, unknown]>([
  ['a string', 'api'],
  ['a list with a number', ['api', 3]],
  ['an object', { api: true }],
])('a stored value that is %s gets the default for its kind, and a warning', (_label, stored) => {
  const warn = vi.fn();
  const service = { name: 'notes', app: null, friendRefusedPaths: stored as string[] };

  expect(friendRefusedPathsFor(service, { warn })).toEqual(GOTOSOCIAL_FRIEND_REFUSED_PATHS);
  expect(warn).toHaveBeenCalledWith({ service: 'notes' }, expect.stringContaining('not a list of paths'));
  expect(friendRefusedPathsFor(service)).toEqual(GOTOSOCIAL_FRIEND_REFUSED_PATHS);
});

test('a failed table read rejects, so the caller can answer 503', async () => {
  const lookup = friendServiceLookup({
    getByName: async () => {
      throw new Error('database is down');
    },
  });

  await expect(lookup('social')).rejects.toThrow('database is down');
});

test.each([
  ['/inbox', false],
  ['/conversations', true],
  ['/conversations/abcd1234/messages', true],
  ['/node', true],
  ['/api/v1/accounts', true],
])("the messenger's list lets a friend reach %s: refused %s", (url, refused) => {
  expect(isRefusedForFriends(url, MESSENGER_FRIEND_REFUSED_PATHS)).toBe(refused);
});
