import { test, expect } from 'vitest';
import { createGuestbookDb } from './guestbook-db.js';

test('createGuestbookDb returns object with getAllEntries and createEntry', () => {
  // Shape test only — real DB integration tested via e2e
  const fakeDb = {} as any;
  const guestbookDb = createGuestbookDb(fakeDb);
  expect(typeof guestbookDb.getAllEntries).toBe('function');
  expect(typeof guestbookDb.createEntry).toBe('function');
});
