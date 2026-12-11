// scripts/sign-guestbook-entry.ts
import * as postgresModule from 'postgres';
const postgres = (postgresModule as any).default || postgresModule;
import { signRequest } from '../gateway/server/src/crypto/signing.js';
import { decryptPrivateKey, type EncryptedData } from '../gateway/server/src/crypto/encryption.js';

async function main() {
  const args = process.argv.slice(2);
  const targetIndex = args.indexOf('--target');
  const messageIndex = args.indexOf('--message');

  if (targetIndex === -1 || messageIndex === -1) {
    console.error('Usage: npx tsx scripts/sign-guestbook-entry.ts --target <url> --message <message>');
    console.error(
      'Example: npx tsx scripts/sign-guestbook-entry.ts --target http://localhost:8081/guestbook/entries --message "Hello from peer!"',
    );
    process.exit(1);
  }

  const targetUrl = args[targetIndex + 1];
  const message = args[messageIndex + 1];

  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error('JWT_SECRET is required (used for private key decryption)');
  }

  console.log('Connecting to database...');
  const sql = postgres(databaseUrl);

  // Get node identity
  const [identity] = await sql`
    SELECT public_key, private_key_encrypted, encryption_iv
    FROM node_identity
    LIMIT 1
  `;

  if (!identity) {
    throw new Error('No node identity found. Has the gateway been started?');
  }

  await sql.end();

  console.log(`Found identity: ${identity.public_key.slice(0, 30)}...`);

  // Decrypt private key
  const encryptedData: EncryptedData = {
    encrypted: identity.private_key_encrypted,
    iv: identity.encryption_iv,
  };
  const privateKey = decryptPrivateKey(encryptedData, jwtSecret);

  // Sign the request
  const body = JSON.stringify({ body: message });
  const url = new URL(targetUrl);
  const path = url.pathname;

  console.log(`Signing request to ${path}...`);
  const headers = await signRequest('POST', path, body, privateKey, identity.public_key);

  console.log('Signature headers:');
  console.log(`  X-IDK-Signature: ${headers['X-IDK-Signature'].slice(0, 50)}...`);
  console.log(`  X-IDK-PublicKey: ${headers['X-IDK-PublicKey'].slice(0, 30)}...`);

  // Send the request
  console.log(`\nSending POST to ${targetUrl}...`);
  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    body,
  });

  console.log(`Response status: ${response.status}`);
  const responseBody = await response.text();

  try {
    console.log('Response:', JSON.stringify(JSON.parse(responseBody), null, 2));
  } catch {
    console.log('Response:', responseBody);
  }

  if (response.ok) {
    console.log('\nSuccess! Entry created.');
  } else {
    console.log('\nFailed to create entry.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
