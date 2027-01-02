// The road screen on the public apps door (D18 on Owner access). In the easy mode, the bare
// Duck DNS name serves the app (PWA) under /admin/, because the app is built for that path.
// It serves only the app's files: the admin API is never on this door. The page it sends
// carries a mark that tells the app it is on this door, so the app shows only the road screen
// and never calls the admin API.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';

/** Where the road screen answers on the bare Duck DNS name. The app's Vite base is `/admin/`. */
export const ROAD_SCREEN_PATH = '/admin/';

/**
 * The mark in the page that tells the app it is the road screen on the public apps door.
 * The client reads it (lib/road-only.ts). A test checks the two names match.
 */
export const ROAD_SCREEN_META_NAME = 'idk-road-screen';
const ROAD_SCREEN_META = `<meta name="${ROAD_SCREEN_META_NAME}" content="apps-door">`;

// The page itself, which the door sends with the mark for every path that is not a file.
const INDEX_FILE = 'index.html';

// Vite gives each built file under assets/ a new name when it changes, so a browser may keep it.
const ASSETS_PREFIX = 'assets/';
const ASSET_MAX_AGE = '365d';

// The page's policy. Only the app's own scripts run, and the app talks only to this name.
// React sets some styles in the markup, so inline styles are allowed.
const ROAD_SCREEN_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/**
 * The app's page with the road screen's mark at the start of its head.
 *
 * @complexity O(n) where n is the length of the page
 */
function _withRoadMark(html: string): string {
  const head = /<head[^>]*>/i.exec(html);

  if (!head) return ROAD_SCREEN_META + html;

  const end = head.index + head[0].length;

  return html.slice(0, end) + ROAD_SCREEN_META + html.slice(end);
}

/**
 * Every file of the built app, as a path under its folder with `/` between parts, except the
 * page itself. Only these paths are sent as files; every other path gets the page.
 *
 * @complexity O(n) where n is the number of files
 */
async function _appFiles(root: string): Promise<Set<string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });

  return new Set(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter((path) => path !== INDEX_FILE),
  );
}

export interface RoadScreenOptions {
  /** The built admin client. */
  staticDir: string;
}

/**
 * Send the app's page, marked as the road screen, under the page's policy. The browser must
 * ask again each time, so a new build reaches the phone.
 *
 * @complexity O(1)
 */
function _sendRoadPage(reply: FastifyReply, html: string): FastifyReply {
  return reply
    .header('content-security-policy', ROAD_SCREEN_POLICY)
    .header('cache-control', 'no-cache')
    .type('text/html; charset=utf-8')
    .send(html);
}

/**
 * Serve the road screen: `/` and `/admin` go to `/admin/`, a file of the built app is sent as
 * it is, and every other path under `/admin/` gets the page with the road screen's mark.
 * The caller registers this in a scope that answers only at the bare Duck DNS name in the
 * easy mode. Used by buildPublicAppsDoor.
 *
 * @complexity O(1) to register; the file list and the page are read once
 */
export async function registerRoadScreen(app: FastifyInstance, options: RoadScreenOptions): Promise<void> {
  const { staticDir } = options;
  let files: Promise<Set<string>> | null = null;
  let page: Promise<string> | null = null;

  // Only reply.sendFile: the routes below choose which paths are files.
  await app.register(fastifyStatic, { root: staticDir, serve: false });

  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer');
  });

  app.get('/', async (_request, reply) => reply.redirect(ROAD_SCREEN_PATH));
  app.get('/admin', async (_request, reply) => reply.redirect(ROAD_SCREEN_PATH));

  app.get(`${ROAD_SCREEN_PATH}*`, async (request, reply) => {
    const path = (request.params as { '*': string })['*'];

    try {
      files ??= _appFiles(staticDir);
      page ??= readFile(join(staticDir, INDEX_FILE), 'utf8').then(_withRoadMark);

      if ((await files).has(path)) {
        const options = path.startsWith(ASSETS_PREFIX) ? { maxAge: ASSET_MAX_AGE, immutable: true } : {};

        return reply.sendFile(path, staticDir, options);
      }

      return _sendRoadPage(reply, await page);
    } catch (err) {
      // A new build may come later: read again on the next request.
      files = null;
      page = null;
      request.log.error({ err }, 'public apps door: the road screen could not be read');
      return reply.status(404).send({ error: 'Not found' });
    }
  });
}

// Implementation details exposed for unit testing
export const _test = { withRoadMark: _withRoadMark };
