import type { FastifyInstance } from 'fastify';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

export interface GuestbookDb {
  getAllEntries(): Promise<Array<{ id: string; author: string; body: string; source: string; createdAt: Date }>>;
  createEntry(author: string, body: string, source: string): Promise<{ id: string; author: string; body: string; source: string; createdAt: Date }>;
}

/**
 * Register guestbook entry API routes on the Fastify instance.
 * Provides GET /entries and POST /entries with JWT verification.
 * Used by buildApp to mount the guestbook API.
 *
 * @complexity O(1) per route registration
 */
export async function registerEntryRoutes(app: FastifyInstance, db: GuestbookDb): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.post('/entries', async (request, reply) => {
    const { body } = request.body as { body: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    const { username } = (request as any).user;
    const entry = await db.createEntry(username, body, 'local');

    return reply.status(201).send(entry);
  });
}
