import nodemailer, { type Transporter } from 'nodemailer';
import { encryptPrivateKey, decryptPrivateKey } from '../crypto/encryption.js';
import type { NotificationDb } from '../db/notification-db.js';

/**
 * Admin-visible config (password redacted).
 * The PUT endpoint accepts the password; GET never returns it.
 */
export interface NotificationConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpFrom: string;
  notifyEmailTo: string;
  lastSentAt: Date | null;
  lastSendError: string | null;
}

/**
 * Mutable input the admin submits when saving config.
 * Password may be omitted on update (keep existing) but is required on initial create.
 */
export interface SetNotificationConfigInput {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  /** Plaintext SMTP password. Omit on update to keep the previously stored password. */
  smtpPassword?: string;
  smtpFrom: string;
  notifyEmailTo: string;
}

export interface SendEmailInput {
  subject: string;
  text: string;
}

export interface SendResult {
  ok: boolean;
  error?: string;
}

export interface NotificationService {
  getConfig(): Promise<NotificationConfig | null>;
  setConfig(input: SetNotificationConfigInput): Promise<void>;
  clearConfig(): Promise<void>;
  sendEmail(input: SendEmailInput): Promise<SendResult>;
}

interface CreateNotificationServiceOptions {
  db: NotificationDb;
  encryptionSecret: string;
  /**
   * Factory for the nodemailer transport. Injectable so tests can stub it out
   * without making real network calls. Defaults to real SMTP.
   */
  transportFactory?: (smtp: SmtpCreds) => Pick<Transporter, 'sendMail'>;
}

interface SmtpCreds {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
  from: string;
}

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/**
 * Create the admin-facing notification service.
 * Owns SMTP config CRUD and email delivery. Used by:
 *   - /identity/notifications routes (admin UI)
 *   - connectivity-loop (auto-update notifications)
 *
 * @complexity O(1) per op (modulo nodemailer's network I/O)
 */
export function createNotificationService(options: CreateNotificationServiceOptions): NotificationService {
  const { db, encryptionSecret } = options;
  const transportFactory = options.transportFactory ?? _defaultTransportFactory;

  return {
    async getConfig() {
      const row = await db.getProvider();

      if (!row) return null;

      return {
        smtpHost: row.smtpHost,
        smtpPort: row.smtpPort,
        smtpSecure: row.smtpSecure,
        smtpUsername: row.smtpUsername,
        smtpFrom: row.smtpFrom,
        notifyEmailTo: row.notifyEmailTo,
        lastSentAt: row.lastSentAt,
        lastSendError: row.lastSendError,
      };
    },

    async setConfig(input) {
      const existing = await db.getProvider();

      // Resolve which password to persist: new one if supplied, else keep existing.
      // If neither, this is an error (cannot create without a password).
      let smtpPasswordEncrypted: string;
      let smtpPasswordIv: string;

      if (input.smtpPassword !== undefined && input.smtpPassword.length > 0) {
        const enc = encryptPrivateKey(TEXT_ENCODER.encode(input.smtpPassword), encryptionSecret);
        smtpPasswordEncrypted = enc.encrypted;
        smtpPasswordIv = enc.iv;
      } else if (existing) {
        smtpPasswordEncrypted = existing.smtpPasswordEncrypted;
        smtpPasswordIv = existing.smtpPasswordIv;
      } else {
        throw new Error('SMTP password is required when creating notification config');
      }

      await db.setProvider({
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpSecure: input.smtpSecure,
        smtpUsername: input.smtpUsername,
        smtpPasswordEncrypted,
        smtpPasswordIv,
        smtpFrom: input.smtpFrom,
        notifyEmailTo: input.notifyEmailTo,
      });
    },

    async clearConfig() {
      await db.clearProvider();
    },

    async sendEmail(input) {
      const row = await db.getProvider();

      if (!row) {
        return { ok: false, error: 'No SMTP provider configured' };
      }

      let password: string;

      try {
        const passwordBytes = decryptPrivateKey(
          { encrypted: row.smtpPasswordEncrypted, iv: row.smtpPasswordIv },
          encryptionSecret,
        );
        password = TEXT_DECODER.decode(passwordBytes);
      } catch (err) {
        const errorMsg = `Failed to decrypt SMTP password: ${(err as Error).message}`;
        await db.recordSend({ sentAt: null, error: errorMsg });

        return { ok: false, error: errorMsg };
      }

      const transport = transportFactory({
        host: row.smtpHost,
        port: row.smtpPort,
        secure: row.smtpSecure,
        auth: { user: row.smtpUsername, pass: password },
        from: row.smtpFrom,
      });

      try {
        await transport.sendMail({
          from: row.smtpFrom,
          to: row.notifyEmailTo,
          subject: input.subject,
          text: input.text,
        });
        await db.recordSend({ sentAt: new Date(), error: null });

        return { ok: true };
      } catch (err) {
        const errorMsg = (err as Error).message;
        await db.recordSend({ sentAt: null, error: errorMsg });

        return { ok: false, error: errorMsg };
      }
    },
  };
}

function _defaultTransportFactory(smtp: SmtpCreds): Transporter {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.auth,
  });
}

export const _test = {
  defaultTransportFactory: _defaultTransportFactory,
};
