// GoToSocial on the Services page: its names, its setup values, and its routes. The one
// place that knows how the shipped compose file names things, so the setup page builds
// its commands only from what this module returns.
import type { FastifyInstance } from 'fastify';
import { ServiceNameTakenError, type NewService, type ServicesDb } from '../../db/services-db.js';
import { HOST_LABEL_PATTERN, NAME_MAX_LENGTH, NAME_PATTERN, RESERVED_NAMES } from '../names.js';

/** The `app` value of a GoToSocial row, and of its web client's row. */
export const GOTOSOCIAL_APP = 'gotosocial';
export const PHANPY_APP = 'phanpy';

// The web client's service name is `<name>-web`, which must still fit NAME_MAX_LENGTH.
const WEB_CLIENT_SUFFIX = '-web';
const GOTOSOCIAL_NAME_MAX = NAME_MAX_LENGTH - WEB_CLIENT_SUFFIX.length;

// The network alias prefix in the shipped compose file. Every app shares the apps
// network, so the prefix keeps an app's name apart from the node's own containers
// (`gateway`, `dns`) and from the compose service names (`gotosocial`, `web`).
const ALIAS_PREFIX = 'app-';

// The ports that the shipped compose file uses on the apps network.
const GOTOSOCIAL_PORT = 8080;
const PHANPY_PORT = 8080;

// The shipped compose file, relative to the idk-net folder, and its GoToSocial service.
const COMPOSE_FILE = 'services/gotosocial/docker-compose.yml';
const COMPOSE_SERVICE = 'gotosocial';

/** The network that app containers share with the gateway. */
export interface AppsNetwork {
  /** The Docker network's name, such as `idk-apps`. */
  network: string;
  /** The gateway's address on that network. Apps trust it as their only proxy. */
  gatewayIp: string;
  /** The DNS container's address on that network. It answers `.idknet` names only. */
  dnsIp: string;
  /** The port on the node's computer for apps by name. Apps need 443. */
  httpsPort: number;
}

/** What the setup pages need from the node to build your commands. */
export interface ServicesSetupContext {
  /** The node's own hash. Without it, no `host` service can be added. */
  ownHashDomain?: string;
  /** The node's home address, for the hosts command. */
  lanIp: string | null;
  /** The port that the router opens to the public apps door. Default 443. */
  publicAppsOutsidePort?: number;
  apps?: AppsNetwork;
  /**
   * The name your apps' public names go under in the easy mode, such as
   * `alice.duckdns.org`, or null. A `host` app you add in the easy mode keeps
   * `<name>.<this name>` as its public name.
   */
  getPublicAppDomain?: () => Promise<string | null>;
}

/** Everything the setup page shows for one GoToSocial app. */
export interface GoToSocialDescription {
  service: string;
  webService: string;
  /** The app's permanent name, such as `social.5cfb2ca8.idknet`. */
  appHost: string;
  webHost: string;
  appUpstream: string;
  webUpstream: string;
  /**
   * The Docker Compose project: `<apps network>-<service>`. The app's volumes carry this
   * name, so a later installer must use the same one to keep the app's data.
   */
  project: string;
  /** The GoToSocial container, for the account command. */
  container: string;
  composeFile: string;
  composeService: string;
  appsNetwork: string;
  gatewayIp: string;
  /** The app looks up names here: `.idknet` only. */
  dnsIp: string;
  appsPort: number;
  lanIp: string | null;
}

/**
 * Check the service name for a new GoToSocial app, and return the message to show, or null.
 * The web client takes `<name>-web`, so both names must be valid.
 *
 * @complexity O(1)
 */
function _validateName(name: string): string | null {
  if (!NAME_PATTERN.test(name) || !HOST_LABEL_PATTERN.test(name)) {
    return 'Use lowercase letters, digits, and hyphens. Start with a letter, and do not end with a hyphen.';
  }

  if (name.length > GOTOSOCIAL_NAME_MAX) {
    return `Use ${GOTOSOCIAL_NAME_MAX} characters or fewer.`;
  }

  if (RESERVED_NAMES.has(name) || RESERVED_NAMES.has(`${name}${WEB_CLIENT_SUFFIX}`)) {
    return `The name '${name}' is reserved by the node.`;
  }

  return null;
}

/**
 * The names, addresses, and compose values for one GoToSocial app. The shipped compose
 * file uses the same aliases, so keep the two in step.
 *
 * @complexity O(1)
 */
