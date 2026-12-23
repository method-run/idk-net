import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { parse } from 'yaml';
import { FRIEND_CALLS_AT_ONCE } from './proxy/call-limits.js';
import { WIREGUARD_LISTEN_PORT } from './owner-tunnel/config.js';
import { APPLIED_FILE, DNS_CONFIG_FILE, SERVER_CONFIG_FILE } from './owner-tunnel/config-files.js';

// The node's Docker layout, read from the compose file that runs it. A live check that the
// apps really can not connect is scripts/check-db-isolation.sh (npm run test:isolation).
const COMPOSE_PATH = new URL('../../../docker-compose.yml', import.meta.url);

interface ComposeService {
  networks?: string[] | Record<string, unknown>;
  restart?: string;
  environment?: string[];
  cap_add?: string[];
  cap_drop?: string[];
  security_opt?: string[];
  read_only?: boolean;
  tmpfs?: string[];
  healthcheck?: { test?: string[] };
  privileged?: boolean;
  network_mode?: string;
  ports?: string[];
  volumes?: string[];
  sysctls?: unknown;
  logging?: { driver?: string; options?: Record<string, string> };
}

const compose = parse(readFileSync(COMPOSE_PATH, 'utf8')) as {
  services: Record<string, ComposeService>;
  networks: Record<string, { ipam?: { config?: { subnet: string; ip_range?: string }[] } }>;
};

function networksOf(service: string): string[] {
  const networks = compose.services[service]?.networks ?? [];
  return Array.isArray(networks) ? networks : Object.keys(networks);
}

function membersOf(network: string): string[] {
  return Object.keys(compose.services)
    .filter((service) => networksOf(service).includes(network))
    .sort();
}

test.each([
  ['gateway-db', 'gateway'],
  ['guestbook-db', 'guestbook'],
  ['messenger-db', 'messenger'],
])('the %s network holds only %s and its database', (database, app) => {
  expect(compose.networks).toHaveProperty(database);
  expect(membersOf(database)).toEqual([app, database].sort());
});

test.each(['gateway-db', 'guestbook-db', 'messenger-db'])(
  '%s is on no other network, so no app on idknet reaches it',
  (database) => {
    expect(networksOf(database)).toEqual([database]);
  },
);

test('every service starts again after Docker or the computer restarts', () => {
  for (const [name, service] of Object.entries(compose.services)) {
    // The tunnel comes back even after a manual stop: only it applies a revoke.
    expect(service.restart, name).toBe(name === 'wireguard' ? 'always' : 'unless-stopped');
  }
});

// Each container keeps at most 5 log files of 10 MB. Docker's default keeps one file
// with no size limit, and the doors write one line for each call.
const BOUNDED_LOG = { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '5' } };

test.each([
  ['the node', '../../../docker-compose.yml'],
  ['GoToSocial', '../../../services/gotosocial/docker-compose.yml'],
])('every service in the %s compose file keeps a bounded log, so the log can not fill the disk', (_name, path) => {
  const file = parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as {
    services: Record<string, ComposeService>;
  };

  for (const [name, service] of Object.entries(file.services)) {
    expect(service.logging, name).toEqual(BOUNDED_LOG);
  }
});

test('apps get addresses from .128 up, so the apps DNS (.2) and the gateway (.10) keep theirs', () => {
  const [config] = compose.networks.apps.ipam?.config ?? [];
  expect(config.ip_range).toBe('${IDK_APPS_SUBNET_BASE:-10.10.100}.128/25');

  const appsDns = compose.services['apps-dns'];
  expect((appsDns.networks as Record<string, { ipv4_address: string }>).apps.ipv4_address).toBe(
    '${IDK_APPS_SUBNET_BASE:-10.10.100}.2',
  );
  expect(compose.services.gateway.environment).toContain('IDK_APPS_DNS_IP=${IDK_APPS_SUBNET_BASE:-10.10.100}.2');
  expect(appsDns.environment).toContain('IDK_APPS_GATEWAY_IP=${IDK_APPS_SUBNET_BASE:-10.10.100}.10');
});

test('the apps DNS is on the apps network only, so it has no way to the internet', () => {
  expect(networksOf('apps-dns')).toEqual(['apps']);
});

