import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import jwt from '@fastify/jwt';
import * as ed from '@noble/ed25519';
import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { desc, count } from 'drizzle-orm';
import { guestbookEntries } from '../../src/db/schema/guestbook';

const SIGNATURE_PREFIX = 'ed25519:';
const KEY_PREFIX = 'ed25519:';
const ED25519_SIGNATURE_SIZE = 64;
const PUBLIC_KEY_SIZE = 32;
const MAX_MESSAGE_SIZE = 10 * 1024;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const SERVICE_VERSION = '1.0.0';

export interface GuestbookAppOptions {
  jwtSecret: string;
  databaseUrl: string;
}

interface GatewayJwtPayload {
  peer: string;
  publicKey: string;
  service: string;
  iat: number;
  exp: number;
}

interface SubmitEntryBody {
  message: string;
  signature: string;
}

type ErrorSymbol = symbol;

const ERROR_MISSING_TOKEN: ErrorSymbol = Symbol('MISSING_TOKEN');
const ERROR_INVALID_TOKEN: ErrorSymbol = Symbol('INVALID_TOKEN');
const ERROR_TOKEN_EXPIRED: ErrorSymbol = Symbol('TOKEN_EXPIRED');
const ERROR_INVALID_SIGNATURE: ErrorSymbol = Symbol('INVALID_SIGNATURE');
const ERROR_INVALID_MESSAGE: ErrorSymbol = Symbol('INVALID_MESSAGE');
const ERROR_INTERNAL: ErrorSymbol = Symbol('INTERNAL');
const ERROR_DATABASE_UNAVAILABLE: ErrorSymbol = Symbol('DATABASE_UNAVAILABLE');

const ERROR_MAP: Record<symbol, { code: string; message: string; status: number }> = {
  [ERROR_MISSING_TOKEN]: { code: 'MISSING_TOKEN', message: 'Missing JWT from gateway', status: 401 },
  [ERROR_INVALID_TOKEN]: { code: 'INVALID_TOKEN', message: 'Invalid or tampered JWT', status: 401 },
  [ERROR_TOKEN_EXPIRED]: { code: 'TOKEN_EXPIRED', message: 'JWT has expired', status: 401 },
  [ERROR_INVALID_SIGNATURE]: {
    code: 'INVALID_SIGNATURE',
    message: 'Message signature verification failed',
    status: 400,
  },
  [ERROR_INVALID_MESSAGE]: {
    code: 'INVALID_MESSAGE',
    message: 'Invalid message format or size',
    status: 400,
  },
  [ERROR_INTERNAL]: { code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500 },
  [ERROR_DATABASE_UNAVAILABLE]: {
    code: 'DATABASE_UNAVAILABLE',
    message: 'Database connection failed',
    status: 503,
  },
};

/**
 * Create the guestbook service application.
 * Handles signed message submission and retrieval with JWT auth from gateway.
 *
 * @complexity O(1) for setup
 */
export async function createGuestbookApp(options: GuestbookAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  const sql = postgres(options.databaseUrl);
  const db = drizzle(sql);

  await app.register(jwt, { secret: options.jwtSecret });

  app.post<{ Body: SubmitEntryBody }>('/entries', async (request, reply) => {
    const jwtResult = await verifyJwt(request);

    if (!jwtResult.valid) {
      return sendError(reply, jwtResult.error!);
    }

    const { peer, publicKey } = jwtResult.payload!;
    const validationResult = validateSubmitBody(request.body);

    if (!validationResult.valid) {
      return sendError(reply, validationResult.error!);
    }

    const { message, signature } = validationResult.body!;
    const sigResult = await verifyMessageSignature(message, signature, publicKey);

    if (!sigResult.valid) {
      return sendError(reply, ERROR_INVALID_SIGNATURE);
    }

    const entry = await insertEntry(db, peer, publicKey, message, signature);

    return reply.status(201).send({
      id: entry.id,
      peer_nickname: entry.peerNickname,
      message: entry.message,
      created_at: entry.createdAt.toISOString(),
    });
  });

  app.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/entries',
    async (request, reply) => {
      const jwtResult = await verifyJwt(request);

      if (!jwtResult.valid) {
        return sendError(reply, jwtResult.error!);
      }

      const limit = clampLimit(parseInt(request.query.limit ?? '', 10) || DEFAULT_LIMIT);
      const offset = Math.max(0, parseInt(request.query.offset ?? '', 10) || 0);
      const { entries, total } = await getEntries(db, limit, offset);

      return {
        entries: entries.map((e) => ({
          id: e.id,
          peer_nickname: e.peerNickname,
          peer_public_key: e.peerPublicKey,
          message: e.message,
          created_at: e.createdAt.toISOString(),
        })),
        total,
        limit,
        offset,
      };
    }
  );

  app.get('/health', async (_request, reply) => {
    const dbOk = await checkDatabase(db);

    if (!dbOk) {
      return reply.status(503).send({
        status: 'unhealthy',
        service: 'guestbook',
        version: SERVICE_VERSION,
        error: 'Database connection failed',
      });
    }

    return {
      status: 'healthy',
      service: 'guestbook',
      version: SERVICE_VERSION,
    };
  });

  return app;
}

