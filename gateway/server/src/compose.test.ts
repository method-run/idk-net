import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { parse } from 'yaml';

// The node's Docker layout, read from the compose file that runs it. A live check that the
// apps really can not connect is scripts/check-db-isolation.sh (npm run test:isolation).
const COMPOSE_PATH = new URL('../../../docker-compose.yml', import.meta.url);

interface ComposeService {
  networks?: string[] | Record<string, unknown>;
  restart?: string;
  environment?: string[];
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
])('the %s network holds only %s and its database', (database, app) => {
  expect(compose.networks).toHaveProperty(database);
  expect(membersOf(database)).toEqual([app, database].sort());
});

test.each(['gateway-db', 'guestbook-db'])('%s is on no other network, so no app on idknet reaches it', (database) => {
  expect(networksOf(database)).toEqual([database]);
});

test('every service starts again after Docker or the computer restarts', () => {
  for (const [name, service] of Object.entries(compose.services)) {
    expect(service.restart, name).toBe('unless-stopped');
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