test('the apps DNS answers .idknet names and refuses every other name, and forwards nothing', () => {
  const corefile = readFileSync(new URL('../../../dns/Corefile.apps', import.meta.url), 'utf8');
  const code = corefile.replace(/#.*$/gm, '');

  expect(code).not.toMatch(/\bforward\b/);
  expect(code).toMatch(/^idknet \{[\s\S]*?answer "\{\{ \.Name \}\} 60 IN A \{\$IDK_APPS_GATEWAY_IP\}"/m);
  expect(code).toMatch(/^\. \{\s*template ANY ANY \{\s*rcode REFUSED\s*\}/m);
});

// The rule in dns/Corefile that answers a one-label name, such as app-social.
const ONE_LABEL_RULE = /template ANY ANY \{\s*match "\^\[\^\.\]\+\\\.\$"\s*rcode NXDOMAIN\s*fallthrough\s*\}/;

test('the node DNS answers a one-label name itself, with no forward', () => {
  const corefile = readFileSync(new URL('../../../dns/Corefile', import.meta.url), 'utf8');
  const root = corefile.replace(/#.*$/gm, '').match(/^\. \{([\s\S]*?)^\}/m)?.[1] ?? '';

  // CoreDNS runs template before forward whatever the order in the file, and fallthrough
  // sends every other name on to forward.
  expect(root).toMatch(ONE_LABEL_RULE);
  expect(root).toMatch(/\bforward\b/);
});

test('GoToSocial opens no more calls to one friend than the egress door lets run at once', () => {
  const gts = parse(
    readFileSync(new URL('../../../services/gotosocial/docker-compose.yml', import.meta.url), 'utf8'),
  ) as {
    services: { gotosocial: { environment: string[] } };
  };
  const setting = gts.services.gotosocial.environment.find((e) => e.startsWith('GTS_HTTP_CLIENT_MAX_CONNS_PER_HOST='));

  expect(Number(setting?.split('=')[1])).toBeLessThanOrEqual(FRIEND_CALLS_AT_ONCE);
});

// The owner tunnel: the wireguard service runs in the gateway's network namespace.
const WIREGUARD_SCRIPT = readFileSync(new URL('../../../services/wireguard/tunnel.sh', import.meta.url), 'utf8');

test('only the wireguard service gets NET_ADMIN; the gateway and every other service get no capability', () => {
  for (const [name, service] of Object.entries(compose.services)) {
    expect(service.privileged, name).toBeUndefined();
    expect(service.cap_add?.includes('NET_ADMIN') ?? false, name).toBe(name === 'wireguard');
  }
});

test('the wireguard service drops every other capability, and runs read-only with no new privileges', () => {
  const wireguard = compose.services.wireguard;

  expect(wireguard.cap_drop).toEqual(['ALL']);
  expect(wireguard.cap_add).toEqual(['NET_ADMIN', 'NET_BIND_SERVICE', 'SETUID', 'SETGID', 'KILL']);
  expect(wireguard.security_opt).toEqual(['no-new-privileges:true']);
  expect(wireguard.read_only).toBe(true);
  expect(wireguard.tmpfs).toEqual(['/tmp', '/run']);
});

test('a killed tunnel comes back, and Docker checks that it still applies changes', () => {
  const wireguard = compose.services.wireguard;

  expect(wireguard.restart).toBe('always');
  expect(wireguard.healthcheck?.test).toEqual(['CMD', '/bin/sh', '/usr/local/bin/tunnel.sh', 'health']);
  expect(WIREGUARD_SCRIPT).toContain(`APPLIED_FILE="$STATE_DIR/${APPLIED_FILE}"`);
  expect(WIREGUARD_SCRIPT).toContain('HEALTH_MAX_AGE_SECONDS=10');
});

test('the wireguard service pins each package version', () => {
  const dockerfile = readFileSync(new URL('../../../services/wireguard/Dockerfile', import.meta.url), 'utf8');
  const packages = dockerfile.match(/apk add --no-cache((?:\s*\\\n\s*\S+)+)/)![1].match(/[\w-]+=\S+/g);

  expect(packages).toHaveLength(4);
  expect(dockerfile).toMatch(/^FROM alpine:[\d.]+@sha256:[0-9a-f]{64}$/m);
});

test("the wireguard service joins the gateway's network namespace, so wg0 appears in the gateway", () => {
  const wireguard = compose.services.wireguard;

  expect(wireguard.network_mode).toBe('service:gateway');
  expect(wireguard.networks).toBeUndefined();
  expect(wireguard.ports).toBeUndefined();
});

test("the gateway publishes the tunnel's UDP port to wg0's port", () => {
  expect(compose.services.gateway.ports).toContain(`\${IDK_WG_PORT:-51820}:${WIREGUARD_LISTEN_PORT}/udp`);
  expect(compose.services.gateway.environment).toContain('IDK_WG_PORT=${IDK_WG_PORT:-51820}');
});

test('no service publishes a DNS port on the computer, so the tunnel DNS is reachable only through the tunnel', () => {
  for (const [name, service] of Object.entries(compose.services)) {
    for (const port of service.ports ?? []) {
      expect(port, name).not.toMatch(/(^|:)53(\/|"|$)/);
    }
  }
});

test('the gateway writes the tunnel config to a volume that the wireguard service reads, read-only', () => {
  const gateway = compose.services.gateway;
  const wireguard = compose.services.wireguard;

  expect(gateway.volumes).toContain('wireguard_config:/wireguard');
  expect(gateway.volumes).toContain('wireguard_state:/wireguard-state:ro');
  expect(wireguard.volumes).toEqual(['wireguard_config:/wireguard:ro', 'wireguard_state:/wireguard-state']);

  for (const service of [gateway, wireguard]) {
    expect(service.environment).toContain('IDK_WG_CONFIG_DIR=/wireguard');
    expect(service.environment).toContain('IDK_WG_STATE_DIR=/wireguard-state');
    expect(service.environment).toContain('IDK_WG_SUBNET_BASE=${IDK_WG_SUBNET_BASE:-10.77.0}');
  }

  expect(WIREGUARD_SCRIPT).toContain(`WG_CONF="$CONFIG_DIR/${SERVER_CONFIG_FILE}"`);
  expect(WIREGUARD_SCRIPT).toContain(`DNS_CONF="$CONFIG_DIR/${DNS_CONFIG_FILE}"`);
});

test('port 443 on the tunnel goes to the admin door, the port that the gateway listens on', () => {
  const adminPort = 'GATEWAY_ADMIN_HTTPS_PORT=8444';

  expect(compose.services.gateway.environment).toContain(adminPort);
  expect(compose.services.wireguard.environment).toContain(adminPort);
  expect(WIREGUARD_SCRIPT).toMatch(
    /-i "\$IFACE" -d "\$NODE_IP" -p tcp --dport "\$APPS_PORT" \\\s+-j REDIRECT --to-ports "\$ADMIN_PORT"/,
  );
});

test('a device on the tunnel reaches only the DNS server and the admin door, and nothing passes through the node', () => {
  // Every ACCEPT in the script, with or without an interface.
  const allowed = [...WIREGUARD_SCRIPT.matchAll(/^\s*iptables (.*) -j ACCEPT$/gm)].map((m) => m[1]);

  expect(allowed).toEqual([
    '-A "$CHAIN_IN" -i "$IFACE" -m conntrack --ctstate ESTABLISHED,RELATED',
    '-A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p udp --dport "$DNS_PORT"',
    '-A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$DNS_PORT"',
    '-A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p tcp --dport "$ADMIN_PORT"',
    '-A "$CHAIN_IN" -i "$IFACE" -d "$NODE_IP" -p icmp --icmp-type echo-request',
  ]);
  expect(WIREGUARD_SCRIPT).toContain('iptables -A "$CHAIN_IN" -i "$IFACE" -j DROP');
  expect(WIREGUARD_SCRIPT).toContain('iptables -A "$CHAIN_IN" -d "$NODE_IP" -j DROP');
  expect(WIREGUARD_SCRIPT).toContain('iptables -I FORWARD 1 -i "$IFACE" -j DROP');
  expect(WIREGUARD_SCRIPT).toContain('iptables -I FORWARD 1 -o "$IFACE" -j DROP');
  // A phone that tries DNS over TLS gets a reset at once, and uses plain DNS.
  expect(WIREGUARD_SCRIPT).toContain('--dport "$DOT_PORT" -j REJECT --reject-with tcp-reset');
});

test('the firewall is in place before wg0 comes up, and a refill never leaves the tunnel open', () => {
  const main = WIREGUARD_SCRIPT.slice(WIREGUARD_SCRIPT.indexOf('trap cleanup EXIT'));

  expect(main.indexOf('guards_up')).toBeGreaterThan(-1);
  expect(main.indexOf('guards_up')).toBeLessThan(main.indexOf('firewall_up'));
  expect(main.indexOf('firewall_up')).toBeLessThan(main.indexOf('tunnel_up'));
  // The guard drops stay outside the chain, so they hold while the chain is empty.
  expect(WIREGUARD_SCRIPT).toContain('iptables -I INPUT 1 -i "$IFACE" -j DROP');
});

test('the tunnel DNS listens on the tunnel address only, and does not give out Docker names', () => {
  expect(WIREGUARD_SCRIPT).toContain('--listen-address="$NODE_IP" --bind-interfaces --except-interface=lo');
  expect(WIREGUARD_SCRIPT).toContain('--domain-needed --bogus-priv --stop-dns-rebind --rebind-domain-ok=/idknet/');
});

test("the UPnP sidecar knows the tunnel's port, so it can forward it", () => {
  expect(compose.services.upnp.environment).toContain('IDK_WG_PORT=${IDK_WG_PORT:-51820}');
});
