import { test, expect, beforeEach } from 'vitest';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { createMessengerDb } from './messenger-db.js';
import * as schema from './schema.js';

// The pg-proxy driver hands each query to this stand-in, so the tests read the real SQL
// that Drizzle writes, with no database.
let queries: Array<{ sql: string; params: unknown[] }>;
let rows: unknown[][];

const CREATED = new Date(Date.UTC(2026, 11, 21, 12, 0, 0));

/**
 * One table row as the driver gives it: the values in the order of the columns in schema.ts.
 *
 * @complexity O(1)
 */
function row(id: string, direction: string, status: string, failure: string | null = null) {
  return [id, 'abcd1234', direction, status, failure, 'Hi', null, null, CREATED.toISOString()];
}

function createDb() {
  const db = drizzle(
    async (sql, params) => {
      queries.push({ sql, params });

      return { rows };
    },
    { schema },
  );

  return createMessengerDb(db as any);
}

beforeEach(() => {
  queries = [];
  rows = [];
});

test('createReceived keeps the first copy of a repeat: the conflict target is the friend and the remote id', async () => {
  rows = [row('id-1', 'received', 'received')];

  const message = await createDb().createReceived('abcd1234', 'ed25519:KEY', 'remote-1', 'Hi');

  const { sql, params } = queries[0];
  expect(sql).toMatch(/on conflict \("friend_hash_domain","remote_id"\) do update set "remote_id" = \$\d+/);
  expect(params).toEqual(expect.arrayContaining(['abcd1234', 'received', 'Hi', 'ed25519:KEY', 'remote-1']));
  expect(message).toMatchObject({ id: 'id-1', direction: 'received', failure: null });
  expect(message).not.toHaveProperty('remoteId');
});

test('listMessages gives the oldest message first, with the id to break a tie', async () => {
  rows = [row('new', 'sent', 'delivered'), row('old', 'received', 'received')];

  const list = await createDb().listMessages('abcd1234', 501);

  expect(list.map((m) => m.id)).toEqual(['old', 'new']);
  expect(queries[0].sql).toMatch(/order by "messages"\."created_at" desc, "messages"\."id" desc limit \$\d+/);
  expect(queries[0].params).toContain(501);
});

test('latestMessages reads one message for each friend, the newest', async () => {
  rows = [row('a', 'sent', 'delivered')];

  const list = await createDb().latestMessages();

  expect(list.map((m) => m.id)).toEqual(['a']);
  expect(queries[0].sql).toMatch(/select distinct on \("messages"\."friend_hash_domain"\)/);
  expect(queries[0].sql).toMatch(
    /order by "messages"\."friend_hash_domain", "messages"\."created_at" desc, "messages"\."id" desc/,
  );
});

test('getSent finds only a message you sent, in this conversation', async () => {
  rows = [];

  const message = await createDb().getSent('abcd1234', 'id-1');

  expect(message).toBeNull();
  expect(queries[0].sql).toMatch(
    /where \("messages"\."id" = \$\d+ and "messages"\."friend_hash_domain" = \$\d+ and "messages"\."direction" = \$\d+\)/,
  );
  expect(queries[0].params).toEqual(['id-1', 'abcd1234', 'sent']);
});

test('setStatus stores the status and the reason', async () => {
  rows = [row('id-1', 'sent', 'not_delivered', 'busy')];

  const message = await createDb().setStatus('id-1', 'not_delivered', 'busy');

  expect(message).toMatchObject({ status: 'not_delivered', failure: 'busy' });
  expect(queries[0].sql).toMatch(/update "messages" set "status" = \$\d+, "failure" = \$\d+/);
});

test('setStatus on a message that is gone changes nothing and gives null', async () => {
  rows = [];

  await expect(createDb().setStatus('gone', 'delivered', null)).resolves.toBeNull();
});

test('trimConversation deletes the messages past the newest ones it keeps', async () => {
  await createDb().trimConversation('abcd1234', 5000);

  expect(queries[0].sql).toMatch(/delete from "messages" where "messages"\."id" in \(select "id" from "messages"/);
  expect(queries[0].sql).toMatch(/order by "messages"\."created_at" desc, "messages"\."id" desc offset \$\d+/);
  expect(queries[0].params).toEqual(['abcd1234', 5000]);
});
