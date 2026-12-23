import { expect, test } from 'vitest';
import { createMockOwnerTunnelDb } from '../db/test-helpers.js';
import { TunnelAddressTakenError, type NewTunnelDevice } from '../db/owner-tunnel-db.js';
import { configChecksum, type AppliedState, type TunnelConfigFiles, type TunnelFileStore } from './config-files.js';
import type { TunnelEndpoint } from './endpoint.js';
import { generateWireguardKeyPair, wireguardPublicKey } from './keys.js';
import { createOwnerTunnelService, OwnerTunnelError, type OwnerTunnelOptions } from './service.js';

const SECRET = 'test-encryption-secret-at-least-32-chars!!';
const ENDPOINT: TunnelEndpoint = { host: '203.0.113.7', source: 'public-endpoint', warning: null };
const NOW = new Date('2026-12-22T12:00:00Z');

/** A file store in memory. `fail` makes each write throw; `removed` counts removes. */
function memoryFiles() {
  const store = {
    written: [] as TunnelConfigFiles[],
    removed: 0,
    fail: false,
    applied: null as AppliedState | null,
    async write(files: TunnelConfigFiles) {
      if (store.fail) throw new Error('disk full');

      store.written.push(files);
    },
    async remove() {
      store.removed++;
    },
    async readApplied() {
      return store.applied;
    },
  };
  return store satisfies TunnelFileStore;
}

function setup(overrides: Partial<OwnerTunnelOptions> = {}) {
  const db = createMockOwnerTunnelDb();
  const files = memoryFiles();
  const errors: string[] = [];
  let now = NOW;
  const service = createOwnerTunnelService({
    db,
    encryptionSecret: SECRET,
    files,
    subnetBase: '10.77.0',
    publicPort: 51820,
    ownHashDomain: 'ab12cd34',
    getEndpoint: async () => ENDPOINT,
    isTunnelUp: () => true,
    log: { error: (message) => errors.push(message) },
    now: () => now,
    ...overrides,
  });
  return {
    db,
    files,
    errors,
    service,
    written: files.written,
    last: () => files.written[files.written.length - 1],
    setNow: (date: Date) => {
      now = date;
    },
  };
}

/** A device row for the mock database. */
function row(host: number, overrides: Partial<NewTunnelDevice> = {}): NewTunnelDevice {
  return {
    name: `d${host}`,
    publicKey: generateWireguardKeyPair().publicKey,
    address: `10.77.0.${host}`,
    endpointHost: ENDPOINT.host,
    endpointPort: 51820,
    subnetBase: '10.77.0',
    ...overrides,
  };
}

/** The value of one `Key = value` line in a config. */
function field(config: string, key: string): string | undefined {
  return config.match(new RegExp(`^${key} = (.*)$`, 'm'))?.[1];
}

test('start makes the node key once, stores it encrypted, and writes both files', async () => {
  const { db, service, last } = setup();
  await service.start();

  expect(db._serverKey).not.toBeNull();
  const privateKey = field(last().server, 'PrivateKey')!;
  expect(wireguardPublicKey(privateKey)).toBe(db._serverKey!.publicKey);
  expect(db._serverKey!.privateKeyEncrypted).not.toContain(privateKey);
  expect(last().dns).toContain('address=/ab12cd34.idknet/10.77.0.1');

  // A restart keeps the same key.
  const again = setup();
  again.db._serverKey = db._serverKey;
  await again.service.start();
  expect(field(again.last().server, 'PrivateKey')).toBe(privateKey);
});

test("adding a device gives its config once; the node keeps only the device's public key", async () => {
  const { db, service, last } = setup();
  const { device, config } = await service.addDevice('Pixel');

  expect(device).toMatchObject({ name: 'Pixel', address: '10.77.0.2', revokedAt: null, outdated: false });
  expect(device).not.toHaveProperty('publicKey');
  expect(field(config, 'Address')).toBe('10.77.0.2/32');
  expect(field(config, 'DNS')).toBe('10.77.0.1');
  expect(field(config, 'Endpoint')).toBe('203.0.113.7:51820');
  expect(field(config, 'AllowedIPs')).toBe('10.77.0.1/32');
  expect(field(config, 'PublicKey')).toBe(db._serverKey!.publicKey);

  const devicePublic = wireguardPublicKey(field(config, 'PrivateKey')!);
  expect(db._devices[0].publicKey).toBe(devicePublic);
  expect(JSON.stringify(db._devices)).not.toContain(field(config, 'PrivateKey'));
  // The node's file now lets the device in, at its address only.
  expect(last().server).toContain(`PublicKey = ${devicePublic}\nAllowedIPs = 10.77.0.2/32`);
});

