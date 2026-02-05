import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createGuestbookDb } from './db/guestbook-db.js';
import { runMigrations } from './db/migrate.js';
import { createTrustClient } from './trust-client.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GUESTBOOK_PORT = parseInt(process.env.GUESTBOOK_PORT || '3001', 10);
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_guestbook';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-minimum-32-chars!!';
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://gateway:3000';
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const guestbookDb = createGuestbookDb(db);
  const trustClient = createTrustClient(GATEWAY_URL);

  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: STATIC_DIR,
    guestbookDb,
    trustClient,
  });

  app.addHook('onClose', async () => {
    await closeDb();
  });

  app.listen({ port: GUESTBOOK_PORT, host: HOST }, (err, address) => {

    if (err) {
      app.log.error(err);
      process.exit(1);
    }

    console.log(`Guestbook listening at ${address}`);
  });
}

main().catch((err) => {
  console.error('Failed to start guestbook:', err);
  process.exit(1);
});
