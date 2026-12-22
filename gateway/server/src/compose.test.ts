import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { parse } from 'yaml';
import { FRIEND_CALLS_AT_ONCE } from './proxy/call-limits.js';

// The node's Docker layout, read from the compose file that runs it. A live check that the
// apps really can not connect is scripts/check-db-isolation.sh (npm run test:isolation).
const COMPOSE_PATH = new URL('../../../docker-compose.yml', import.meta.url);

interface ComposeService {
  networks?: string[] | Record<string, unknown>;
  restart?: string;
  environment?: string[];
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
    expect(service.restart, name).toBe('unless-stopped');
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
