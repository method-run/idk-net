import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { createIdentityDb } from './db/identity-db.js';
import { createNotificationDb } from './db/notification-db.js';
import { createTrustStoreDb } from './db/trust-store-db.js';
import { createIdentityService } from './identity/service.js';
import { createNotificationService } from './notification/service.js';
import { runMigrations } from './db/migrate.js';
import { computeHashDomain } from './crypto/hash-domain.js';
import { primaryEndpoint } from './crypto/contact-card.js';
import { startConnectivityLoop } from './identity/connectivity-loop.js';
import { resolveSecret, isDevEnvironment } from './secrets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const HTTPS_PORT = parseInt(process.env.GATEWAY_HTTPS_PORT || '8443', 10);
// Disable by setting to literal 'false'. Default behavior: HTTPS enabled if a TLS cert is present.
const HTTPS_ENABLED = process.env.GATEWAY_HTTPS_ENABLED !== 'false';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_gateway';
// Fail closed if the session/encryption secret is missing, a known default, or
// too short — otherwise anyone can forge an admin session. In dev (IDK_DEV=1 /
// NODE_ENV) a fixed insecure value is used so local runs stay zero-config.
const IS_DEV = isDevEnvironment();
const JWT_SECRET = resolveSecret('JWT_SECRET', process.env.JWT_SECRET, { isDev: IS_DEV });
// Independent secret for at-rest encryption. Falls back to JWT_SECRET (validated
// above) for backward compatibility with existing deployments whose private keys
// were encrypted under it; when set explicitly it is validated on its own.
const ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET?.trim()
  ? resolveSecret('ENCRYPTION_SECRET', process.env.ENCRYPTION_SECRET, { isDev: IS_DEV })
  : JWT_SECRET;
const NODE_URL = process.env.NODE_URL || `https://localhost:${HTTPS_PORT}`;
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
  const notificationDb = createNotificationDb(db);
  const trustStoreDb = createTrustStoreDb(db);
  const identityService = createIdentityService({
    db: identityDb,
    encryptionSecret: ENCRYPTION_SECRET,
    nodeUrl: NODE_URL,
    httpsPort: HTTPS_PORT,
  });
  const notificationService = createNotificationService({
    db: notificationDb,
    encryptionSecret: ENCRYPTION_SECRET,
  });

  console.log('Ensuring node identity...');
  await identityService.ensureIdentity();
  console.log('Identity ready.');

  const identity = await identityService.getIdentity();
  const ownHashDomain = identity ? computeHashDomain(identity.publicKey) : '';
  const advertisedEndpoint = (identity && primaryEndpoint(identity.contactCard)) ?? '(none — set via admin Settings)';
  console.log(`Node hash domain: ${ownHashDomain}.idknet`);
  console.log(`Advertising endpoint: ${advertisedEndpoint}`);

  // ensureIdentity backfills the cert; null here means something is wrong with the
  // identity row. Fail loudly rather than silently fall back to HTTP-only.
  const tls = HTTPS_ENABLED ? await identityService.getTlsCert() : null;

  if (HTTPS_ENABLED && !tls) {
    throw new Error('TLS cert missing after ensureIdentity — set GATEWAY_HTTPS_ENABLED=false to start without HTTPS');
  }

  // Built before the Fastify apps so the routes can use it for the admin
  // 'Check now' button. Logs go via console at this point — the apps
  // aren't up yet — so we wrap with a console-shaped logger.
  const bootLogger = {
    info: (obj: object, msg?: string) => console.log('[connectivity]', msg ?? '', JSON.stringify(obj)),
    warn: (obj: object, msg?: string) => console.warn('[connectivity]', msg ?? '', JSON.stringify(obj)),
    error: (obj: object, msg?: string) => console.error('[connectivity]', msg ?? '', JSON.stringify(obj)),
    debug: () => {},
    trace: () => {},
    fatal: (obj: object, msg?: string) => console.error('[connectivity]', msg ?? '', JSON.stringify(obj)),
    child: () => bootLogger,
    level: 'info',
    silent: () => {},
  };
   
  const connectivityLoop = startConnectivityLoop(identityService, trustStoreDb, bootLogger as any, notificationService);

  // Shared options for both listeners. Both apps reuse the same DB-backed services,
  // so closing the DB once via httpApp.onClose is sufficient.
  const sharedOptions = {
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
    ownHashDomain,
    serviceMap: { guestbook: process.env.GUESTBOOK_URL || 'http://localhost:3001' },
    allowedInternalCidrs: INTERNAL_CIDRS,
    connectivityLoop,
    notificationService,
  };

  const httpApp = buildApp(sharedOptions);
  const httpsApp = tls
    ? buildApp({ ...sharedOptions, https: { cert: tls.certPem, key: tls.keyPem } })
    : null;

  httpApp.addHook('onClose', async () => {
    await closeDb();
  });

  httpApp.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {

    if (err) {
      httpApp.log.error(err);
      process.exit(1);
    }

    console.log(`Gateway listening at ${address}`);
  });

  if (httpsApp) {
    httpsApp.listen({ port: HTTPS_PORT, host: HOST }, (err, address) => {

      if (err) {
        httpsApp.log.error(err);
        process.exit(1);
      }

      console.log(`Gateway listening (HTTPS) at ${address}`);
    });
  }

  process.on('SIGTERM', async () => {
    connectivityLoop.stop();
    await httpApp.close();

    if (httpsApp) {
      await httpsApp.close();
    }

    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Failed to start gateway:', err);
  process.exit(1);
});