export function describeGoToSocial(
  service: string,
  context: { ownHashDomain: string; lanIp: string | null; apps: AppsNetwork },
): GoToSocialDescription {
  const webService = `${service}${WEB_CLIENT_SUFFIX}`;
  const project = `${context.apps.network}-${service}`;

  return {
    service,
    webService,
    appHost: `${service}.${context.ownHashDomain}.idknet`,
    webHost: `${webService}.${context.ownHashDomain}.idknet`,
    appUpstream: `http://${ALIAS_PREFIX}${service}:${GOTOSOCIAL_PORT}`,
    webUpstream: `http://${ALIAS_PREFIX}${webService}:${PHANPY_PORT}`,
    project,
    container: `${project}-${COMPOSE_SERVICE}-1`,
    composeFile: COMPOSE_FILE,
    composeService: COMPOSE_SERVICE,
    appsNetwork: context.apps.network,
    gatewayIp: context.apps.gatewayIp,
    dnsIp: context.apps.dnsIp,
    appsPort: context.apps.httpsPort,
    lanIp: context.lanIp,
  };
}

/**
 * The two rows for one GoToSocial app: the app and its web client, both reached by name.
 *
 * @complexity O(1)
 */
function _rows(description: GoToSocialDescription): NewService[] {
  const common = { tier: 'managed', exposure: 'host', egress: 'none' } as const;

  return [
    // The app calls friends' apps through the egress door. Its web client calls no one.
    {
      ...common,
      name: description.service,
      upstreamUrl: description.appUpstream,
      app: GOTOSOCIAL_APP,
      egress: 'peers',
    },
    {
      ...common,
      name: description.webService,
      upstreamUrl: description.webUpstream,
      app: PHANPY_APP,
      partOf: description.service,
    },
  ];
}

/**
 * Register the GoToSocial routes under /services/apps/gotosocial: add an app, describe
 * one for its setup page, and remove one. The caller registers them behind the
 * password session. You start and stop the containers with the commands the page shows.
 *
 * @complexity O(1) per route registration
 */
export function registerGoToSocialRoutes(
  app: FastifyInstance,
  servicesDb: ServicesDb,
  setup: ServicesSetupContext,
): void {
  const context = () =>
    setup.ownHashDomain && setup.apps
      ? { ownHashDomain: setup.ownHashDomain, lanIp: setup.lanIp, apps: setup.apps }
      : null;

  // The GoToSocial row with this name, or null.
  const findApp = async (name: string) => {
    const row = await servicesDb.getByName(name);

    return row && row.app === GOTOSOCIAL_APP ? row : null;
  };

  app.post('/services/apps/gotosocial', async (request, reply) => {
    const ctx = context();

    if (!ctx) {
      return reply.status(503).send({ error: 'This node has no apps network. Update the node, then try again.' });
    }

    const b = (request.body ?? {}) as Record<string, unknown>;
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const nameError = _validateName(name);

    if (nameError) {
      return reply.status(400).send({ error: nameError });
    }

    const description = describeGoToSocial(name, ctx);

    try {
      await servicesDb.createMany(_rows(description));
    } catch (err) {
      if (!(err instanceof ServiceNameTakenError)) throw err;

      return reply
        .status(409)
        .send({ error: `The name '${name}' or '${description.webService}' is taken. Pick another name.` });
    }

    return reply.status(201).send(description);
  });

  app.get('/services/apps/gotosocial/:name', async (request, reply) => {
    const { name } = request.params as { name: string };
    const ctx = context();

    if (!(await findApp(name))) {
      return reply.status(404).send({ error: `No GoToSocial app named '${name}'.` });
    }

    if (!ctx) {
      return reply.status(503).send({ error: 'This node has no apps network. Update the node, then try again.' });
    }

    return describeGoToSocial(name, ctx);
  });

  // Removes the app and its web client together. The containers and the app's data stay
  // in Docker until you remove them with the command that the setup page shows.
  app.delete('/services/apps/gotosocial/:name', async (request, reply) => {
    const { name } = request.params as { name: string };

    if (!(await findApp(name))) {
      return reply.status(404).send({ error: `No GoToSocial app named '${name}'.` });
    }

    await servicesDb.removeMany([name, `${name}${WEB_CLIENT_SUFFIX}`]);
    return { ok: true };
  });
}

// Implementation details exposed for unit testing
export const _test = { validateName: _validateName, rows: _rows, GOTOSOCIAL_NAME_MAX };
