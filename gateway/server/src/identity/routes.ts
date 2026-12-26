import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  TRUST_MODES,
  TrustModeError,
  CaStepError,
  type CaOverlap,
  type IdentityService,
  type TrustMode,
} from './service.js';
import type { ConnectivityLoop } from './connectivity-loop.js';
import { broadcastContactCard } from './broadcast-card.js';
import { caFileIdentity, caFileName } from './ca-file-name.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { getCaReplacementStatus, listDevicesOnDuckdns, listDevicesWithoutCa } from './ca-status.js';
import type { NotificationService } from '../notification/service.js';
import { validateWebhookUrl } from '../net/url-safety.js';
import { detectPublicIp } from '../net/public-ip.js';
import { endpointError } from '../crypto/contact-card.js';
import { authenticatePasswordSession } from '../auth/middleware.js';
import { requireInternalCaller } from '../internal-guard.js';

const NOTIFICATION_TEST_SUBJECT = '[idk-net] Test notification';
const NOTIFICATION_TEST_BODY =
  'If you received this email, your idk-net node can deliver notifications.\n\nNo action needed — this is just confirmation that the SMTP config works.';

// Duck DNS hostname is the user-portion only (before .duckdns.org). 1-63 chars,
// lowercase letters/digits/hyphens, no leading/trailing hyphen — matches what
// Duck DNS accepts at signup.
const DUCKDNS_HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Duck DNS tokens are UUIDs. Accept a slightly broader hex+dash shape rather
// than strict UUID format — Duck DNS has rotated formats over the years and
// the validation is just to catch obvious paste mistakes, not to certify the
// token works (the next refresh tick will tell us that).
const DUCKDNS_TOKEN_PATTERN = /^[a-f0-9-]{8,64}$/i;

// Friends refuse a card whose address is on a home network (see endpointError), so the
// node refuses to save such an address. The Settings page shows this text.
const HOME_NETWORK_ADDRESS_ERROR =
  'Friends can not use a home-network address. Use your public IP or a name that points to it.';

/**
 * Register GET /internal/identity on the peer listener: the node's name, for services
 * on the Docker network. The guestbook shows it in its header, also on the road, where
 * the admin door's GET /identity is out of reach.
 *
 * @complexity O(1) per route registration
 */
export async function registerIdentityInternalRoutes(
  app: FastifyInstance,
  identityService: IdentityService,
  allowedInternalCidrs: string[] = [],
): Promise<void> {
  await app.register(async function internalRoutes(app) {
    app.addHook('onRequest', requireInternalCaller(allowedInternalCidrs));

    app.get('/internal/identity', async (_request, reply) => {
      const identity = await identityService.getIdentity();

      if (!identity) {
        return reply.status(503).send({ error: 'The node has no identity yet' });
      }

      return { nickname: identity.nickname };
    });
  });
}

export interface IdentityRouteOptions {
  /** The Let's Encrypt check. Run at once when the trust mode or the Duck DNS name changes. */
  letsEncrypt?: { triggerNow(): Promise<void> };
  /** The host LAN IP from the sidecar, so the page can link to the LAN address. */
  lanIp?: string | null;
  /** The port that the router opens to the public apps door. Default 443. */
  publicAppsOutsidePort?: number;
  /** Signs a new personal-CA certificate for the doors when an address changes. */
  servingCert?: { refresh(): Promise<void> };
  /** Sends the old CA's copy of the new CA on the public door during the overlap, or stops. */
  caOverlap?: { sync(): Promise<void> };
  /** Writes the node's CA, and the next CA, for the apps you add on the Services page. */
  appsCa?: { write(): Promise<void> };
  /** Trusted devices, for the list of who has the new CA during the overlap. */
  trustedDevicesDb?: TrustedDevicesDb;
  /** Finds the node's public IPv4. Tests replace it; the default asks public services. */
  detectPublicIp?: () => Promise<{ ip: string }>;
}

// The overlap for Settings, without the copy itself.
function overlapForOwner(overlap: CaOverlap | null) {
  return overlap && { endsAt: overlap.endsAt, latestEnd: overlap.latestEnd };
}

