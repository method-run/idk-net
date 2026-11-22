// services/lan-sidecar/src/server.mjs
//
// LAN sidecar. A small HTTP server that runs with host networking, so it can see
// the host's real network, which the gateway container cannot (Docker rewrites
// every address to the bridge). It answers one question for callers on the home
// network: what is the host's LAN address? The gateway reads the answer at boot
// and puts the address in its served certificate, so a phone on the home network
// can trust the node.
//
// Two ways to run:
//
//   1. Linux Docker sidecar (the documented production path):
//        docker compose --profile lan-sidecar up -d
//
//   2. Bare host process (Mac/Windows dev, or non-Docker setups):
//        npm start --workspace=@idk-net/lan-sidecar
//
// Why two paths: Docker Desktop on Mac/Windows runs containers in a VM, so
// `network_mode: host` shows the VM's internal network, not the real LAN.
// On Linux, host networking is the host.
//
// Environment variables:
//   IDK_LAN_SIDECAR_PORT   HTTP port to listen on (default: 8445)
//   IDK_LAN_CIDRS          Comma-separated LAN CIDRs (default: RFC1918 + loopback)

import http from 'node:http';
import { DEFAULT_LAN_CIDRS } from './lib.mjs';
import { createHandler } from './handler.mjs';

const DEFAULT_PORT = 8445;

const PORT = parseInt(process.env.IDK_LAN_SIDECAR_PORT ?? `${DEFAULT_PORT}`, 10);
const LAN_CIDRS = (process.env.IDK_LAN_CIDRS ?? DEFAULT_LAN_CIDRS.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const handler = createHandler({
  lanCidrs: LAN_CIDRS,
  log: { info: console.log, warn: console.warn },
});

const server = http.createServer(handler);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[lan-sidecar] listening on 0.0.0.0:${PORT}`);
  console.log(`[lan-sidecar] LAN CIDRs: ${LAN_CIDRS.join(', ')}`);
});

function shutdown(signal) {
  console.log(`[lan-sidecar] received ${signal}, shutting down`);
  server.close(() => process.exit(0));
  // Force-exit if graceful close takes too long.
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