/**
 * Verify the gateway JWT from the Authorization header.
 *
 * @complexity O(1)
 */
async function verifyJwt(
  request: FastifyRequest
): Promise<
  { valid: true; payload: GatewayJwtPayload } | { valid: false; error: ErrorSymbol }
> {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    return { valid: false, error: ERROR_MISSING_TOKEN };
  }

  try {
    const payload = (await request.jwtVerify()) as GatewayJwtPayload;
    return { valid: true, payload };
  } catch (err) {
    const error = err as Error;

    if (error.message.includes('expired')) {
      return { valid: false, error: ERROR_TOKEN_EXPIRED };
    }

    return { valid: false, error: ERROR_INVALID_TOKEN };
  }
}

/**
 * Validate the submit entry request body.
 *
 * @complexity O(1)
 */
function validateSubmitBody(
  body: unknown
): { valid: true; body: SubmitEntryBody } | { valid: false; error: ErrorSymbol } {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: ERROR_INVALID_MESSAGE };
  }

  const { message, signature } = body as Record<string, unknown>;

  if (typeof message !== 'string' || message.length === 0 || message.length > MAX_MESSAGE_SIZE) {
    return { valid: false, error: ERROR_INVALID_MESSAGE };
  }

  if (typeof signature !== 'string' || !signature.startsWith(SIGNATURE_PREFIX)) {
    return { valid: false, error: ERROR_INVALID_SIGNATURE };
  }

  return { valid: true, body: { message, signature } };
}

/**
 * Verify that a message was signed by the holder of the given public key.
 * The signature proves the message author controls the private key.
 *
 * @complexity O(n) where n is message length, plus Ed25519 verify ops
 */
async function verifyMessageSignature(
  message: string,
  signature: string,
  publicKeyFormatted: string
): Promise<{ valid: boolean }> {
  try {
    const publicKey = parsePublicKey(publicKeyFormatted);
    const signatureBytes = parseSignature(signature);
    const messageBytes = new TextEncoder().encode(message);
    const isValid = await ed.verifyAsync(signatureBytes, messageBytes, publicKey);
    return { valid: isValid };
  } catch {
    return { valid: false };
  }
}

/**
 * Parse a formatted public key string to raw bytes.
 *
 * @complexity O(1)
 */
function parsePublicKey(formatted: string): Uint8Array {
  if (!formatted.startsWith(KEY_PREFIX)) {
    throw new Error('Invalid public key format');
  }

  const base64 = formatted.slice(KEY_PREFIX.length);
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));

  if (bytes.length !== PUBLIC_KEY_SIZE) {
    throw new Error('Invalid public key size');
  }

  return bytes;
}

/**
 * Parse a formatted signature string to raw bytes.
 *
 * @complexity O(1)
 */
function parseSignature(formatted: string): Uint8Array {
  if (!formatted.startsWith(SIGNATURE_PREFIX)) {
    throw new Error('Invalid signature format');
  }

  const base64 = formatted.slice(SIGNATURE_PREFIX.length);
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));

  if (bytes.length !== ED25519_SIGNATURE_SIZE) {
    throw new Error('Invalid signature size');
  }

  return bytes;
}

/**
 * Insert a new guestbook entry into the database.
 *
 * @complexity O(1) - single insert
 */
async function insertEntry(
  db: PostgresJsDatabase,
  peerNickname: string,
  peerPublicKey: string,
  message: string,
  signature: string
) {
  const [entry] = await db
    .insert(guestbookEntries)
    .values({
      peerNickname,
      peerPublicKey,
      message,
      signature,
    })
    .returning();
  return entry;
}

/**
 * Get paginated guestbook entries, newest first.
 *
 * @complexity O(limit) for data fetch, O(1) for count
 */
async function getEntries(
  db: PostgresJsDatabase,
  limit: number,
  offset: number
): Promise<{ entries: typeof guestbookEntries.$inferSelect[]; total: number }> {
  const [entries, countResult] = await Promise.all([
    db.select().from(guestbookEntries).orderBy(desc(guestbookEntries.createdAt)).limit(limit).offset(offset),
    db.select({ count: count() }).from(guestbookEntries),
  ]);
  return { entries, total: countResult[0]?.count ?? 0 };
}

/**
 * Check database connectivity for health check.
 *
 * @complexity O(1)
 */
async function checkDatabase(db: PostgresJsDatabase): Promise<boolean> {
  try {
    await db.select({ count: count() }).from(guestbookEntries);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clamp limit to valid range.
 *
 * @complexity O(1)
 */
function clampLimit(limit: number): number {
  return Math.min(Math.max(1, limit), MAX_LIMIT);
}

/**
 * Send a standardized error response.
 *
 * @complexity O(1)
 */
function sendError(reply: FastifyReply, errorSymbol: ErrorSymbol) {
  const error = ERROR_MAP[errorSymbol] ?? ERROR_MAP[ERROR_INTERNAL];
  return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
}
