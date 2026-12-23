import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  _test,
  APPLIED_FILE,
  configChecksum,
  createTunnelFileStore,
  DNS_CONFIG_FILE,
  SERVER_CONFIG_FILE,
} from './config-files.js';

const { parseApplied } = _test;

test('the node file is mode 600 because it holds the key, the DNS file is 644, and no temporary file stays', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'owner-tunnel-')), 'wireguard');
  const store = createTunnelFileStore(dir, null);

  await store.write({ server: 'secret\n', dns: 'names\n' });
  await store.write({ server: 'secret 2\n', dns: 'names 2\n' });

  expect((await stat(join(dir, SERVER_CONFIG_FILE))).mode & 0o777).toBe(0o600);
  expect((await stat(join(dir, DNS_CONFIG_FILE))).mode & 0o777).toBe(0o644);
  expect(await readFile(join(dir, SERVER_CONFIG_FILE), 'utf8')).toBe('secret 2\n');
  expect((await readdir(dir)).sort()).toEqual([DNS_CONFIG_FILE, SERVER_CONFIG_FILE].sort());

  await store.remove();
  expect(await readdir(dir)).toEqual([]);
  // A second remove finds nothing, and that is fine.
  await store.remove();
});

test('the applied file gives the checksum and the time, in the format that tunnel.sh writes', async () => {
  const state = await mkdtemp(join(tmpdir(), 'owner-tunnel-state-'));
  const store = createTunnelFileStore(join(state, 'config'), state);
  const sum = configChecksum('[Interface]\n');

  expect(await store.readApplied()).toBeNull();

  await writeFile(join(state, APPLIED_FILE), `${sum} 1797940800\n`);
  expect(await store.readApplied()).toEqual({ checksum: sum, checkedAt: new Date(1797940800 * 1000) });
  expect(parseApplied('not a checksum 12')).toBeNull();
  expect(await createTunnelFileStore(state, null).readApplied()).toBeNull();
});

test('the checksum is the SHA-256 that sha256sum gives', () => {
  // printf 'abc' | sha256sum
  expect(configChecksum('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
