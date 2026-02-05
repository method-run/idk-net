import { test, expect } from 'vitest';
import { guestbookEntries } from './schema.js';

test('guestbookEntries table has expected columns', () => {
  const columns = Object.keys(guestbookEntries);
  expect(columns).toContain('id');
  expect(columns).toContain('author');
  expect(columns).toContain('body');
  expect(columns).toContain('source');
  expect(columns).toContain('createdAt');
});

test('guestbookEntries schema has peerPublicKey column', () => {
  const columns = Object.keys(guestbookEntries);
  expect(columns).toContain('peerPublicKey');
});
