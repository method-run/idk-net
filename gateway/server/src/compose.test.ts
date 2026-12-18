import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { parse } from 'yaml';

// The node's Docker layout, read from the compose file that runs it. A live check that the
// apps really can not connect is scripts/check-db-isolation.sh (npm run test:isolation).
const COMPOSE_PATH = new URL('../../../docker-compose.yml', import.meta.url);

interface ComposeService {
  networks?: string[] | Record<string, unknown>;
  restart?: string;
}

const compose = parse(readFileSync(COMPOSE_PATH, 'utf8')) as {
  services: Record<string, ComposeService>;
  networks: Record<string, unknown>;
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
