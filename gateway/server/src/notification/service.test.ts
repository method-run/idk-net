import { describe, it, expect, vi } from 'vitest';
import { createNotificationService } from './service.js';
import type { NotificationDb, NotificationProviderRow } from '../db/notification-db.js';

const ENCRYPTION_SECRET = 'test-secret-must-be-at-least-32-chars-long!!';

function createMockDb(initial: NotificationProviderRow | null = null) {
  let row = initial;
  const mock: NotificationDb & { _row: () => NotificationProviderRow | null } = {
    async getProvider() {
      return row;
    },
    async setProvider(input) {
      row = {
        ...input,
        lastSentAt: row?.lastSentAt ?? null,
        lastSendError: row?.lastSendError ?? null,
      };
    },
    async clearProvider() {
      row = null;
    },
    async recordSend(input) {

      if (!row) return;

      row = {
        ...row,
        lastSentAt: input.sentAt ?? row.lastSentAt,
        lastSendError: input.error,
      };
    },
    _row: () => row,
  };

  return mock;
}

describe('NotificationService', () => {
  describe('setConfig', () => {
    it('encrypts the SMTP password on first save', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      await service.setConfig({
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: true,
        smtpUsername: 'me@example.com',
        smtpPassword: 'super-secret-password',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin@example.com',
      });

      const stored = db._row();
      expect(stored).not.toBeNull();
      expect(stored!.smtpPasswordEncrypted).not.toBe('super-secret-password');
      expect(stored!.smtpPasswordEncrypted.length).toBeGreaterThan(0);
      expect(stored!.smtpPasswordIv.length).toBeGreaterThan(0);
    });

    it('keeps the existing password when password is omitted on update', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      await service.setConfig({
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: true,
        smtpUsername: 'me@example.com',
        smtpPassword: 'initial-password',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin@example.com',
      });

      const firstEncrypted = db._row()!.smtpPasswordEncrypted;
      const firstIv = db._row()!.smtpPasswordIv;

      await service.setConfig({
        smtpHost: 'smtp.example.com',
        smtpPort: 465,
        smtpSecure: false,
        smtpUsername: 'me@example.com',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin2@example.com',
      });

      expect(db._row()!.smtpPasswordEncrypted).toBe(firstEncrypted);
      expect(db._row()!.smtpPasswordIv).toBe(firstIv);
      expect(db._row()!.smtpPort).toBe(465);
      expect(db._row()!.notifyEmailTo).toBe('admin2@example.com');
    });

    it('refuses to create initial config without a password', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      await expect(
        service.setConfig({
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          smtpSecure: true,
          smtpUsername: 'me@example.com',
          smtpFrom: 'me@example.com',
          notifyEmailTo: 'admin@example.com',
        }),
      ).rejects.toThrow(/password is required/i);
    });
  });

  describe('getConfig', () => {
    it('returns null when no provider configured', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      expect(await service.getConfig()).toBeNull();
    });

    it('never returns the password', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      await service.setConfig({
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: true,
        smtpUsername: 'me@example.com',
        smtpPassword: 'secret',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin@example.com',
      });

      const config = await service.getConfig();
      expect(config).not.toBeNull();
      // Ensure no field named like a password leaked out
      const keys = Object.keys(config!);
      expect(keys.some((k) => k.toLowerCase().includes('password'))).toBe(false);
    });
  });

  describe('sendEmail', () => {
    it('returns ok=false when no provider configured', async () => {
      const db = createMockDb();
      const service = createNotificationService({ db, encryptionSecret: ENCRYPTION_SECRET });

      const result = await service.sendEmail({ subject: 'x', text: 'y' });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/no smtp/i);
    });

    it('sends via the transport factory using decrypted password', async () => {
      const db = createMockDb();
      const sendMail = vi.fn(async () => ({}));
      const transportFactory = vi.fn(() => ({ sendMail }));
      const service = createNotificationService({
        db,
        encryptionSecret: ENCRYPTION_SECRET,
        transportFactory,
      });

      await service.setConfig({
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: true,
        smtpUsername: 'me@example.com',
        smtpPassword: 'plain-text-secret',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin@example.com',
      });

      const result = await service.sendEmail({ subject: 'hi', text: 'body' });
      expect(result.ok).toBe(true);

      // Transport factory received decrypted password
      expect(transportFactory).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'smtp.example.com',
          port: 587,
          auth: { user: 'me@example.com', pass: 'plain-text-secret' },
        }),
      );

      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'me@example.com',
          to: 'admin@example.com',
          subject: 'hi',
          text: 'body',
        }),
      );

      const stored = db._row();
      expect(stored!.lastSentAt).toBeInstanceOf(Date);
      expect(stored!.lastSendError).toBeNull();
    });

    it('records send error and returns ok=false on transport failure', async () => {
      const db = createMockDb();
      const sendMail = vi.fn(async () => {
        throw new Error('connection refused');
      });
      const transportFactory = vi.fn(() => ({ sendMail }));
      const service = createNotificationService({
        db,
        encryptionSecret: ENCRYPTION_SECRET,
        transportFactory,
      });

      await service.setConfig({
        smtpHost: 'smtp.bad.example',
        smtpPort: 587,
        smtpSecure: true,
        smtpUsername: 'me@example.com',
        smtpPassword: 'pw',
        smtpFrom: 'me@example.com',
        notifyEmailTo: 'admin@example.com',
      });

      const result = await service.sendEmail({ subject: 'hi', text: 'body' });
      expect(result.ok).toBe(false);
      expect(result.error).toBe('connection refused');

      const stored = db._row();
      expect(stored!.lastSendError).toBe('connection refused');
    });
  });
});
