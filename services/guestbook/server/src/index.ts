import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createGuestbookDb } from './db/guestbook-db.js';
import { runMigrations } from './db/migrate.js';
import { resolveJwtSecret } from './secrets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GUESTBOOK_PORT = parseInt(process.env.GUESTBOOK_PORT || '3001', 10);
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_guestbook';
// Fail closed on a missing/default/weak shared secret — the guestbook verifies owner
// session cookies, so a weak one is forgeable (same class the gateway now guards).
const JWT_SECRET = resolveJwtSecret(process.env.JWT_SECRET);
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const guestbookDb = createGuestbookDb(db);

  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: STATIC_DIR,
    guestbookDb,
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
