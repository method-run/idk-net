import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { createIdentityDb } from './db/identity-db.js';
import { createTrustStoreDb } from './db/trust-store-db.js';
import { createIdentityService } from './identity/service.js';
import { runMigrations } from './db/migrate.js';
import { computeHashDomain } from './crypto/hash-domain.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const GUESTBOOK_URL = process.env.GUESTBOOK_URL || 'http://localhost:3001';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_gateway';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-minimum-32-chars!!';
// Falls back to JWT_SECRET for backward compatibility with existing deployments.
const ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || JWT_SECRET;
const NODE_URL = process.env.NODE_URL || `http://localhost:${GATEWAY_PORT}`;
// Docker Compose network CIDR for internal endpoint access.
const INTERNAL_CIDRS = (process.env.INTERNAL_CIDRS || '10.10.0.0/24').split(',');
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const authDb = createAuthDb(db);
  const identityDb = createIdentityDb(db);
  const trustStoreDb = createTrustStoreDb(db);
  const identityService = createIdentityService({ db: identityDb, encryptionSecret: ENCRYPTION_SECRET, nodeUrl: NODE_URL });

  console.log('Ensuring node identity...');
  await identityService.ensureIdentity();
  console.log('Identity ready.');

  const identity = await identityService.getIdentity();
  const ownHashDomain = identity ? computeHashDomain(identity.publicKey) : '';
  console.log(`Node hash domain: ${ownHashDomain}.idknet`);

  const app = buildApp({
    guestbookUrl: GUESTBOOK_URL,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
    ownHashDomain,
    serviceMap: { guestbook: GUESTBOOK_URL },
    allowedInternalCidrs: INTERNAL_CIDRS,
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