test('each device gets its own keys and address', async () => {
  const { service } = setup();
  const pixel = await service.addDevice('Pixel');
  const ipad = await service.addDevice('iPad');

  expect(ipad.device.address).toBe('10.77.0.3');
  expect(field(ipad.config, 'PrivateKey')).not.toBe(field(pixel.config, 'PrivateKey'));
});

test('revoking a device takes it out of the node file, and frees its address', async () => {
  const { db, service, last } = setup();
  const pixel = await service.addDevice('Pixel');
  await service.addDevice('iPad');

  expect(await service.revokeDevice(pixel.device.id)).toBe(true);
  expect(last().server).not.toContain(db._devices[0].publicKey);
  expect(last().server).toContain(db._devices[1].publicKey);

  const status = await service.status();
  expect(status.devices.map((d) => [d.name, d.revokedAt !== null])).toEqual([
    ['Pixel', true],
    ['iPad', false],
  ]);

  // With every other address in use, the Pixel's address is free again.
  for (let host = 4; host <= 254; host++) await db.addDevice(row(host));

  expect((await service.addDevice('Mac')).device.address).toBe('10.77.0.2');
});

test('a new device gets the free address that was used least recently', async () => {
  const { service, setNow } = setup();
  const pixel = await service.addDevice('Pixel');
  await service.addDevice('iPad');
  await service.revokeDevice(pixel.device.id);

  // 10.77.0.2 was freed a moment ago; 10.77.0.4 was never used.
  setNow(new Date(NOW.getTime() + 1000));
  expect((await service.addDevice('Mac')).device.address).toBe('10.77.0.4');
});

test('revoking an unknown or already revoked device changes nothing', async () => {
  const { service, written } = setup();
  const pixel = await service.addDevice('Pixel');
  await service.revokeDevice(pixel.device.id);
  const writes = written.length;

  expect(await service.revokeDevice(pixel.device.id)).toBe(false);
  expect(await service.revokeDevice('00000000-0000-0000-0000-000000000000')).toBe(false);
  expect(written).toHaveLength(writes);
});

test('without a public address, no device is added', async () => {
  const { db, service } = setup({ getEndpoint: async () => null });

  await expect(service.addDevice('Pixel')).rejects.toEqual(new OwnerTunnelError('no-endpoint'));
  expect(db._devices).toHaveLength(0);
});

test('a full tunnel refuses a new device', async () => {
  const { db, service } = setup();

  for (let host = 2; host <= 254; host++) {
    await db.addDevice(row(host));
  }

  await expect(service.addDevice('one more')).rejects.toEqual(new OwnerTunnelError('tunnel-full'));
});

test('when another add takes the address first, the device gets the next one', async () => {
  const { db, service } = setup();
  const addDevice = db.addDevice.bind(db);
  let raced = false;
  db.addDevice = async (data) => {
    if (!raced) {
      raced = true;
      await addDevice({ ...data, name: 'other', publicKey: generateWireguardKeyPair().publicKey });
      throw new TunnelAddressTakenError();
    }

    return addDevice(data);
  };

  expect((await service.addDevice('Pixel')).device.address).toBe('10.77.0.3');
});

test('when the file write fails, the new device is revoked, so it can never connect', async () => {
  const { db, files, service } = setup();
  files.fail = true;

  await expect(service.addDevice('Pixel')).rejects.toEqual(new OwnerTunnelError('write-failed'));
  expect(db._devices[0].revokedAt).not.toBeNull();
});

test('a revoke that the node can not write takes the tunnel down, and the status says so until a write works', async () => {
  const { files, errors, service } = setup();
  const pixel = await service.addDevice('Pixel');
  files.fail = true;

  await expect(service.revokeDevice(pixel.device.id)).rejects.toEqual(new OwnerTunnelError('write-failed'));
  // The no-device config failed too, so the node removed the files: wg0 goes down.
  expect(files.removed).toBe(1);
  expect(errors[0]).toContain('the tunnel is off');
  expect(await service.status()).toMatchObject({ writeFailed: true, applying: false });

  // status() tries again; once the write works, the file has no device.
  files.fail = false;
  const status = await service.status();
  expect(status.writeFailed).toBe(false);
  expect(files.written[files.written.length - 1].server).not.toContain('[Peer]');
});

test('when only the device list can not be read, the node writes a config with no device', async () => {
  const { db, files, service } = setup();
  await service.addDevice('Pixel');
  db.listDevices = async () => {
    throw new Error('database gone');
  };

  await expect(service.start()).rejects.toEqual(new OwnerTunnelError('write-failed'));
  expect(files.removed).toBe(0);
  expect(files.written[files.written.length - 1].server).not.toContain('[Peer]');
});

