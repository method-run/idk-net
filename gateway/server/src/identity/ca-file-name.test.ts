import { test, expect } from 'vitest';
import { caFileName } from './ca-file-name.js';

test('the CA file name has idk-net, the .idknet name, and the nickname', () => {
  expect(caFileName({ hashDomain: '56dccf74', nickname: 'my-node' })).toBe('idk-net-56dccf74-my-node-ca.crt');
  expect(caFileName({ hashDomain: '56dccf74', nickname: 'my-node' }, 'new')).toBe(
    'idk-net-56dccf74-my-node-ca-new.crt',
  );
});

test('the nickname is made safe for a file name, and cut when long', () => {
  expect(caFileName({ hashDomain: 'abcd1234', nickname: ' Alice\'s "Node" / ☕ ' })).toBe(
    'idk-net-abcd1234-alice-s-node-ca.crt',
  );
  expect(caFileName({ hashDomain: 'abcd1234', nickname: 'x'.repeat(100) })).toBe(
    `idk-net-abcd1234-${'x'.repeat(32)}-ca.crt`,
  );
  expect(caFileName({ hashDomain: 'abcd1234', nickname: '☕☕' })).toBe('idk-net-abcd1234-ca.crt');
});

test('before the node has an identity, the name is plain', () => {
  expect(caFileName(null)).toBe('idk-net-ca.crt');
});
