import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPeerApp, buildAdminApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { createIdentityDb } from './db/identity-db.js';
import { createNotificationDb } from './db/notification-db.js';
import { createTrustStoreDb } from './db/trust-store-db.js';
import { createTrustedDevicesDb } from './db/trusted-devices-db.js';
import { createEnrollCodesDb } from './db/enroll-codes-db.js';
import { createServicesDb } from './db/services-db.js';
import { createIdentityService } from './identity/service.js';
import { fetchSidecarLanIp } from './net/sidecar-lan-ip.js';
import { createNotificationService } from './notification/service.js';
import { runMigrations } from './db/migrate.js';
import { computeHashDomain } from './crypto/hash-domain.js';
import { primaryEndpoint } from './crypto/contact-card.js';
import { startConnectivityLoop } from './identity/connectivity-loop.js';
import { startCardDeliveryLoop } from './identity/broadcast-card.js';
import { loadOrCreateSecrets, isDevEnvironment, assertDbPasswordNotDefault } from './secrets.js';
import { startRenewalLoop } from './tls/renewal.js';
import type { Server as HttpsServer } from 'node:https';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const HTTPS_PORT = parseInt(process.env.GATEWAY_HTTPS_PORT || '8443', 10);
// Admin listener is structurally separate so it can be exposed on a port that
// the admin doesn't forward to the public internet (LAN-only by deploy config,
// not by IP-based gating). Default 8444; admin reaches it via the LAN.
const ADMIN_HTTPS_PORT = parseInt(process.env.GATEWAY_ADMIN_HTTPS_PORT || '8444', 10);
// Your contact email for the Let's Encrypt account. Leave it unset and the
// admin door keeps the certificate from your personal CA. Your devices trust
// that after a one-time install, so everything still works.
const LETSENCRYPT_EMAIL = process.env.IDK_LETSENCRYPT_EMAIL || '';
// Disable HTTPS by setting to literal 'false'. Default behavior: HTTPS enabled if a TLS cert is present.
const HTTPS_ENABLED = process.env.GATEWAY_HTTPS_ENABLED !== 'false';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_gateway';
// Resolve the two secrets the node runs on. Explicit env vars win and are
// validated (missing / known-default / too-short is fatal — otherwise anyone can
// forge an admin session). A fresh zero-config node generates two INDEPENDENT
// strong secrets and persists them to IDK_SECRETS_FILE so setup stays plug-and-play
// AND secure. In dev (IDK_DEV=1 / NODE_ENV) fixed insecure values are used.
const IS_DEV = isDevEnvironment();
const SECRETS_FILE = process.env.IDK_SECRETS_FILE || '/data/secrets.json';
const { jwt: JWT_SECRET, encryption: ENCRYPTION_SECRET } = loadOrCreateSecrets(process.env, {
  isDev: IS_DEV,
  secretsFile: SECRETS_FILE,
});
// Outside dev, refuse to start with a default database password. A container on the
// same network could otherwise open the database and write your friends list directly.
assertDbPasswordNotDefault(DATABASE_URL, IS_DEV);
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
  const trustedDevicesDb = createTrustedDevicesDb(db);
  const enrollCodesDb = createEnrollCodesDb(db);
  // SANs for the served CA-leaf: operator-configured extras (comma-separated) plus, when a
  // sidecar is configured, the host LAN IP it reports — the Docker gateway can't see the
  // LAN itself. This is what makes the home LAN a browser-trusted secure context for
  // enrollment. Best-effort: an unreachable sidecar just falls back to the configured SANs.
  const envCertSans =
    process.env.IDK_CERT_EXTRA_SANS?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  const sidecarLanIp = process.env.IDK_SIDECAR_URL ? await fetchSidecarLanIp(process.env.IDK_SIDECAR_URL) : null;

  if (process.env.IDK_SIDECAR_URL) {
    console.log(
      sidecarLanIp
        ? `Sidecar reported LAN IP: ${sidecarLanIp}`
        : 'Sidecar LAN IP unavailable — using configured SANs only',
    );
  }

  const identityService = createIdentityService({
    db: identityDb,
    encryptionSecret: ENCRYPTION_SECRET,
    nodeUrl: NODE_URL,
    httpsPort: HTTPS_PORT,
    certExtraSans: sidecarLanIp ? [...envCertSans, sidecarLanIp] : envCertSans,
  });
  const notificationService = createNotificationService({
    db: notificationDb,
    encryptionSecret: ENCRYPTION_SECRET,
  });

  console.log('Ensuring node identity...');
  await identityService.ensureIdentity();
  console.log('Identity ready.');

  // Generate the personal CA on first boot (idempotent) so /identity/ca-cert can serve
  // it for one-time install on devices.
  await identityService.ensureCustomCa();

  // Serve a CA-signed leaf (idempotent) so a device that trusts the CA gets a valid
  // secure context on the LAN — the thing a PWA + crypto.subtle require. Falls back to
  // the self-signed cert when no CA exists; LE (when configured) still wins at the
  // listener wiring below.
  await identityService.ensureServingCert();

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
  const cardDeliveryLoop = startCardDeliveryLoop({ identityService, trustStoreDb, log: bootLogger as any });

  // The services table is the list of services your node offers. The guestbook row is
  // seeded once, on the first boot. The routes are built from the enabled rows here, so a
  // change in the table takes effect at the next restart.
  const servicesDb = createServicesDb(db);
  await servicesDb.ensureSeed({
    name: 'guestbook',
    tier: 'first-party',
    upstreamUrl: process.env.GUESTBOOK_URL || 'http://localhost:3001',
    exposure: 'path',
    egress: 'none',
  });
  const serviceMap = Object.fromEntries((await servicesDb.listEnabled()).map((s) => [s.name, s.upstreamUrl]));
  const peerOptions = {
    identityService,
    trustStoreDb,
    trustedDevicesDb,
    servicesDb,
    ownHashDomain,
    serviceMap,
    allowedInternalCidrs: INTERNAL_CIDRS,
    jwtSecret: JWT_SECRET,
  };
  const adminOptions = {
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
    trustedDevicesDb,
    enrollCodesDb,
    servicesDb,
    serviceMap,
    connectivityLoop,
    notificationService,
    letsEncryptEnabled: LETSENCRYPT_EMAIL !== '',
  };

  // Pick the certificate the admin door boots with. A stored Let's Encrypt
  // certificate that has not run out wins, so a browser that never installed
  // your CA trusts the door. Otherwise the door serves the same CA-signed
  // certificate as the peer door, and the renewal loop below gets a Let's
  // Encrypt one on its first tick when Duck DNS is set up.
  const storedLe = HTTPS_ENABLED ? await identityService.getLetsEncryptCert() : null;
  const adminTls =
    storedLe && storedLe.notAfter > new Date()
      ? { cert: storedLe.certPem, key: storedLe.keyPem }
      : tls
        ? { cert: tls.certPem, key: tls.keyPem }
        : null;

  const httpPeerApp = buildPeerApp(peerOptions);
  const httpsPeerApp = tls ? buildPeerApp({ ...peerOptions, https: { cert: tls.certPem, key: tls.keyPem } }) : null;
  const httpsAdminApp = adminTls ? buildAdminApp({ ...adminOptions, https: adminTls }) : null;

  // Close the DB once when the first listener (httpPeerApp) shuts down — all
  // listeners share the same connection pool.
  httpPeerApp.addHook('onClose', async () => {
    await closeDb();
  });

  httpPeerApp.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {
    if (err) {
      httpPeerApp.log.error(err);
      process.exit(1);
    }

    console.log(`Peer HTTP listening at ${address}`);
  });

  if (httpsPeerApp) {
    httpsPeerApp.listen({ port: HTTPS_PORT, host: HOST }, (err, address) => {
      if (err) {
        httpsPeerApp.log.error(err);
        process.exit(1);
      }

      console.log(`Peer HTTPS listening at ${address}`);
    });
  }

  let adminHttpsServer: HttpsServer | null = null;

  if (httpsAdminApp) {
    httpsAdminApp.listen({ port: ADMIN_HTTPS_PORT, host: HOST }, (err, address) => {
      if (err) {
        httpsAdminApp.log.error(err);
        process.exit(1);
      }

      console.log(`Admin HTTPS listening at ${address} (LAN-only — do not forward this port on your router)`);
      // Grab the underlying https.Server so the renewal loop can rotate the
      // cert in place when LE issues a new one.
      adminHttpsServer = httpsAdminApp.server as unknown as HttpsServer;
    });
  }

  // Start the Let's Encrypt renewal loop. No-op if IDK_LETSENCRYPT_EMAIL is
  // unset (admin opt-out). The loop itself is a no-op when Duck DNS isn't
  // configured, so the boot cost is one DB read + early return.
  const renewalLoop = LETSENCRYPT_EMAIL
    ? startRenewalLoop({
        identityService,
        letsencryptEmail: LETSENCRYPT_EMAIL,
        getAdminHttpsServer: () => adminHttpsServer,
        log: bootLogger as any,
      })
    : null;

  if (!LETSENCRYPT_EMAIL) {
    console.log("Let's Encrypt skipped — set IDK_LETSENCRYPT_EMAIL to enable auto-renewal (Duck DNS required).");
  }

  process.on('SIGTERM', async () => {
    connectivityLoop.stop();
    cardDeliveryLoop.stop();
    renewalLoop?.stop();
    await httpPeerApp.close();

    if (httpsPeerApp) await httpsPeerApp.close();

    if (httpsAdminApp) await httpsAdminApp.close();

    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Failed to start gateway:', err);
  process.exit(1);
});
