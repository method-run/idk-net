import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server as HttpsServer } from 'node:https';
import { buildPeerApp, buildAdminApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { createIdentityDb } from './db/identity-db.js';
import { createNotificationDb } from './db/notification-db.js';
import { createTrustStoreDb } from './db/trust-store-db.js';
import { createTrustedDevicesDb } from './db/trusted-devices-db.js';
import { createEnrollCodesDb } from './db/enroll-codes-db.js';
import type { AppsNetwork } from './services/routes.js';
import { createServicesDb } from './db/services-db.js';
import { createIdentityService } from './identity/service.js';
import { fetchSidecarLanIp, firstPrivateIpv4 } from './net/sidecar-lan-ip.js';
import { createNotificationService } from './notification/service.js';
import { runMigrations } from './db/migrate.js';
import { computeHashDomain } from './crypto/hash-domain.js';
import { primaryEndpoint } from './crypto/contact-card.js';
import { startConnectivityLoop } from './identity/connectivity-loop.js';
import { startCardDeliveryLoop, broadcastContactCard } from './identity/broadcast-card.js';
import { loadOrCreateSecrets, isDevEnvironment, assertDbPasswordNotDefault } from './secrets.js';
import { createDoorCertificates, type LetsEncryptDoorCert } from './tls/door-certs.js';
import { buildEgressDoor } from './proxy/egress-door.js';
import { buildPublicAppsDoor } from './proxy/public-apps-door.js';
import { createAdminOriginReader } from './identity/admin-page.js';
import { inboundCallLimits } from './proxy/call-limits.js';
import { createAppsCaFile } from './tls/apps-ca-file.js';
import { createCaOverlapSync } from './tls/ca-overlap.js';
import { remindAboutCaOverlap } from './identity/ca-reminder.js';
import { getCaReplacementStatus } from './identity/ca-status.js';
import { MESSENGER_FRIEND_REFUSED_PATHS } from './services/friend-access.js';
import { applyLetsEncryptCertificates, startRenewalLoop } from './tls/renewal.js';
import { createServingCertRefresher } from './tls/serving-cert-refresh.js';
import { createOwnerTunnelDb } from './db/owner-tunnel-db.js';
import { createOwnerTunnelService } from './owner-tunnel/service.js';
import { nodeTunnelAddress } from './owner-tunnel/config.js';
import { createTunnelDeviceIdentifier } from './auth/tunnel-access.js';
import { createTunnelFileStore } from './owner-tunnel/config-files.js';
import {
  gatewayNetworks,
  isTunnelInterfaceUp,
  readOwnerTunnelSettings,
  readTunnelEndpoint,
  removeTunnelConfig,
} from './owner-tunnel/settings.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const HTTPS_PORT = parseInt(process.env.GATEWAY_HTTPS_PORT || '8443', 10);
// Admin listener is structurally separate so it can be exposed on a port that
// the admin doesn't forward to the public internet (LAN-only by deploy config,
// not by IP-based gating). Default 8444; admin reaches it via the LAN.
const ADMIN_HTTPS_PORT = parseInt(process.env.GATEWAY_ADMIN_HTTPS_PORT || '8444', 10);
// The public apps door: your apps' public names in the easy mode, for your own devices only.
// The router sends the internet's port 443 here. It answers nothing in the private mode.
const PUBLIC_APPS_HTTPS_PORT = parseInt(process.env.GATEWAY_PUBLIC_APPS_HTTPS_PORT || '8446', 10);
// The port that the router opens to the public apps door on the internet. Usually 443. Another
// port when another server at home already has 443. Links to your apps name it.
const parsedOutsidePort = parseInt(process.env.IDK_PUBLIC_APPS_OUTSIDE_PORT || '', 10);
const PUBLIC_APPS_OUTSIDE_PORT =
  Number.isInteger(parsedOutsidePort) && parsedOutsidePort > 0 && parsedOutsidePort < 65536 ? parsedOutsidePort : 443;
// Your contact email for the Let's Encrypt account. Leave it unset and the
// admin door keeps the certificate from your personal CA. Your devices trust
// that after a one-time install, so everything still works.
// Disable HTTPS by setting to literal 'false'. Default behavior: HTTPS enabled if a TLS cert is present.
const HTTPS_ENABLED = process.env.GATEWAY_HTTPS_ENABLED !== 'false';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
// jsQR's browser build, for the trust page's QR scanner on the public apps door. The image
// copies it next to the client; in development it comes from the client's packages.
const JSQR_FILE = process.env.IDK_JSQR_FILE || join(__dirname, '../../client/node_modules/jsqr/dist/jsQR.js');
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

// Apps call friends' apps at https://<svc>.<friendhash>.idknet/, with no port.
const EGRESS_DOOR_PORT = 443;

/**
 * The addresses Docker gives apps: the top half of the gateway's /24 on the apps network.
 * docker-compose.yml sets this range (ip_range), and compose.test.ts pins it.
 *
 * @complexity O(1)
 */
function appRangeOf(gatewayIp: string): { address: string; prefix: number } {
  return { address: `${gatewayIp.split('.').slice(0, 3).join('.')}.128`, prefix: 25 };
}

// Apps write their links with no port, so apps by name need the standard https port.
const DEFAULT_APPS_HTTPS_PORT = 443;

/**
 * The port on the computer that goes to the admin door for apps by name, and for the admin
 * name at home (docker-compose.yml). Usually 443.
 *
 * @complexity O(1)
 */
function readAppsHttpsPort(env: NodeJS.ProcessEnv): number {
  const parsedPort = parseInt(env.IDK_APPS_HTTPS_PORT ?? '', 10);

  return Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_APPS_HTTPS_PORT;
}

// Read once at boot.
const APPS_HTTPS_PORT = readAppsHttpsPort(process.env);

/**
 * The network that app containers share with the gateway, from the compose file. Without
 * it, the Services page can not add an app such as GoToSocial.
 *
 * @complexity O(1)
 */
function readAppsNetwork(env: NodeJS.ProcessEnv): AppsNetwork | undefined {
  const network = env.IDK_APPS_NETWORK;
  const gatewayIp = env.IDK_APPS_GATEWAY_IP;
  const dnsIp = env.IDK_APPS_DNS_IP;
  const httpsPort = readAppsHttpsPort(env);

  const missing = Object.entries({ IDK_APPS_NETWORK: network, IDK_APPS_GATEWAY_IP: gatewayIp, IDK_APPS_DNS_IP: dnsIp })
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length === 0) return { network: network!, gatewayIp: gatewayIp!, dnsIp: dnsIp!, httpsPort };

  console.warn(`The Services page can not add apps: set ${missing.join(', ')} (see docker-compose.yml).`);
  return undefined;
}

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
  const configuredLanIp = firstPrivateIpv4(envCertSans);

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
    certExtraSans: envCertSans,
    warn: (message) => console.warn('[tls]', message),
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
  await identityService.ensureServingCert({ lanIp: sidecarLanIp });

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

  // Both doors send the personal-CA certificate by default. In the easy trust mode, a
  // caller that asks for the Duck DNS name gets the stored Let's Encrypt certificate
  // instead, so a browser that never installed your CA trusts the door. Friends' nodes
  // ask for <hash>.idknet, and get the node leaf, which chains to the node CA they pin.
  const doorCerts = tls ? createDoorCertificates({ cert: tls.certPem, key: tls.keyPem }) : null;
  const nodeTls = await identityService.getNodeTls();

  if (doorCerts && nodeTls) {
    doorCerts.setNodeLeaf({ servername: nodeTls.servername, cert: nodeTls.certPem, key: nodeTls.keyPem });
  }

  // In the easy mode, the doors send the stored Let's Encrypt certificates: one for the
  // Duck DNS names, and the wildcard for your apps' public names. The same step runs at each
  // renewal trigger. A stored certificate that can not be read is logged and left off.
  const letsEncryptConfig = doorCerts
    ? {
        identityService,
        setLetsEncryptCert: (cert: LetsEncryptDoorCert | null) => doorCerts.setLetsEncrypt(cert),
        setLetsEncryptWildcard: (cert: LetsEncryptDoorCert | null) => doorCerts.setLetsEncryptWildcard(cert),
        notificationService,
        log: bootLogger as any,
      }
    : null;

  if (letsEncryptConfig) await applyLetsEncryptCertificates(letsEncryptConfig);

  // The admin name follows the LAN address, so each check asks the sidecar again. Without
  // a sidecar, the node uses the LAN address the owner put in IDK_CERT_EXTRA_SANS.
  const sidecarUrl = process.env.IDK_SIDECAR_URL;
  const getSidecarLanIp = sidecarUrl ? () => fetchSidecarLanIp(sidecarUrl) : undefined;
  const getLanIp = async () => (await getSidecarLanIp?.()) ?? configuredLanIp;

  // After each connectivity check, and when Settings change an address, sign a new
  // personal-CA certificate if one is due and give it to both doors, with no restart.
  const servingCert = doorCerts
    ? createServingCertRefresher({
        identityService,
        getSidecarLanIp,
        initialSidecarLanIp: sidecarLanIp,
        setDoorDefault: (cert) => doorCerts.setDefault(cert),
        // The contact card carries the leaf's fingerprint for older friends' nodes.
        onResigned: () => {
          broadcastContactCard(identityService, trustStoreDb, bootLogger as any).catch((err) => {
            bootLogger.error({ err }, 'tls: sending the card after a new certificate failed');
          });
        },
        log: bootLogger as any,
      })
    : null;
  // After a switch to a new CA, the public door sends the old CA's copy of it until the
  // overlap ends. Each check also ends an overlap whose date has passed.
  const caOverlap = doorCerts
    ? createCaOverlapSync({
        identityService,
        setOverlapChain: (pem) => doorCerts.setOverlapChain(pem),
        log: bootLogger as any,
      })
    : null;
  await caOverlap?.sync();
  // The node's CA for the apps you add on the Services page, on a volume they mount.
  const appsCa = process.env.IDK_APPS_CA_DIR
    ? createAppsCaFile({ dir: process.env.IDK_APPS_CA_DIR, identityService, log: bootLogger as any })
    : null;
  await appsCa?.write();
  const connectivityLoop = startConnectivityLoop(identityService, trustStoreDb, bootLogger as any, {
    notificationService,
    getLanIp,
    afterCheck: async () => {
      await servingCert?.refresh();
      await caOverlap?.sync();
      await appsCa?.write();
      await remindAboutCaOverlap({
        identityService,
        notificationService,
        getStatus: () => getCaReplacementStatus({ identityService, trustedDevicesDb }),
        log: bootLogger as any,
      });
    },
  });
  const cardDeliveryLoop = startCardDeliveryLoop({ identityService, trustStoreDb, log: bootLogger as any });

  // The services table is the list of services your node offers. The guestbook and the
  // messenger rows are added on the first boot that knows them. ensureSeed keeps a row
  // that exists, so a later change to GUESTBOOK_URL or MESSENGER_URL counts only after
  // the owner edits the row. The routes are built from the enabled rows here, so a change
  // in the table takes effect at the next restart. Both apps call friends' apps, so their
  // egress is `peers`.
  const servicesDb = createServicesDb(db);
  const appsNetwork = readAppsNetwork(process.env);
  await servicesDb.ensureSeed({
    name: 'guestbook',
    tier: 'first-party',
    upstreamUrl: process.env.GUESTBOOK_URL || 'http://localhost:3001',
    exposure: 'path',
    egress: 'peers',
    // The guestbook checks the owner on its own pages, and friends post to /entries.
    friendRefusedPaths: [],
  });
  // Friends' messengers deliver to `messenger.<hash>.idknet` through the inbound router.
  await servicesDb.ensureSeed({
    name: 'messenger',
    tier: 'first-party',
    upstreamUrl: process.env.MESSENGER_URL || 'http://localhost:3002',
    exposure: 'path',
    egress: 'peers',
    friendRefusedPaths: [...MESSENGER_FRIEND_REFUSED_PATHS],
  });
  // A `host` service is reached by name: by your devices on the admin door, and by friends'
  // nodes on the friends' door when it has egress `peers`. Both doors read the table on
  // each request, so a `host` service is not in the path map.
  const serviceMap = Object.fromEntries(
    (await servicesDb.listEnabled()).filter((s) => s.exposure !== 'host').map((s) => [s.name, s.upstreamUrl]),
  );
  // One set of inbound limits for both friends' doors (HTTP and HTTPS), so a friend can
  // not use each door's share.
  const peerOptions = {
    inboundLimits: inboundCallLimits(),
    identityService,
    trustStoreDb,
    trustedDevicesDb,
    servicesDb,
    ownHashDomain,
    serviceMap,
    allowedInternalCidrs: INTERNAL_CIDRS,
    jwtSecret: JWT_SECRET,
  };
  // The Let's Encrypt check runs at boot, once a day, and at once when Settings change the
  // trust mode or the Duck DNS name. In the private mode it only keeps Let's Encrypt off.
  // Each check gets the certificate for the Duck DNS names, then the wildcard for the apps.
  const renewalLoop = letsEncryptConfig ? startRenewalLoop(letsEncryptConfig) : null;

  // The WireGuard tunnel for your devices. The gateway keeps the device list and writes
  // the config; the wireguard container, in this network namespace, applies it.
  const tunnelSettings = readOwnerTunnelSettings(
    process.env,
    (message) => console.warn('[tunnel]', message),
    gatewayNetworks(),
  );
  const ownerTunnelDb = createOwnerTunnelDb(db);
  const ownerTunnel = tunnelSettings
    ? createOwnerTunnelService({
        db: ownerTunnelDb,
        encryptionSecret: ENCRYPTION_SECRET,
        files: createTunnelFileStore(tunnelSettings.configDir, tunnelSettings.stateDir),
        subnetBase: tunnelSettings.subnetBase,
        publicPort: tunnelSettings.publicPort,
        ownHashDomain,
        getEndpoint: () => readTunnelEndpoint(identityService),
        isTunnelUp: isTunnelInterfaceUp,
        log: { error: (message) => console.error('[tunnel]', message) },
      })
    : null;

  // The node works without the tunnel, so a failed start is only logged. A failed write
  // takes the tunnel down, and status() tries the write again. With the tunnel off, an
  // old config must not stay on the volume, so the node removes it.
  if (ownerTunnel) {
    await ownerTunnel.start().catch(() => {});
  } else {
    await removeTunnelConfig(process.env).catch((err: Error) =>
      console.error('[tunnel] could not remove the old config:', err.message),
    );
  }

  // A request from an active device's tunnel address counts as that device.
  const identifyTunnelDevice = tunnelSettings
    ? createTunnelDeviceIdentifier({
        nodeAddress: nodeTunnelAddress(tunnelSettings.subnetBase),
        subnetBase: tunnelSettings.subnetBase,
        findActiveByAddress: (address) => ownerTunnelDb.findActiveByAddress(address),
        warn: (message) => console.warn('[tunnel]', message),
      })
    : undefined;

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
    ownHashDomain: ownHashDomain || undefined,
    apps: appsNetwork,
    connectivityLoop,
    notificationService,
    letsEncrypt: renewalLoop ?? undefined,
    servingCert: servingCert ?? undefined,
    caOverlap: caOverlap ?? undefined,
    appsCa: appsCa ?? undefined,
    lanIp: sidecarLanIp ?? configuredLanIp,
    publicAppsOutsidePort: PUBLIC_APPS_OUTSIDE_PORT,
    ownerTunnel: ownerTunnel ?? undefined,
    identifyTunnelDevice,
  };

  const httpPeerApp = buildPeerApp(peerOptions);
  const httpsPeerApp = doorCerts ? buildPeerApp({ ...peerOptions, https: doorCerts.httpsOptions('public') }) : null;
  const httpsAdminApp = doorCerts ? buildAdminApp({ ...adminOptions, https: doorCerts.httpsOptions('admin') }) : null;
  const publicAppsDoor = doorCerts
    ? buildPublicAppsDoor({
        servicesDb,
        trustedDevicesDb,
        enrollCodesDb,
        getPublicAppDomain: () => identityService.getPublicAppDomain(),
        jwtSecret: JWT_SECRET,
        jsqrFile: JSQR_FILE,
        outsidePort: PUBLIC_APPS_OUTSIDE_PORT,
        https: doorCerts.httpsOptions('apps'),
        roadScreen: {
          staticDir: STATIC_DIR,
          identityService,
          trustStoreDb,
          // The road screen links to the admin page at the admin name, which works only at home.
          getAdminOrigin: createAdminOriginReader(identityService, APPS_HTTPS_PORT),
        },
      })
    : null;

  // So a new personal-CA certificate reaches both running doors. Fastify types its server
  // as plain HTTP, but these doors are HTTPS servers.
  if (doorCerts && httpsPeerApp) doorCerts.attach(httpsPeerApp.server as unknown as HttpsServer, 'public');
  if (doorCerts && httpsAdminApp) doorCerts.attach(httpsAdminApp.server as unknown as HttpsServer, 'admin');
  if (doorCerts && publicAppsDoor) doorCerts.attach(publicAppsDoor.server as unknown as HttpsServer, 'apps');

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

  // The one way out for apps: on the gateway's apps address only, never on the computer.
  const egressDoor = appsNetwork
    ? buildEgressDoor({
        ownHashDomain,
        identityService,
        trustStoreDb,
        servicesDb,
        appRange: appRangeOf(appsNetwork.gatewayIp),
      })
    : null;

  if (egressDoor && appsNetwork) {
    egressDoor.listen(EGRESS_DOOR_PORT, appsNetwork.gatewayIp).then(
      (address) => console.log(`Egress door for apps listening at ${address}`),
      // The node still works without it; only apps can not reach friends.
      (err: Error) =>
        console.error(
          `Egress door for apps did not start at ${appsNetwork.gatewayIp}:${EGRESS_DOOR_PORT}: ${err.message}`,
        ),
    );
  }

  if (httpsAdminApp) {
    httpsAdminApp.listen({ port: ADMIN_HTTPS_PORT, host: HOST }, (err, address) => {
      if (err) {
        httpsAdminApp.log.error(err);
        process.exit(1);
      }

      console.log(`Admin HTTPS listening at ${address} (LAN-only — do not forward this port on your router)`);
    });
  }

  if (publicAppsDoor) {
    publicAppsDoor.listen({ port: PUBLIC_APPS_HTTPS_PORT, host: HOST }, (err, address) => {
      if (err) {
        publicAppsDoor.log.error(err);
        process.exit(1);
      }

      console.log(`Public apps door listening at ${address} (answers only in the easy mode)`);
    });
  }

  process.on('SIGTERM', async () => {
    connectivityLoop.stop();
    cardDeliveryLoop.stop();
    renewalLoop?.stop();
    await httpPeerApp.close();

    if (httpsPeerApp) await httpsPeerApp.close();

    if (httpsAdminApp) await httpsAdminApp.close();

    if (publicAppsDoor) await publicAppsDoor.close();

    if (egressDoor) await egressDoor.close();

    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Failed to start gateway:', err);
  process.exit(1);
});
