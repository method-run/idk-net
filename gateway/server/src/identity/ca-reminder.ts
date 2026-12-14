// The email before the overlap ends. Three days before the end, when a friend or device
// still has only the old CA, the node emails the owner once. The owner can then extend the
// overlap, which clears the reminder for the new end.

import type { IdentityService } from './service.js';
import type { NotificationService } from '../notification/service.js';
import type { CaReplacementStatus } from './ca-status.js';

interface Log {
  warn(obj: object, msg: string): void;
}

// Enough time to get the CA to a phone, or to extend the overlap.
const CA_REMINDER_BEFORE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Email the owner once when the overlap ends within 3 days and anyone is still on "not yet".
 * Without email set up, it waits: the email goes out if the owner sets up email in time. A
 * failed send still counts, and Settings shows the error. Called after each connectivity
 * check. Never throws.
 *
 * @complexity O(f + d) for f friends and d devices, plus one email
 */
export async function remindAboutCaOverlap(deps: {
  identityService: Pick<IdentityService, 'getCaOverlap' | 'markCaOverlapReminded'>;
  notificationService: Pick<NotificationService, 'getConfig' | 'sendEmail'>;
  getStatus: () => Promise<CaReplacementStatus | null>;
  log: Log;
  now?: Date;
}): Promise<void> {
  const { identityService, notificationService, getStatus, log } = deps;
  const now = deps.now ?? new Date();

  try {
    const overlap = await identityService.getCaOverlap();

    if (!overlap || overlap.remindedAt) return;
    if (overlap.endsAt.getTime() - now.getTime() > CA_REMINDER_BEFORE_MS) return;
    if (!(await notificationService.getConfig())) return;

    const status = await getStatus();

    if (!status || status.everyone) return;

    const result = await notificationService.sendEmail(_reminderEmail(overlap.endsAt, status));
    await identityService.markCaOverlapReminded();

    if (!result.ok) {
      log.warn({ err: result.error }, 'tls: could not send the email that the overlap ends soon');
    }
  } catch (err) {
    log.warn({ err }, 'tls: could not check whether to send the email that the overlap ends soon');
  }
}

// The email: when the old CA stops working, who does not have the new CA, and what to do.
function _reminderEmail(endsAt: Date, status: CaReplacementStatus): { subject: string; text: string } {
  const end = endsAt.toUTCString();
  const notYet = [
    ...status.friends.filter((f) => !f.hasNewCa).map((f) => `- Friend: ${f.nickname}`),
    ...status.devices
      .filter((d) => d.state === 'not-yet' || d.state === 'not-tested')
      .map((d) => `- Device: ${d.nickname}${d.state === 'not-tested' ? ' (its app can not run the CA test)' : ''}`),
  ];

  return {
    subject: `[idk-net] Your old CA stops working on ${end}`,
    text: `Your node is replacing its personal CA. The old CA stops working on ${end}. After that, friends and devices that have only the old CA can not reach your node.

These do not have the new CA yet:
${notYet.join('\n')}

A friend's node gets the new CA when it confirms your contact card, so it must come online.
A phone gets the new CA from the road screen. It shows "has the new CA" after the app opens at home.

To give them more time, open Settings, then Personal CA, and click "Extend by 30 days".`,
  };
}

export const _test = { reminderEmail: _reminderEmail };
