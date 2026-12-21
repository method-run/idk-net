import { test, expect } from 'vitest';
import { rowLabel } from './row-label.ts';

test('a control in a row is labelled by itself, then by the name in the row', () => {
  const row = rowLabel('friend', 'p1');

  expect(row.nameId).toBe('friend-name-p1');
  expect(row.control('remove')).toEqual({
    id: 'friend-remove-p1',
    'aria-labelledby': 'friend-remove-p1 friend-name-p1',
  });
});
