// The commands that the GoToSocial setup page shows you to copy. They are built only
// from the values the node sends (GET /services/apps/gotosocial/:name) and from your
// user name, and every value is checked first, so a command can not carry other code.

/** What the node tells the add page and the Services page, from GET /services/setup-info. */
export interface SetupInfo {
  hashDomain: string | null;
  lanIp: string | null;
  appsNetwork: string | null;
  gatewayIp: string | null;
  /** The port for apps by name on this node. Apps need 443; a second test node uses another. */
  appsPort: number | null;
}

/** One GoToSocial app, as the node describes it. */
export interface GoToSocialDescription {
  service: string;
  webService: string;
  appHost: string;
  webHost: string;
  project: string;
  container: string;
  composeFile: string;
  composeService: string;
  appsNetwork: string;
  gatewayIp: string;
  appsPort: number;
  lanIp: string | null;
}

/** A service name in a URL: a DNS label of 31 characters or fewer. */
export const SERVICE_NAME_PATTERN = /^[a-z]([a-z0-9-]{0,29}[a-z0-9])?$/;

/** A GoToSocial user name: lower-case letters, digits, and underscores. */
export const USERNAME_PATTERN = /^[a-z0-9_]+$/;

// Every value that goes into a command: names, addresses, and paths, with no quotes,
// spaces, or shell characters.
const SAFE_VALUE_PATTERN = /^[A-Za-z0-9._/:-]+$/;

// The app's command-line tool inside the GoToSocial container.
const GTS_CLI = '/gotosocial/gotosocial';

// The address for the hosts command when the node does not know its home address: this
// works on the node's own computer only.
export const LOOPBACK = '127.0.0.1';

// How many log lines the logs command shows.
const LOG_LINES = 50;

const HTTPS_PORT = 443;

/**
 * The full name of a service reached by name on this node.
 *
 * @complexity O(1)
 */
export function serviceHost(service: string, hashDomain: string): string {
  return `${service}.${hashDomain}.idknet`;
}

/**
 * The https URL of a host on this node's apps port, with the port only when it is not 443.
 *
 * @complexity O(1)
 */
export function appsUrl(host: string, appsPort: number | null): string {
  const port = appsPort && appsPort !== HTTPS_PORT ? `:${appsPort}` : '';

  return `https://${host}${port}/`;
}

/**
 * The link that opens the web client's sign-in, with the app's name filled in.
 *
 * @complexity O(1)
 */
export function webSignInUrl(d: GoToSocialDescription): string {
  return `${appsUrl(d.webHost, d.appsPort)}#/login?instance=${encodeURIComponent(d.appHost)}&submit=1`;
}

/**
 * Throw if any value could change a command's meaning. The node sends only safe values,
 * so this is a guard, not a path we expect.
 *
 * @complexity O(n) where n is the total length of the values
 */
function _assertSafe(...values: string[]): void {
  for (const value of values) {
    if (!SAFE_VALUE_PATTERN.test(value)) throw new Error(`Unsafe value in a command: ${JSON.stringify(value)}`);
  }
}

/**
 * The values that the compose file needs, as the first lines of a command.
 *
 * @complexity O(1)
 */
function _composeEnvLines(d: GoToSocialDescription): string[] {
  _assertSafe(d.service, d.appHost, d.appsNetwork, d.gatewayIp, d.project, d.composeFile);

  return [
    `IDK_SVC=${d.service} \\`,
    `IDK_HOST=${d.appHost} \\`,
    `IDK_APPS_NETWORK=${d.appsNetwork} \\`,
    `IDK_GATEWAY_IP=${d.gatewayIp} \\`,
    `docker compose -p ${d.project} \\`,
    `  -f ${d.composeFile} \\`,
  ];
}

/**
 * The command that adds both names to the hosts file. Each line is split with `\`,
 * because long lines break when you copy them.
 *
 * @complexity O(1)
 */
export function hostsCommand(d: GoToSocialDescription): string {
  const address = d.lanIp ?? LOOPBACK;

  _assertSafe(address, d.appHost, d.webHost);

  return [
    `printf '%s\\n' \\`,
    `  '${address} ${d.appHost}' \\`,
    `  '${address} ${d.webHost}' \\`,
    `  | sudo tee -a /etc/hosts`,
  ].join('\n');
}

/**
 * The command that starts the app and its web client.
 *
 * @complexity O(1)
 */
export function startCommand(d: GoToSocialDescription): string {
  return [..._composeEnvLines(d), `  up -d --build`].join('\n');
}

/**
 * The command that stops the app and deletes its containers and its data, after you
 * remove it on the Services page.
 *
 * @complexity O(1)
 */
export function removeCommand(d: GoToSocialDescription): string {
  return [..._composeEnvLines(d), `  down -v`].join('\n');
}

/**
 * The command that shows the app's last log lines, for when it does not start.
 *
 * @complexity O(1)
 */
export function logsCommand(d: GoToSocialDescription): string {
  _assertSafe(d.container);

  return `docker logs --tail ${LOG_LINES} ${d.container}`;
}

/**
 * The command that makes your account and makes it the app's admin. It reads the
 * password with no echo, uses it, and unsets it, so the password never shows on screen
 * or in the shell history. Null when the user name is not valid.
 *
 * @complexity O(1)
 */
export function accountCommand(d: GoToSocialDescription, username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) return null;

  _assertSafe(d.container, d.appHost);

  return [
    `printf 'Password: ' && read -rs PW && echo && \\`,
    `docker exec ${d.container} \\`,
    `  ${GTS_CLI} admin account create \\`,
    `  --username ${username} \\`,
    `  --email ${username}@${d.appHost} \\`,
    `  --password "$PW" && \\`,
    `docker exec ${d.container} \\`,
    `  ${GTS_CLI} admin account promote \\`,
    `  --username ${username}; unset PW`,
  ].join('\n');
}

// Implementation details exposed for unit testing
export const _test = { assertSafe: _assertSafe };
