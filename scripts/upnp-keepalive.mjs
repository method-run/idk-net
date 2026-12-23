// scripts/upnp-keepalive.mjs
//
// Long-running UPnP port-forwarding helper. Asks the local router (if it speaks
// UPnP IGD) to forward the peer port (TCP) and the owner tunnel's port (UDP) to this
// machine's LAN address, then renews the mappings periodically. On exit (Ctrl-C /
// SIGTERM), tries to remove the mappings cleanly.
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
//   IDK_HTTPS_PORT       External TCP port to forward (default: 8443)
//   IDK_WG_PORT          External UDP port to forward, for the owner tunnel (default: 51820)
//   IDK_UPNP_REFRESH_MS  How often to refresh the mapping (default: 25 min)
//   IDK_UPNP_DESCRIPTION Human-readable name shown in router admin UI. Each mapping adds
//                        what it is for: "peer port" or "owner tunnel".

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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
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
const wgPortResolved = resolveVar('IDK_WG_PORT', '51820');
const refreshResolved = resolveVar('IDK_UPNP_REFRESH_MS', String(25 * 60 * 1000));
const descriptionResolved = resolveVar('IDK_UPNP_DESCRIPTION', 'idk-net');

const MAX_PORT = 65535;

/**
 * A port number from a setting, or null when the setting is not a whole number from 1 to
 * 65535. A typo must not ask the router to forward a wrong port.
 */
function parsePort(text) {
  const port = Number(text);

  return /^\d+$/.test(String(text).trim()) && port >= 1 && port <= MAX_PORT ? port : null;
}

const EXTERNAL_PORT = parsePort(portResolved.value);
const WG_PORT = parsePort(wgPortResolved.value);
const REFRESH_MS = parseInt(refreshResolved.value, 10);
const DESCRIPTION = descriptionResolved.value;
// Each mapping forwards the same port number on the router and on this machine. A bad
// port setting leaves its mapping out; main() logs why.
const MAPPINGS = [
  { port: EXTERNAL_PORT, protocol: 'tcp', label: 'peer port' },
  { port: WG_PORT, protocol: 'udp', label: 'owner tunnel' },
].filter((mapping) => mapping.port !== null);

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

async function addMapping({ port, protocol, label }) {
  return new Promise((resolve, reject) => {
    client.portMapping(
      {
        public: port,
        private: port,
        ttl: LEASE_TTL_SEC,
        description: `${DESCRIPTION} ${label}`,
        protocol,
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
  });
}

async function removeMapping({ port, protocol }) {
  return new Promise((resolve) => {
    client.portUnmapping(
      { public: port, protocol },
      // Ignore errors — best-effort cleanup.
      () => resolve(),
    );
  });
}

let lastKnownIp = null;
let consecutiveFailures = 0;

function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}

/** Note a failed refresh, with the common causes the first time. */
function noteFailure(what, err) {
  consecutiveFailures += 1;
  log('warn', `${what} failed (${consecutiveFailures}x in a row): ${errorText(err)}`);

  if (consecutiveFailures === 1) {
    log('warn', 'common causes: router has UPnP disabled, no UPnP-capable router on this network, multicast blocked');
    log('warn', 'will keep retrying every refresh interval');
  }
}

async function refresh() {
  let ip;

  try {
    ip = await getExternalIp();
  } catch (err) {
    noteFailure('reading the external IP', err);
    return;
  }

  if (ip !== lastKnownIp) {
    log('info', `external IP: ${ip}${lastKnownIp ? ` (changed from ${lastKnownIp})` : ''}`);
    lastKnownIp = ip;
  }

  // Each mapping on its own: a router that refuses UDP still forwards the peer port.
  let failed = false;

  for (const mapping of MAPPINGS) {
    const name = `${mapping.label} ${mapping.port}/${mapping.protocol}`;

    try {
      await addMapping(mapping);
      log('info', `port forward refreshed: ${name} (${ip}:${mapping.port} -> internal:${mapping.port})`);
    } catch (err) {
      failed = true;
      noteFailure(`refreshing the ${name} forward`, err);
    }
  }

  if (!failed) consecutiveFailures = 0;
}

async function main() {
  log('info', `starting`);
  log('info', `  peer port:     ${EXTERNAL_PORT ?? 'not a port, skipped'}/tcp  (${portResolved.source})`);
  log('info', `  tunnel port:   ${WG_PORT ?? 'not a port, skipped'}/udp  (${wgPortResolved.source})`);

  if (MAPPINGS.length === 0) {
    log('error', 'no valid port to forward: set IDK_HTTPS_PORT and IDK_WG_PORT to numbers from 1 to 65535');
    process.exit(1);
  }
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
      for (const mapping of MAPPINGS) await removeMapping(mapping);
      log('info', 'port mappings removed');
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
