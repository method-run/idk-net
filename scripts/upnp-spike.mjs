// scripts/upnp-spike.mjs
//
// Derisking spike: can SSDP multicast (UPnP discovery) reach the host's LAN
// router from inside a Docker bridge network? Designed to be run two ways:
//
//   On the host:   node scripts/upnp-spike.mjs
//   In a container: docker compose run --rm gateway node /app/scripts/upnp-spike.mjs
//
// If the host run finds a router but the container run doesn't, Docker's bridge
// is dropping multicast (expected; bridge networks don't forward to the host LAN).
// In that case, UPnP from inside the gateway container is a no-go and we need
// host networking or a sidecar.

import dgram from 'node:dgram';
import os from 'node:os';

const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
const DISCOVER_TIMEOUT_MS = 3000;

const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'upnp:rootdevice',
];

function mSearchPacket(st) {
  return Buffer.from(
    `M-SEARCH * HTTP/1.1\r\n` +
      `HOST: ${SSDP_ADDR}:${SSDP_PORT}\r\n` +
      `MAN: "ssdp:discover"\r\n` +
      `MX: 2\r\n` +
      `ST: ${st}\r\n\r\n`,
  );
}

function logInterfaces() {
  console.log('Network interfaces visible to this process:');
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4') {
        console.log(`  ${name}: ${addr.address}${addr.internal ? ' (loopback)' : ''}`);
      }
    }
  }
  console.log('');
}

async function discover() {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const responses = [];

  socket.on('message', (msg, rinfo) => {
    responses.push({ from: `${rinfo.address}:${rinfo.port}`, raw: msg.toString() });
  });

  socket.on('error', (err) => {
    console.error('Socket error:', err.message);
  });

  // Bind to port 1900 and join the multicast group so we receive both unicast
  // M-SEARCH responses AND ambient SSDP NOTIFY traffic. Binding to an ephemeral
  // port loses some routers' unicast replies due to the ports they reply to.
  await new Promise((resolve, reject) => {
    socket.bind(SSDP_PORT, () => {
      try {
        socket.addMembership(SSDP_ADDR);
        socket.setMulticastTTL(4);
        for (const st of SEARCH_TARGETS) {
          const pkt = mSearchPacket(st);
          socket.send(pkt, 0, pkt.length, SSDP_PORT, SSDP_ADDR);
        }
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });

  await new Promise((resolve) => setTimeout(resolve, DISCOVER_TIMEOUT_MS));
  socket.close();

  return responses;
}

function parseHeader(raw, name) {
  const re = new RegExp(`^${name}:\\s*(.+?)\\r?$`, 'im');
  const m = raw.match(re);
  return m ? m[1].trim() : null;
}

async function main() {
  console.log('=== UPnP Discovery Spike ===\n');
  logInterfaces();
  console.log(`Sending SSDP M-SEARCH to ${SSDP_ADDR}:${SSDP_PORT} (UDP)...`);
  console.log(`Waiting up to ${DISCOVER_TIMEOUT_MS}ms for IGD replies...\n`);

  const responses = await discover();

  const realResponsesPreview = responses.filter((r) => !r.raw.startsWith('M-SEARCH'));

  if (realResponsesPreview.length === 0) {
    console.log(
      `Received ${responses.length} packet(s) but all were our own M-SEARCH echoes — NO actual device responded.`,
    );
    console.log('');
    console.log('Possible causes:');
    console.log('  1. Router does not support UPnP (or has it disabled)');
    console.log('  2. Multicast traffic blocked between this process and the LAN');
    console.log('     (common when running inside a Docker bridge network)');
    console.log('  3. Network has no router at all (rare; corporate VPN, etc.)');
    process.exit(0);
  }

  // M-SEARCH requests we sent echo back when we joined the multicast group.
  // Filter to actual HTTP responses (servers reply with 'HTTP/1.1 200 OK' or
  // send NOTIFY broadcasts) — exclude our own outbound 'M-SEARCH * HTTP/1.1' echoes.
  const realResponses = responses.filter((r) => !r.raw.startsWith('M-SEARCH'));

  console.log(`Received ${responses.length} packet(s) total, ${realResponses.length} actual device response(s):\n`);

  const seen = new Set();
  for (const r of realResponses) {
    const location = parseHeader(r.raw, 'LOCATION');
    const st = parseHeader(r.raw, 'ST');
    const server = parseHeader(r.raw, 'SERVER');
    const firstLine = r.raw.split('\r\n')[0];
    const key = `${r.from}|${st ?? firstLine}`;

    if (seen.has(key)) continue;
    seen.add(key);

    console.log(`From ${r.from}:`);
    console.log(`  ${firstLine}`);
    if (st) console.log(`  ST: ${st}`);
    if (location) console.log(`  LOCATION: ${location}`);
    if (server) console.log(`  SERVER: ${server}`);
    console.log('');
  }

  const hasIgd = realResponses.some((r) => {
    const st = parseHeader(r.raw, 'ST') ?? '';
    const server = parseHeader(r.raw, 'SERVER') ?? '';
    return st.includes('InternetGatewayDevice') || /gateway|router|eero|asus|netgear|tp-?link|miniupnp/i.test(server);
  });

  if (hasIgd) {
    console.log('RESULT: UPnP IGD discoverable from this network position.');
    console.log('  UPnP-based port forwarding is viable here.');
  } else {
    console.log('RESULT: Some UPnP responses but no IGD. Router may not run an IGD service.');
    console.log('  UPnP-based port forwarding likely not viable.');
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
