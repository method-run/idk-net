import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { runMigrations } from './db/migrate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const GUESTBOOK_URL = process.env.GUESTBOOK_URL || 'http://localhost:3001';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_gateway';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-minimum-32-chars!!';
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const authDb = createAuthDb(db);

  const app = buildApp({
    guestbookUrl: GUESTBOOK_URL,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
  });

  app.addHook('onClose', async () => {
    await closeDb();
  });

  app.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {

    if (err) {
      app.log.error(err);
      process.exit(1);
    }

    console.log(`Gateway listening at ${address}`);
  });
}

main().catch((err) => {
  console.error('Failed to start gateway:', err);
  process.exit(1);
});
