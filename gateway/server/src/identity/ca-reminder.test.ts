import { test, expect, vi } from 'vitest';
import { remindAboutCaOverlap, _test } from './ca-reminder.js';
import type { CaOverlap } from './service.js';
import type { CaReplacementStatus } from './ca-status.js';

const { reminderEmail } = _test;
const DAY_MS = 86_400_000;
const NOW = new Date('2027-03-11T12:00:00Z');
const NOT_YET: CaReplacementStatus = {
  friends: [
    { nickname: 'bob', hasNewCa: true },
    { nickname: 'carol', hasNewCa: false },
  ],
  devices: [
    { nickname: 'tablet', state: 'not-yet', home: null, road: null },
    { nickname: 'pad', state: 'not-tested', home: null, road: null },
    { nickname: 'laptop', state: 'not-needed', home: null, road: null },
  ],
  everyone: false,
};

function setup(opts: { endsInDays?: number; remindedAt?: Date; email?: boolean; status?: CaReplacementStatus } = {}) {
  const overlap: CaOverlap = {
    endsAt: new Date(NOW.getTime() + (opts.endsInDays ?? 2) * DAY_MS),
    latestEnd: new Date('2036-01-01'),
    crossSignedPem: 'COPY',
    remindedAt: opts.remindedAt ?? null,
  };
  const identityService = { getCaOverlap: vi.fn(async () => overlap), markCaOverlapReminded: vi.fn(async () => {}) };
  const notificationService = {
    getConfig: vi.fn(async () => (opts.email === false ? null : ({ notifyEmailTo: 'me@example.com' } as never))),
    sendEmail: vi.fn(async () => ({ ok: true })),
  };
  const log = { warn: vi.fn() };
  const run = () =>
    remindAboutCaOverlap({
      identityService,
      notificationService,
      getStatus: async () => opts.status ?? NOT_YET,
      log,
      now: NOW,
    });
  return { identityService, notificationService, log, run };
}

test('3 days before the end, with someone on "not yet", the node emails the owner once', async () => {
  const { identityService, notificationService, run } = setup();

  await run();

  expect(notificationService.sendEmail).toHaveBeenCalledOnce();
  expect(identityService.markCaOverlapReminded).toHaveBeenCalledOnce();
});

test('more than 3 days before the end, the node sends nothing', async () => {
  const { notificationService, run } = setup({ endsInDays: 4 });

  await run();

  expect(notificationService.sendEmail).not.toHaveBeenCalled();
});

test('after the reminder for this end, the node sends nothing more', async () => {
  const { notificationService, run } = setup({ remindedAt: new Date(NOW.getTime() - DAY_MS) });

  await run();

  expect(notificationService.sendEmail).not.toHaveBeenCalled();
});

test('when everyone has the new CA, the node sends nothing', async () => {
  const { notificationService, run } = setup({ status: { friends: [], devices: [], everyone: true } });

  await run();

  expect(notificationService.sendEmail).not.toHaveBeenCalled();
});

test('without email set up, the node waits, so the email goes out if the owner sets it up in time', async () => {
  const { identityService, notificationService, run } = setup({ email: false });

  await run();

  expect(notificationService.sendEmail).not.toHaveBeenCalled();
  expect(identityService.markCaOverlapReminded).not.toHaveBeenCalled();
});

test('a failed send still counts, so the node does not retry at each check', async () => {
  const { identityService, notificationService, log, run } = setup();
  notificationService.sendEmail.mockResolvedValue({ ok: false, error: 'auth failed' } as never);

  await run();

  expect(identityService.markCaOverlapReminded).toHaveBeenCalledOnce();
  expect(log.warn).toHaveBeenCalled();
});

test('the email names the end, each friend and device on "not yet", and how to extend', () => {
  const email = reminderEmail(new Date('2027-03-14T00:00:00Z'), NOT_YET);

  expect(email.subject).toBe('[idk-net] Your old CA stops working on Sun, 14 Mar 2027 00:00:00 GMT');
  expect(email.text).toContain('- Friend: carol\n- Device: tablet\n- Device: pad (its app can not run the CA test)');
  expect(email.text).not.toContain('bob');
  expect(email.text).not.toContain('laptop');
  expect(email.text).toContain('"Extend by 30 days"');
});
