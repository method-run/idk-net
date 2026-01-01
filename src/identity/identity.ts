import type { Database } from '@/db/client';
import { nodeIdentity } from '@/db/schema';
import { generateKeyPair, formatPublicKey } from './keys';
import { encryptPrivateKey, decryptPrivateKey } from './crypto';

export interface Identity {
  id: number;
  nickname: string;
  publicKey: string; // Formatted: "ed25519:..."
  privateKey: Uint8Array; // Decrypted in memory
  createdAt: Date;
}

export interface IdentityService {
  createIdentity(nickname: string): Promise<Identity>;
  getIdentity(): Promise<Identity | null>;
  hasIdentity(): Promise<boolean>;
}

// Nickname validation: alphanumeric, dots, hyphens, underscores, 1-64 chars
const NICKNAME_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const MAX_NICKNAME_LENGTH = 64;

function validateNickname(nickname: string): void {
  if (!nickname || nickname.length === 0) {
    throw new Error('Nickname cannot be empty');
  }
  if (nickname.length > MAX_NICKNAME_LENGTH) {
    throw new Error(`Nickname too long (max ${MAX_NICKNAME_LENGTH} characters)`);
  }
  if (!NICKNAME_REGEX.test(nickname)) {
    throw new Error(
      'Invalid nickname: must contain only letters, numbers, dots, hyphens, and underscores'
    );
  }
}

export function createIdentityService(
  db: Database,
  serverSecret: string
): IdentityService {
  return {
    async createIdentity(nickname: string): Promise<Identity> {
      validateNickname(nickname);

      // Check if identity already exists
      const existing = await db.select().from(nodeIdentity).limit(1);
      if (existing.length > 0) {
        throw new Error('Identity already exists');
      }

      // Generate key pair
      const keyPair = await generateKeyPair();
      const publicKeyFormatted = formatPublicKey(keyPair.publicKey);

      // Encrypt private key
      const { encrypted, iv } = encryptPrivateKey(keyPair.privateKey, serverSecret);

      // Store in database
      const [inserted] = await db
        .insert(nodeIdentity)
        .values({
          nickname,
          publicKey: publicKeyFormatted,
          privateKeyEncrypted: encrypted,
          encryptionIv: iv,
        })
        .returning();

      return {
        id: inserted.id,
        nickname: inserted.nickname,
        publicKey: inserted.publicKey,
        privateKey: keyPair.privateKey,
        createdAt: inserted.createdAt,
      };
    },

    async getIdentity(): Promise<Identity | null> {
      const rows = await db.select().from(nodeIdentity).limit(1);

      if (rows.length === 0) {
        return null;
      }

      const row = rows[0];

      // Decrypt private key
      const privateKey = decryptPrivateKey(
        {
          encrypted: row.privateKeyEncrypted,
          iv: row.encryptionIv,
        },
        serverSecret
      );

      return {
        id: row.id,
        nickname: row.nickname,
        publicKey: row.publicKey,
        privateKey,
        createdAt: row.createdAt,
      };
    },

    async hasIdentity(): Promise<boolean> {
      const rows = await db
        .select({ id: nodeIdentity.id })
        .from(nodeIdentity)
        .limit(1);
      return rows.length > 0;
    },
  };
}