test('status gives the port, the endpoint, whether wg0 is up, and the node key fingerprint', async () => {
  const { db, service } = setup({ isTunnelUp: () => false, publicPort: 51821 });
  await service.start();

  expect(await service.status()).toEqual({
    running: false,
    applying: false,
    writeFailed: false,
    port: 51821,
    endpoint: ENDPOINT,
    nodeAddress: '10.77.0.1',
    hashDomain: 'ab12cd34',
    nodeKeyFingerprint: db._serverKey!.publicKey.slice(0, 8),
    devices: [],
  });
});

test('status says the tunnel applies changes only while the applied file is fresh and matches the last config', async () => {
  const { files, service, last, setNow } = setup();
  await service.start();
  const sum = configChecksum(last().server);
  const seconds = (date: Date) => new Date(Math.floor(date.getTime() / 1000) * 1000);

  files.applied = { checksum: sum, checkedAt: seconds(NOW) };
  expect((await service.status()).applying).toBe(true);

  // No file: the container never applied anything.
  files.applied = null;
  expect((await service.status()).applying).toBe(false);

  // A stale file: the container stopped, by a kill or the memory limit.
  files.applied = { checksum: sum, checkedAt: new Date(NOW.getTime() - 11_000) };
  expect((await service.status()).applying).toBe(false);

  // A wrong checksum gets 10 seconds to catch up, then counts as not applied.
  files.applied = { checksum: 'f'.repeat(64), checkedAt: seconds(NOW) };
  expect((await service.status()).applying).toBe(true);
  setNow(new Date(NOW.getTime() + 11_000));
  files.applied = { checksum: 'f'.repeat(64), checkedAt: new Date(NOW.getTime() + 10_000) };
  expect((await service.status()).applying).toBe(false);
});

test('a device whose config names another address, port, or subnet is marked as outdated', async () => {
  const { db, service } = setup();
  await db.addDevice(row(2));
  await db.addDevice(row(3, { endpointHost: '198.51.100.9' }));
  await db.addDevice(row(4, { endpointPort: 51821 }));
  await db.addDevice(row(5, { subnetBase: '10.88.0' }));
  const revoked = await db.addDevice(row(6, { endpointHost: '198.51.100.9' }));
  await db.revokeDevice(revoked.id);

  const outdated = (await service.status()).devices.map((d) => [d.address, d.outdated]);
  expect(outdated).toEqual([
    ['10.77.0.2', false],
    ['10.77.0.3', true],
    ['10.77.0.4', true],
    ['10.77.0.5', true],
    ['10.77.0.6', false],
  ]);
});

test('a new device stores the address, port, and subnet that its config names', async () => {
  const { db, service } = setup({ publicPort: 51821 });
  await service.addDevice('Pixel');

  expect(db._devices[0]).toMatchObject({ endpointHost: '203.0.113.7', endpointPort: 51821, subnetBase: '10.77.0' });
});

test('a stored node key that does not match its public key is refused', async () => {
  const { db, service } = setup();
  await service.start();
  db._serverKey = { ...db._serverKey!, publicKey: generateWireguardKeyPair().publicKey };

  const fresh = setup();
  fresh.db._serverKey = db._serverKey;
  await expect(fresh.service.start()).rejects.toEqual(new OwnerTunnelError('write-failed'));
  expect(fresh.errors[0]).toContain('does not match');
});

test('writes run one at a time, so the last file holds the last list', async () => {
  const { db, files, service, last } = setup();
  const [a, b, c] = await Promise.all([service.addDevice('a'), service.addDevice('b'), service.addDevice('c')]);
  // From here, each write is faster than the one before, so without the queue the older
  // list would land after the newer one.
  let delay = 50;
  let firstWriteStarted!: () => void;
  const started = new Promise<void>((resolve) => (firstWriteStarted = resolve));
  const write = files.write;
  files.write = async (texts) => {
    const wait = delay;
    delay = Math.max(0, delay - 40);
    firstWriteStarted();
    await new Promise((resolve) => setTimeout(resolve, wait));
    await write(texts);
  };

  const revokeA = service.revokeDevice(a.device.id);
  // The first write holds a list where c is still active.
  await started;
  await Promise.all([revokeA, service.revokeDevice(c.device.id)]);

  const active = db._devices.filter((d) => !d.revokedAt);
  expect(active.map((d) => d.id)).toEqual([b.device.id]);
  expect(last().server.match(/\[Peer\]/g)).toHaveLength(1);
  expect(last().server).toContain(active[0].publicKey);
});

test('two first calls at once make one node key', async () => {
  const { db, service } = setup();
  let saves = 0;
  const save = db.saveServerKey.bind(db);
  db.saveServerKey = async (key) => {
    saves++;
    await save(key);
  };

  await Promise.all([service.start(), service.addDevice('Pixel'), service.addDevice('iPad')]);
  expect(saves).toBe(1);
});
