import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createMessengerDb } from './db/messenger-db.js';
import { runMigrations } from './db/migrate.js';
import { resolveJwtSecret } from './secrets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MESSENGER_PORT = parseInt(process.env.MESSENGER_PORT || '3002', 10);
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_messenger';
// The messenger checks owner session cookies, so it refuses to start with a weak secret.
const JWT_SECRET = resolveJwtSecret(process.env.JWT_SECRET);
const HOST = '0.0.0.0';
// Only calls from the gateway's address may carry the verified friend header. Compose sets it.
const GATEWAY_IP = process.env.GATEWAY_IP || undefined;
// The gateway's plain HTTP address, for its /internal/* routes. Compose needs no value.
const GATEWAY_URL = process.env.GATEWAY_URL || undefined;

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const messengerDb = createMessengerDb(db);

  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: STATIC_DIR,
    messengerDb,
    gatewayIp: GATEWAY_IP,
    gatewayUrl: GATEWAY_URL,
  });

  app.addHook('onClose', async () => {
    await closeDb();
  });

  app.listen({ port: MESSENGER_PORT, host: HOST }, (err, address) => {
    if (err) {
      app.log.error(err);
      process.exit(1);
    }

    console.log(`Messenger listening at ${address}`);
  });
}

main().catch((err) => {
  console.error('Failed to start messenger:', err);
  process.exit(1);
});
