import { expect, test } from 'vitest';
import type { Service } from '../db/services-db.js';
import { createMockServicesDb } from '../db/test-helpers.js';
import { friendServiceLookup, isOpenToFriends } from './friend-access.js';

function row(name: string, fields: Pick<Service, 'exposure' | 'egress' | 'enabled'>): Service {
  return {
    id: name,
    name,
    tier: 'managed',
    upstreamUrl: `http://app-${name}:8080`,
    app: null,
    partOf: null,
    createdAt: new Date(),
    ...fields,
  };
}

test.each<[string, Parameters<typeof isOpenToFriends>[0], boolean]>([
  ['a service on a path, such as the guestbook', { enabled: true, exposure: 'path', egress: 'none' }, true],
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

  expect(await lookup('social')).toEqual({ kind: 'open', upstreamUrl: 'http://app-social:8080' });
  expect(await lookup('social-web')).toEqual({ kind: 'none' });
  expect(await lookup('stopped')).toEqual({ kind: 'off' });
  expect(await lookup('stopped-web')).toEqual({ kind: 'none' });
  expect(await lookup('unknown')).toEqual({ kind: 'none' });
});

test('a failed table read rejects, so the caller can answer 503', async () => {
  const lookup = friendServiceLookup({
    getByName: async () => {
      throw new Error('database is down');
    },
  });

  await expect(lookup('social')).rejects.toThrow('database is down');
});
