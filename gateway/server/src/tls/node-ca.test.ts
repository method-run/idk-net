import { test, expect } from 'vitest';
import { createServer } from 'node:https';
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { generateNodeCa, nodeLeafIsFor, signNodeLeaf, _test } from './node-ca.js';
import { DOOR_TLS_OPTIONS, PEER_CLIENT_TLS_OPTIONS } from './policy.js';

const NAME = 'node.abcd1234.idknet';

test('the node CA is ML-DSA-87, and it signs a leaf for the .idknet name', () => {
  const { ca, leaf } = generateNodeCa(NAME, 'alice');
  const caCert = new X509Certificate(ca.certPem);
  const leafCert = new X509Certificate(leaf.certPem);

  expect(caCert.publicKey.asymmetricKeyType).toBe('ml-dsa-87');
  expect(caCert.ca).toBe(true);
  expect(caCert.verify(caCert.publicKey)).toBe(true);
  expect(leafCert.ca).toBe(false);
  expect(leafCert.checkIssued(caCert)).toBe(true);
  expect(leafCert.verify(caCert.publicKey)).toBe(true);
  expect(leafCert.checkHost(NAME)).toBe(NAME);
});

test("a friend's node that pins the node CA connects to a door that sends the leaf", async () => {
  const { ca, leaf } = generateNodeCa(NAME, 'alice');
  const server = createServer({ ...DOOR_TLS_OPTIONS, cert: leaf.certPem, key: leaf.keyPem }, (_q, s) => s.end('ok'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const result = await new Promise<{ authorized: boolean; keyType?: string }>((resolve, reject) => {
      const socket = connect(
        { host: '127.0.0.1', port, servername: NAME, ca: ca.certPem, ...PEER_CLIENT_TLS_OPTIONS },
        () => {
          resolve({
            authorized: socket.authorized,
            keyType: socket.getPeerX509Certificate()?.publicKey.asymmetricKeyType,
          });
          socket.end();
        },
      );
      socket.on('error', reject);
    });

    expect(result).toEqual({ authorized: true, keyType: 'ml-dsa-87' });
  } finally {
    server.close();
  }
});

test('a serial is positive and minimal in DER: its first byte is 0x01 to 0x7f', () => {
  // A first byte of 0x00 made about one certificate in 256 unreadable.
  for (let i = 0; i < 5000; i++) {
    const first = _test.randomSerial()[0];

    expect(first).toBeGreaterThanOrEqual(0x01);
    expect(first).toBeLessThanOrEqual(0x7f);
  }
});

test('signNodeLeaf makes a new leaf under the same node CA, so friends who pin the CA need nothing new', () => {
  const { ca, leaf } = generateNodeCa('abcd1234.idknet', 'alice');
  const renamed = signNodeLeaf(ca, NAME);
  const caCert = new X509Certificate(ca.certPem);
  const renamedCert = new X509Certificate(renamed.certPem);

  expect(nodeLeafIsFor(leaf.certPem, NAME)).toBe(false);
  expect(nodeLeafIsFor(renamed.certPem, NAME)).toBe(true);
  expect(renamedCert.checkIssued(caCert)).toBe(true);
  expect(renamedCert.verify(caCert.publicKey)).toBe(true);
  expect(renamedCert.publicKey.asymmetricKeyType).toBe('ml-dsa-87');
  expect(renamedCert.validTo).toBe(caCert.validTo);
  expect(renamed.keyPem).not.toBe(leaf.keyPem);
});
