// scripts/upnp-keepalive.mjs
//
// Long-running UPnP port-forwarding helper. Asks the local router (if it speaks
// UPnP IGD) to forward an external TCP port to this machine's LAN address, then
// renews the mapping periodically. On exit (Ctrl-C / SIGTERM), tries to remove
// the mapping cleanly.
//
// Two ways to run:
//
//   1. Host-side (Mac/Windows dev, or any non-Docker setup):
//        npm run upnp
//
//   2. Inside the Linux UPnP sidecar container (auto-started by docker compose
//      when the 'upnp' profile is enabled):
//        node /app/scripts/upnp-keepalive.mjs
//
// Why two paths: Docker Desktop on Mac/Windows runs containers in a VM, so
// `network_mode: host` doesn't actually see the host's LAN — UPnP discovery
// would target the VM's internal network, not the real router. The host-side
// script bypasses that. On Linux Docker, host networking IS the host, so the
// sidecar works there.
//
// Environment variables:
//   IDK_HTTPS_PORT       External port to forward (default: 8443)
//   IDK_UPNP_REFRESH_MS  How often to refresh the mapping (default: 25 min)
//   IDK_UPNP_DESCRIPTION Human-readable name shown in router admin UI

import fs from 'node:fs';
import path from 'node:path';
import natUpnp from 'nat-upnp';

// Lease TTL we request from the router. Most routers ignore this and keep the
// mapping until next reboot, but the ones that honor it need a long enough TTL
// that we don't get a gap between refresh attempts.
const LEASE_TTL_SEC = 60 * 60; // 1 hour

/**
 * Parse a .env file into a key/value object. Tolerant of missing files, empty
 * lines, comments, quoted values, and `export KEY=value` style. Does not throw.
 */
function parseDotenvFile(filepath) {
  if (!fs.existsSync(filepath)) return {};

  const values = {};
  const content = fs.readFileSync(filepath, 'utf-8');

  for (const rawLine of content.split('\n')) {
    let line = rawLine.trim();

    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length);

    const eq = line.indexOf('=');

    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    // Strip surrounding quotes.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    values[key] = value;
  }

  return values;
}

const DOTENV_PATH = path.join(process.cwd(), '.env');
const DOTENV = parseDotenvFile(DOTENV_PATH);

/**
 * Resolve a config var with provenance. Priority: real process env > .env file > fallback.
 * Returns { value, source } so we can show the user where the value came from.
 */
function resolveVar(name, fallback) {
  if (process.env[name] !== undefined) {
    return { value: process.env[name], source: `${name}=... in shell environment` };
  }

  if (DOTENV[name] !== undefined) {
    return { value: DOTENV[name], source: `${name}= in ${DOTENV_PATH}` };
  }

  return { value: fallback, source: `default (no ${name} set anywhere)` };
}

const portResolved = resolveVar('IDK_HTTPS_PORT', '8443');
const refreshResolved = resolveVar('IDK_UPNP_REFRESH_MS', String(25 * 60 * 1000));
const descriptionResolved = resolveVar('IDK_UPNP_DESCRIPTION', 'idk-net peer port');

const EXTERNAL_PORT = parseInt(portResolved.value, 10);
const INTERNAL_PORT = EXTERNAL_PORT;
const REFRESH_MS = parseInt(refreshResolved.value, 10);
const DESCRIPTION = descriptionResolved.value;

const client = natUpnp.createClient();

function timestamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function log(level, msg, extra) {
  const prefix = `[${timestamp()}] [upnp] [${level}]`;

  if (extra !== undefined) {
    console.log(prefix, msg, extra);
  } else {
    console.log(prefix, msg);
  }
}

async function getExternalIp() {
  return new Promise((resolve, reject) => {
    client.externalIp((err, ip) => {
      if (err) reject(err);
      else resolve(ip);
    });
  });
}

async function addMapping() {
  return new Promise((resolve, reject) => {
    client.portMapping(
      {
        public: EXTERNAL_PORT,
        private: INTERNAL_PORT,
        ttl: LEASE_TTL_SEC,
        description: DESCRIPTION,
        protocol: 'tcp',
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
  });
}

async function removeMapping() {
  return new Promise((resolve) => {
    client.portUnmapping(
      { public: EXTERNAL_PORT, protocol: 'tcp' },
      // Ignore errors — best-effort cleanup.
      () => resolve(),
    );
  });
}

let lastKnownIp = null;
let consecutiveFailures = 0;

async function refresh() {
  try {
    const ip = await getExternalIp();

    if (ip !== lastKnownIp) {
      log('info', `external IP: ${ip}${lastKnownIp ? ` (changed from ${lastKnownIp})` : ''}`);
      lastKnownIp = ip;
    }

    await addMapping();
    log('info', `port forward refreshed: ${ip}:${EXTERNAL_PORT} -> internal:${INTERNAL_PORT} (tcp)`);
    consecutiveFailures = 0;
  } catch (err) {
    consecutiveFailures += 1;
    const msg = err instanceof Error ? err.message : String(err);
    log('warn', `refresh failed (${consecutiveFailures}x in a row): ${msg}`);

    if (consecutiveFailures === 1) {
      log('warn', 'common causes: router has UPnP disabled, no UPnP-capable router on this network, multicast blocked');
      log('warn', 'will keep retrying every refresh interval');
    }
  }
}

async function main() {
  log('info', `starting`);
  log('info', `  external port: ${EXTERNAL_PORT}  (${portResolved.source})`);
  log('info', `  refresh every: ${Math.round(REFRESH_MS / 1000)}s  (${refreshResolved.source})`);
  log('info', `  description:   "${DESCRIPTION}"  (${descriptionResolved.source})`);

  // Initial attempt — we want fast feedback if UPnP isn't going to work.
  await refresh();

  const interval = setInterval(refresh, REFRESH_MS);

  // Clean shutdown — remove the mapping if we can, so the router doesn't carry
  // a stale forward after the script exits.
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(interval);
    log('info', `received ${signal}, removing port mapping...`);

    try {
      await removeMapping();
      log('info', 'port mapping removed');
    } catch {
      log('warn', 'failed to remove port mapping (the router may keep it until lease expires)');
    }

    client.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  log('error', 'fatal', err);
  process.exit(1);
});
