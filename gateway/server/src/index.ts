import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const GUESTBOOK_URL = process.env.GUESTBOOK_URL || 'http://localhost:3001';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const HOST = '0.0.0.0';

const app = buildApp({
  guestbookUrl: GUESTBOOK_URL,
  staticDir: STATIC_DIR,
});

app.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {

  if (err) {
    app.log.error(err);
    process.exit(1);
  }

  console.log(`Gateway listening at ${address}`);
});
