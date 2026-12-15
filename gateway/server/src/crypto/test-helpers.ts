import { generateKeyPair, formatPublicKey } from './keys.js';
import { computeHashDomain } from './hash-domain.js';
import { computeNodeCode, formatCodeText, generateMldsaKeyPair } from './node-code.js';
import { createContactCard, signCard, type ContactCard, type SignedCard } from './contact-card.js';
import { signRequest, type NodeSigningKeys, type SignedHeaders } from './signing.js';
import { generateNodeCa } from '../tls/node-ca.js';
import { nodeLeafName } from '../proxy/idknet-host.js';
import { generateCa } from '../tls/custom-ca.js';

/** A whole test node: both keys, its node CA and leaf, and its card. */
export interface TestNode {
  publicKey: string;
  privateKey: Uint8Array;
  mldsaPublicKey: string;
  mldsaPrivateKeyDer: Uint8Array;
  hashDomain: string;
  nodeCode: string;
  nodeCa: ReturnType<typeof generateNodeCa>;
  personalCaPem: string;
  card: ContactCard;
  keys: NodeSigningKeys;
  /** Sign a request as this node, with both keys. */
  sign(method: string, path: string, body: string | null, timestamp?: number): Promise<SignedHeaders>;
  /** This node's card, signed. Overrides change the card before it is signed. */
  signedCard(overrides?: Partial<ContactCard>, issuedAt?: Date): Promise<SignedCard>;
  /** The code text that this node's QR code shows. */
  codeText(address?: string): string;
}

// The personal CA is the same for every test node: making a P-384 CA is slow, and no
// test checks it.
let sharedPersonalCa: Promise<string> | null = null;

/**
 * Make a test node with real keys. Used by every test that sends or checks cards and
 * node-to-node requests.
 *
 * @complexity O(1) plus key generation (about 10 ms)
 */
export async function createTestNode(options: { nickname?: string; endpoints?: string[] } = {}): Promise<TestNode> {
  const { publicKey: rawPublic, privateKey } = await generateKeyPair();
  const publicKey = formatPublicKey(rawPublic);
  const mldsa = generateMldsaKeyPair();
  const hashDomain = computeHashDomain(publicKey);
  const nickname = options.nickname ?? 'test-node';
  const nodeCa = generateNodeCa(nodeLeafName(hashDomain), nickname);

  sharedPersonalCa ??= generateCa('test personal CA').then((ca) => ca.certPem);

  const card = createContactCard({
    nickname,
    publicKey,
    mldsaPublicKey: mldsa.publicKey,
    endpoints: options.endpoints ?? ['https://203.0.113.1:8443'],
    caCertPem: await sharedPersonalCa,
    nodeCaCertPem: nodeCa.ca.certPem,
  });
  const keys: NodeSigningKeys = {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: publicKey,
    mldsaPrivateKeyDer: mldsa.privateKeyDer,
  };
  const nodeCode = computeNodeCode(publicKey, mldsa.publicKey);

  return {
    publicKey,
    privateKey,
    mldsaPublicKey: mldsa.publicKey,
    mldsaPrivateKeyDer: mldsa.privateKeyDer,
    hashDomain,
    nodeCode,
    nodeCa,
    personalCaPem: card.tls_ca,
    card,
    keys,
    sign: (method, path, body, timestamp) => signRequest(method, path, body, keys, timestamp),
    signedCard: (overrides = {}, issuedAt) =>
      signCard(
        { ...card, ...overrides },
        { ed25519PrivateKey: privateKey, mldsaPrivateKeyDer: mldsa.privateKeyDer },
        issuedAt,
      ),
    codeText: (address = card.endpoints[0]) => formatCodeText({ nodeCode, address, nickname }),
  };
}
