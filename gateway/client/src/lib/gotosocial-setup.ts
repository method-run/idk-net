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
  /** The port that the router opens to the public apps door. Usually 443. */
  publicAppsPort?: number;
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
  /** The app looks up names here: `.idknet` only. */
  dnsIp: string;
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

// A host name for the sed command: no '/', because sed reads '/' as the end of the pattern.
const HOST_NAME_PATTERN = /^[a-z0-9.-]+$/;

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
  _assertSafe(d.service, d.appHost, d.appsNetwork, d.gatewayIp, d.dnsIp, d.project, d.composeFile);

  return [
    `IDK_SVC=${d.service} \\`,
    `IDK_HOST=${d.appHost} \\`,
    `IDK_APPS_NETWORK=${d.appsNetwork} \\`,
    `IDK_GATEWAY_IP=${d.gatewayIp} \\`,
    `IDK_DNS_IP=${d.dnsIp} \\`,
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
 * The command that takes both names out of the hosts file. Run it before you remove the app.
 * `-i.bak` works with the sed on a Mac and on Linux, and copies the file to hosts.bak first.
 *
 * @complexity O(1)
 */
export function unhostsCommand(d: GoToSocialDescription): string {
  for (const host of [d.appHost, d.webHost]) {
    if (!HOST_NAME_PATTERN.test(host)) throw new Error(`Unsafe host name in a command: ${JSON.stringify(host)}`);
  }

  const line = (host: string) => `  -e '/ ${host.split('.').join('\\.')}$/d' \\`;

  return [`sudo sed -i.bak \\`, line(d.appHost), line(d.webHost), `  /etc/hosts`].join('\n');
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
 * The command that stops the app and deletes its containers and its data. Run it before
 * you remove the app on the Services page, because its setup page goes away with the app.
 *
 * @complexity O(1)
 */
export function removeCommand(d: GoToSocialDescription): string {
  // `--rmi local` deletes the web client's image, which the start command built. The
  // GoToSocial image stays: another app may use it, and Docker keeps one copy for all.
  return [..._composeEnvLines(d), `  down -v --rmi local`].join('\n');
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
 * The command that restarts the app. A restart fills GoToSocial's home feeds again, which
 * clears its home feed bug once your feed holds two posts.
 *
 * @complexity O(1)
 */
export function restartCommand(d: GoToSocialDescription): string {
  _assertSafe(d.container);

  return `docker restart ${d.container}`;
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

// Where GoToSocial keeps its database and media inside its container.
const GTS_STORAGE_DIR = '/gotosocial/storage';

// The date and time in a backup's name, such as `2026-12-18-045113`: 17 digits and
// hyphens. Names sort by time, and a second backup on the same day gets its own file.
const BACKUP_STAMP = '$(date +%F-%H%M%S)';
const BACKUP_STAMP_PATTERN = '[0-9-]{17}';
const BACKUP_SUFFIX = '.tar.gz';

/**
 * The pattern (for `grep -E`) of this app's backup file names, and no other app's: a
 * service named `social-media` has backups that `social-*` would match.
 *
 * @complexity O(1)
 */
function _backupNamePattern(d: GoToSocialDescription): string {
  return `^${d.service}-${BACKUP_STAMP_PATTERN}\\.tar\\.gz$`;
}

/**
 * The lines that run a short-lived copy of the app's own image as root, with the app's
 * storage and the current folder mounted. The app's image already has `tar`, so no other
 * image is pulled. Root is needed to keep the files' owner in the backup.
 *
 * @complexity O(1)
 */
function _storageRunLines(entrypoint: string, indent = ''): string[] {
  return [
    `${indent}docker run --rm --user 0 --entrypoint ${entrypoint} \\`,
    `${indent}  --volumes-from $C -v "$PWD":/backup \\`,
    `${indent}  $(docker inspect -f '{{.Config.Image}}' $C) \\`,
  ];
}

/**
 * The command that backs up the app's database and media to a file in the current
 * folder, named with the service, the date, and the time. It stops the app for a few
 * seconds, so the database is not written during the copy. It writes a `.part` file and
 * keeps it only when the copy works, so a failed backup never looks like a good one. It
 * starts the app again in every case.
 *
 * @complexity O(1)
 */
export function backupCommand(d: GoToSocialDescription): string {
  _assertSafe(d.container, d.service);

  return [
    `C=${d.container}`,
    `B=${d.service}-${BACKUP_STAMP}${BACKUP_SUFFIX}`,
    `docker stop $C && \\`,
    ..._storageRunLines('tar'),
    `  -czf "/backup/$B.part" \\`,
    `  -C ${GTS_STORAGE_DIR} . && \\`,
    `mv "$B.part" "$B" && echo "Saved $B" || \\`,
    `{ rm -f "$B.part"; echo "Backup failed."; }`,
    `docker start $C`,
  ].join('\n');
}

/**
 * The command that puts back this app's newest backup in the current folder, by the
 * date in its name. With no backup, it says so and changes nothing. It checks that the
 * file can be read before it empties the app's storage, then unpacks it, and starts the
 * app again in every case. The app's container must exist, so after a loss you run the
 * start command first.
 *
 * @complexity O(1)
 */
export function restoreCommand(d: GoToSocialDescription): string {
  _assertSafe(d.container, d.service);

  return [
    `C=${d.container}`,
    // `command ls` skips a shell alias, such as one that adds colors or marks.
    `F=$(command ls \\`,
    `  | grep -E '${_backupNamePattern(d)}' \\`,
    `  | tail -1)`,
    `if [ -z "$F" ]; then`,
    `  echo "No backup of ${d.service} in this folder."`,
    `else`,
    `  echo "Restoring $F"`,
    `  docker stop $C && \\`,
    ..._storageRunLines('sh', '  '),
    `    -c 'tar -tzf "/backup/$1" > /dev/null &&`,
    `      cd ${GTS_STORAGE_DIR} &&`,
    `      find . -mindepth 1 -delete &&`,
    `      tar -xzf "/backup/$1"' sh "$F" || \\`,
    `  echo "Restore failed."`,
    `  docker start $C`,
    `fi`,
  ].join('\n');
}

// Implementation details exposed for unit testing
export const _test = { assertSafe: _assertSafe };
