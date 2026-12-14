import { test, expect, vi } from 'vitest';
import { createCaOverlapSync } from './ca-overlap.js';
import type { CaOverlap } from '../identity/service.js';

const DAY_MS = 86_400_000;
const log = { info: vi.fn(), error: vi.fn() };

function setup(overlap: Omit<CaOverlap, 'remindedAt'> | null) {
  const identityService = {
    getCaOverlap: vi.fn(async (): Promise<CaOverlap | null> => overlap && { ...overlap, remindedAt: null }),
    endCaOverlap: vi.fn(async () => {}),
  };
  const setOverlapChain = vi.fn();
  return { identityService, setOverlapChain, sync: createCaOverlapSync({ identityService, setOverlapChain, log }) };
}

test('during the overlap, the public door gets the copy', async () => {
  const { setOverlapChain, identityService, sync } = setup({
    endsAt: new Date(Date.now() + DAY_MS),
    latestEnd: new Date(Date.now() + 365 * DAY_MS),
    crossSignedPem: 'COPY',
  });

  await sync.sync();

  expect(setOverlapChain).toHaveBeenCalledWith('COPY');
  expect(identityService.endCaOverlap).not.toHaveBeenCalled();
});

test('when the end has passed, the overlap ends and the public door stops sending the copy', async () => {
  const { setOverlapChain, identityService, sync } = setup({
    endsAt: new Date(Date.now() - 1000),
    latestEnd: new Date(Date.now() + 365 * DAY_MS),
    crossSignedPem: 'COPY',
  });

  await sync.sync();

  expect(identityService.endCaOverlap).toHaveBeenCalledTimes(1);
  expect(setOverlapChain).toHaveBeenCalledWith(null);
});

test('with no overlap, the public door sends no copy, and a failed read never throws', async () => {
  const none = setup(null);
  await none.sync.sync();
  expect(none.setOverlapChain).toHaveBeenCalledWith(null);

  const broken = setup(null);
  broken.identityService.getCaOverlap.mockRejectedValueOnce(new Error('db down'));
  await expect(broken.sync.sync()).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalled();
});