/**
 * Register identity API routes on the Fastify instance.
 * Provides GET /identity and PUT /identity/nickname with JWT verification.
 * Used by buildApp to mount identity endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerIdentityRoutes(
  app: FastifyInstance,
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  connectivityLoop?: ConnectivityLoop,
  notificationService?: NotificationService,
  options: IdentityRouteOptions = {},
): Promise<void> {
  // Fire-and-log: broadcast doesn't block the admin's HTTP response, but its
  // result lands in the gateway logs for diagnosis.
  const fireBroadcast = () => {
    broadcastContactCard(identityService, trustStoreDb, app.log).catch((err) => {
      app.log.error({ err }, 'broadcast: unexpected error');
    });
  };

  app.addHook('onRequest', async (request, reply) => {
    // Open GETs: /identity (the publicly-shareable contact-card content peers
    // already have — lets the logged-out page show the nickname) and
    // /identity/ca-cert (the personal CA's PUBLIC cert — not secret, meant to be
    // installed on devices, so any LAN device may fetch it).
    const path = request.url.split('?')[0];

    if (
      request.method === 'GET' &&
      (path === '/identity' || path === '/identity/ca-cert' || path === '/identity/ca-cert/next')
    ) {
      return;
    }

    if (!authenticatePasswordSession(app, request)) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/identity', async () => {
    return identityService.getIdentity();
  });

  // Download the personal CA's public certificate to install on a device (one-time,
  // at home). Served as a .crt attachment so browsers/OSes offer the install flow.
  app.get('/identity/ca-cert', async (_request, reply) => {
    const caCertPem = await identityService.getCustomCaCert();

    if (!caCertPem) {
      return reply.status(404).send({ error: 'No personal CA has been generated on this node' });
    }

    return reply
      .header('content-type', 'application/x-pem-file')
      .header('content-disposition', `attachment; filename="${caFileName(await caFileIdentity(identityService))}"`)
      .send(caCertPem);
  });

  // The CA panel in Settings: key type, dates, and why to replace the CA, if at all.
  app.get('/identity/ca', async (_request, reply) => {
    const info = await identityService.getCaInfo();

    if (!info) {
      return reply.status(404).send({ error: 'No personal CA has been generated on this node' });
    }

    return info;
  });

  // Replace the CA, step 1: a new CA to install on each device before the switch. The
  // certificate is public, like the current one, so a phone can fetch it with no login.
  app.get('/identity/ca-cert/next', async (_request, reply) => {
    const caCertPem = await identityService.getNextCaCert();

    if (!caCertPem) {
      return reply.status(404).send({ error: 'No new CA has been prepared on this node' });
    }

    return reply
      .header('content-type', 'application/x-pem-file')
      .header(
        'content-disposition',
        `attachment; filename="${caFileName(await caFileIdentity(identityService), 'new')}"`,
      )
      .send(caCertPem);
  });

  // Null when there is no new CA.
  app.get('/identity/ca/next', async () => {
    return identityService.getNextCaInfo();
  });

  app.delete('/identity/ca/next', async () => {
    await identityService.cancelNextCa();
    await options.appsCa?.write();
    return { ok: true };
  });

  // Replace the CA, step 2: switch. The new CA signs the doors' certificate, friends get the
  // new card, and the public door sends the old CA's copy of the new CA during the overlap.
  app.post('/identity/ca/switch', async (_request, reply) => {
    try {
      const overlap = await identityService.switchToNextCa();
      // The current leaf is signed by the old CA, so this always signs a new one. The card
      // does not carry the personal CA, so friends do not notice.
      await refreshServingCert(reply);
      await options.caOverlap?.sync();
      await options.appsCa?.write();
      return overlapForOwner(overlap);
    } catch (err) {
      if (err instanceof CaStepError) return reply.status(409).send({ error: err.message });

      throw err;
    }
  });

  // Null when there is no overlap.
  app.get('/identity/ca/overlap', async () => {
    return overlapForOwner(await identityService.getCaOverlap());
  });

  // During the overlap: each friend and trusted device, with or without the new CA. Null
  // when there is no overlap.
  app.get('/identity/ca/overlap/status', async () => {
    if (!options.trustedDevicesDb) return null;

    return getCaReplacementStatus({ identityService, trustedDevicesDb: options.trustedDevicesDb });
  });

  app.post('/identity/ca/overlap/extend', async (_request, reply) => {
    try {
      const overlap = await identityService.extendCaOverlap();
      await options.caOverlap?.sync();
      return overlapForOwner(overlap);
    } catch (err) {
      if (err instanceof CaStepError) return reply.status(409).send({ error: err.message });

      throw err;
    }
  });

  // End the overlap at once: the old CA key and its copy are deleted.
  app.delete('/identity/ca/overlap', async () => {
    await identityService.endCaOverlap();
    await options.caOverlap?.sync();
    return { ok: true };
  });

  app.post('/identity/ca/next', async (_request, reply) => {
    try {
      const next = await identityService.prepareNextCa();
      await options.appsCa?.write();
      return next;
    } catch (err) {
      if (err instanceof CaStepError) return reply.status(409).send({ error: err.message });

      throw err;
    }
  });

  app.put('/identity/nickname', async (request, reply) => {
    const { nickname } = request.body as { nickname: string };

    if (!nickname?.trim()) {
      return reply.status(400).send({ error: 'Nickname is required' });
    }

    await identityService.updateNickname(nickname.trim());

    return { ok: true };
  });

  // A saved address may add or drop a name in the doors' personal-CA certificate. Signing
  // takes milliseconds, so the reply waits, and the next connection gets the new one. The
  // reply closes its connection, so the browser's next call meets the new certificate at once.
  const refreshServingCert = async (reply: FastifyReply) => {
    await options.servingCert?.refresh();
    reply.header('connection', 'close');
  };

  app.put('/identity/node-url', async (request, reply) => {
    const { nodeUrl } = request.body as { nodeUrl: string };

    if (!nodeUrl?.trim()) {
      return reply.status(400).send({ error: 'Node URL is required' });
    }

    const trimmed = nodeUrl.trim();

    try {
      const url = new URL(trimmed);

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return reply.status(400).send({ error: 'Node URL must use http or https' });
      }
    } catch {
      return reply.status(400).send({ error: 'Invalid URL' });
    }

    // The same rule that a friend uses to check the card, so a saved address never
    // makes friends refuse the card.
    if (endpointError(trimmed)) {
      return reply.status(400).send({ error: HOME_NETWORK_ADDRESS_ERROR });
    }

    await identityService.updateNodeUrl(trimmed);
    await refreshServingCert(reply);
    fireBroadcast();

    return { ok: true };
  });

  app.get('/identity/duckdns', async () => {
    // Status only — never expose the token over HTTP. Saved config existence
    // is inferable from `hostname` being non-null.
    return identityService.getDuckdnsStatus();
  });

  // Apply a change to the trust mode or the Duck DNS name with no restart. Getting a new
  // certificate takes a minute or two, so the reply does not wait for it.
  const applyTrustMode = () => {
    options.letsEncrypt?.triggerNow().catch((err) => {
      app.log.error({ err }, 'letsencrypt: check after a Settings change failed');
    });
  };

  app.get('/identity/letsencrypt', async () => {
    // Status only: the trust mode, whether a certificate is stored, when it runs out, and
    // what went wrong on the last attempt. The LAN IP lets the page link to the LAN address.
    // In the easy mode, the devices without the personal CA go in the warning before you leave.
    const status = await identityService.getLetsEncryptStatus();
    const trustMode = await identityService.getTrustMode();
    const devicesWithoutCa =
      trustMode === 'easy' && options.trustedDevicesDb
        ? await listDevicesWithoutCa({ identityService, trustedDevicesDb: options.trustedDevicesDb })
        : [];
    // In either mode, the devices that need a new address after you disconnect Duck DNS.
    const devicesOnDuckdns = options.trustedDevicesDb
      ? await listDevicesOnDuckdns({ trustedDevicesDb: options.trustedDevicesDb })
      : [];

    return {
      trustMode,
      lanIp: options.lanIp ?? null,
      publicAppsPort: options.publicAppsOutsidePort ?? 443,
      ...status,
      devicesWithoutCa,
      devicesOnDuckdns,
    };
  });

  app.put('/identity/trust-mode', async (request, reply) => {
    const { mode } = (request.body ?? {}) as { mode?: string };

    if (!TRUST_MODES.includes(mode as TrustMode)) {
      return reply.status(400).send({ error: 'The trust mode must be easy or private' });
    }

    try {
      await identityService.setTrustMode(mode as TrustMode);
    } catch (err) {
      if (err instanceof TrustModeError) {
        return reply.status(400).send({ error: err.message });
      }

      throw err;
    }

    applyTrustMode();
    return { trustMode: mode };
  });

  app.put('/identity/duckdns', async (request, reply) => {
    const { hostname, adminHostname, token } = request.body as {
      hostname?: string;
      adminHostname?: string | null;
      token?: string;
    };

    // With Duck DNS already set up, an empty token keeps the stored one, so the owner can
    // change a name without pasting the token again.
    const trimmedToken = token?.trim() || (await identityService.getDuckdnsConfig())?.token;

    if (!hostname?.trim() || !trimmedToken) {
      return reply.status(400).send({ error: 'Both hostname and token are required' });
    }

    const trimmedHostname = hostname.trim().toLowerCase();

    if (!DUCKDNS_HOSTNAME_PATTERN.test(trimmedHostname)) {
      return reply.status(400).send({
        error: 'Hostname must be 1-63 chars of lowercase letters, digits, or hyphens (no leading/trailing hyphen)',
      });
    }

    if (!DUCKDNS_TOKEN_PATTERN.test(trimmedToken)) {
      return reply.status(400).send({ error: 'Token looks malformed (expected hex/dash characters)' });
    }

    // The admin name is optional. It points at the LAN address, so it must differ from the
    // name that points at the public IP.
    const trimmedAdmin = adminHostname?.trim().toLowerCase() || null;

    if (trimmedAdmin && !DUCKDNS_HOSTNAME_PATTERN.test(trimmedAdmin)) {
      return reply.status(400).send({
        error: 'Admin name must be 1-63 chars of lowercase letters, digits, or hyphens (no leading/trailing hyphen)',
      });
    }

    if (trimmedAdmin === trimmedHostname) {
      return reply.status(400).send({ error: 'The admin name must differ from the Duck DNS hostname' });
    }

    await identityService.setDuckdnsConfig({
      hostname: trimmedHostname,
      adminHostname: trimmedAdmin,
      token: trimmedToken,
    });

    // Kick off an immediate refresh so the admin sees fast feedback rather than
    // waiting up to 5 minutes for the next scheduled tick.
    if (connectivityLoop) {
      await connectivityLoop.triggerNow();
    }

    await refreshServingCert(reply);
    // Endpoint switched to the Duck DNS-derived URL — tell trusted peers.
    fireBroadcast();
    // In the easy mode, a new name needs a new certificate.
    applyTrustMode();

    return identityService.getDuckdnsStatus();
  });

  app.delete('/identity/duckdns', async (_request, reply) => {
    // Also puts the node back in the private mode, because the easy mode needs Duck DNS.
    await identityService.clearDuckdnsConfig();
    // Drop the Duck DNS names from the doors' certificate at once.
    await refreshServingCert(reply);
    fireBroadcast();
    applyTrustMode();
    return { ok: true };
  });

  app.post('/identity/duckdns/check', async (_request, reply) => {
    const config = await identityService.getDuckdnsConfig();

    if (!config) {
      return reply.status(400).send({ error: 'Duck DNS is not configured' });
    }

    if (connectivityLoop) {
      await connectivityLoop.triggerNow();
    }

    return identityService.getDuckdnsStatus();
  });

  app.get('/identity/connectivity', async () => {
    return identityService.getConnectivityState();
  });

  // The Detect button in Settings. The node asks for its own address, because the
  // browser's address can differ: a phone may go out through iCloud Private Relay or a VPN.
  // It changes nothing; the owner saves the address.
  app.post('/identity/public-ip/detect', async (request, reply) => {
    try {
      const { ip } = await (options.detectPublicIp ?? detectPublicIp)();
      return { ip };
    } catch (err) {
      request.log.warn({ err }, 'public-ip detect failed');
      return reply.status(502).send({ error: 'Your node could not find its public address' });
    }
  });

  app.post('/identity/connectivity/check', async () => {
    if (connectivityLoop) {
      await connectivityLoop.triggerNow();
    }

    return identityService.getConnectivityState();
  });

  // Notification provider (SMTP) — admin-managed.
  app.get('/identity/notifications', async (_request, reply) => {
    if (!notificationService) {
      return reply.status(503).send({ error: 'Notifications not available' });
    }

    return (await notificationService.getConfig()) ?? null;
  });

  app.put('/identity/notifications', async (request, reply) => {
    if (!notificationService) {
      return reply.status(503).send({ error: 'Notifications not available' });
    }

    const body = request.body as {
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUsername?: string;
      smtpPassword?: string;
      smtpFrom?: string;
      notifyEmailTo?: string;
    };

    if (
      !body.smtpHost?.trim() ||
      typeof body.smtpPort !== 'number' ||
      !body.smtpUsername?.trim() ||
      !body.smtpFrom?.trim() ||
      !body.notifyEmailTo?.trim()
    ) {
      return reply
        .status(400)
        .send({ error: 'smtpHost, smtpPort, smtpUsername, smtpFrom, notifyEmailTo are required' });
    }

    if (body.smtpPort < 1 || body.smtpPort > 65535) {
      return reply.status(400).send({ error: 'smtpPort must be between 1 and 65535' });
    }

    try {
      await notificationService.setConfig({
        smtpHost: body.smtpHost.trim(),
        smtpPort: body.smtpPort,
        // Default to true (TLS on) when omitted — most providers require it on 587/465.
        smtpSecure: body.smtpSecure ?? true,
        smtpUsername: body.smtpUsername.trim(),
        smtpPassword: body.smtpPassword,
        smtpFrom: body.smtpFrom.trim(),
        notifyEmailTo: body.notifyEmailTo.trim(),
      });
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message });
    }

    return (await notificationService.getConfig()) ?? null;
  });

  app.delete('/identity/notifications', async (_request, reply) => {
    if (!notificationService) {
      return reply.status(503).send({ error: 'Notifications not available' });
    }

    await notificationService.clearConfig();
    return { ok: true };
  });

  app.get('/identity/webhook', async () => {
    return identityService.getWebhookState();
  });

  app.put('/identity/webhook', async (request, reply) => {
    const { url } = (request.body ?? {}) as { url?: string };

    if (!url?.trim()) {
      return reply.status(400).send({ error: 'Webhook URL is required' });
    }

    const validation = validateWebhookUrl(url.trim());

    if (!validation.ok) {
      return reply.status(400).send({ error: validation.reason });
    }

    await identityService.setWebhookUrl(validation.url.toString());

    return identityService.getWebhookState();
  });

  app.delete('/identity/webhook', async () => {
    await identityService.clearWebhookConfig();
    return { ok: true };
  });

  app.post('/identity/webhook/test', async (_request, reply) => {
    const result = await identityService.testWebhook();

    if (!result.ok && result.error === 'Webhook URL is not configured') {
      return reply.status(400).send({ ok: false, error: result.error });
    }

    if (!result.ok) {
      return reply.status(502).send({ ok: false, error: result.error ?? 'Test send failed' });
    }

    // Return updated state so the UI's "Last fired / Last error" panel updates
    // immediately after the test.
    return identityService.getWebhookState();
  });

  app.post('/identity/notifications/test', async (_request, reply) => {
    if (!notificationService) {
      return reply.status(503).send({ error: 'Notifications not available' });
    }

    const result = await notificationService.sendEmail({
      subject: NOTIFICATION_TEST_SUBJECT,
      text: NOTIFICATION_TEST_BODY,
    });

    if (!result.ok) {
      return reply.status(502).send({ ok: false, error: result.error ?? 'Send failed' });
    }

    return { ok: true };
  });
}
