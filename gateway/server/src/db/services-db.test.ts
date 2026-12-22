import { expect, test } from 'vitest';
import { _test, normalizeFriendRefusedPaths } from './services-db.js';

const { toRow, toUpdate } = _test;

test('a refuse list is lower case, with no slashes at the ends, and no empty or repeated entries', () => {
  expect(normalizeFriendRefusedPaths(['API', '/Admin/', '//auth', '', '/', 'api'])).toEqual(['api', 'admin', 'auth']);
});

test('a new row stores no refuse list unless the caller gives one, so it gets the default for its kind', () => {
  expect(toRow({ name: 'social', tier: 'managed', upstreamUrl: 'http://a', app: 'gotosocial' })).toMatchObject({
    friendRefusedPaths: null,
  });
  expect(toRow({ name: 'photos', tier: 'byo', upstreamUrl: 'http://p', friendRefusedPaths: null })).toMatchObject({
    friendRefusedPaths: null,
  });
});

test('a new row keeps a refuse list that the caller gives, in its normal form', () => {
  expect(
    toRow({ name: 'guestbook', tier: 'first-party', upstreamUrl: 'http://g', friendRefusedPaths: [] }),
  ).toMatchObject({ friendRefusedPaths: [] });
  expect(
    toRow({ name: 'photos', tier: 'byo', upstreamUrl: 'http://p', friendRefusedPaths: ['/Admin/', 'admin'] }),
  ).toMatchObject({ friendRefusedPaths: ['admin'] });
});

test('an update normalizes a refuse list, keeps null as null, and leaves out a list it is not given', () => {
  expect(toUpdate({ friendRefusedPaths: ['API/'] })).toEqual({ friendRefusedPaths: ['api'] });
  expect(toUpdate({ friendRefusedPaths: null })).toEqual({ friendRefusedPaths: null });
  expect(toUpdate({ enabled: false })).toEqual({ enabled: false });
});
