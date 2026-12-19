import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createAppsCaFile } from './apps-ca-file.js';

const CURRENT = '-----BEGIN CERTIFICATE-----\ncurrent\n-----END CERTIFICATE-----\n';
const NEXT = '-----BEGIN CERTIFICATE-----\nnext\n-----END CERTIFICATE-----\n';

let dir: string;
const log = { info: vi.fn(), error: vi.fn() };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apps-ca-'));
  log.info.mockReset();
  log.error.mockReset();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function caFile(current: string | null, next: string | null) {
  const identityService = {
    getCustomCaCert: vi.fn(async () => current),
    getNextCaCert: vi.fn(async () => next),
  };
  return createAppsCaFile({ dir, identityService, log });
}

test('writes the current CA, readable by an app that runs as another user', async () => {
  await caFile(CURRENT, null).write();

  expect(await readFile(join(dir, 'ca.pem'), 'utf8')).toBe(CURRENT);
  expect((await stat(join(dir, 'ca.pem'))).mode & 0o777).toBe(0o644);
});

test('adds the next CA once you prepare one, so an app keeps working after the switch', async () => {
  await caFile(CURRENT, NEXT).write();

  expect(await readFile(join(dir, 'ca.pem'), 'utf8')).toBe(`${CURRENT}\n${NEXT}`);
});

test('writes nothing when the CAs did not change', async () => {
  await caFile(CURRENT, null).write();
  await caFile(CURRENT, null).write();

  expect(log.info).toHaveBeenCalledTimes(1);
});

test('writes nothing when the node has no CA yet', async () => {
  await caFile(null, null).write();

  await expect(stat(join(dir, 'ca.pem'))).rejects.toThrow();
});

test('logs and does not throw when the folder can not be written', async () => {
  const locked = join(dir, 'locked');
  await mkdir(locked, { mode: 0o555 });
  const identityService = { getCustomCaCert: async () => CURRENT, getNextCaCert: async () => null };
  const file = createAppsCaFile({ dir: locked, identityService, log });

  await expect(file.write()).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalled();
});

test('two writes run one at a time, so the file holds what the database holds last', async () => {
  let next: string | null = NEXT;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const identityService = {
    getCustomCaCert: async () => CURRENT,
    // The first read sees the next CA, then waits, as a slow database read would.
    getNextCaCert: vi.fn(async () => {
      const seen = next;
      if (identityService.getNextCaCert.mock.calls.length === 1) await gate;
      return seen;
    }),
  };
  const file = createAppsCaFile({ dir, identityService, log });

  const first = file.write();
  await vi.waitFor(() => expect(identityService.getNextCaCert).toHaveBeenCalledTimes(1));
  next = null; // the next CA is cancelled while the first write waits
  const second = file.write();
  release();
  await Promise.all([first, second]);

  expect(await readFile(join(dir, 'ca.pem'), 'utf8')).toBe(CURRENT);
});

test('leaves no copies behind in the folder that apps read', async () => {
  await caFile(CURRENT, NEXT).write();

  expect(await readdir(dir)).toEqual(['.staging', 'ca.pem']);
  expect(await readdir(join(dir, '.staging'))).toEqual([]);
});
