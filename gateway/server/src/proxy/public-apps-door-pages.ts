// The public apps door's own pages: the device check, the trust page, and short message
// pages. Each page is one HTML document with its own script, under a strict policy: only the
// page's own script (and jsQR from this door, for the scanner) runs, and it talks only to
// this name. Every value written into a page is escaped for where it goes.
import { randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { DEVICE_RPC_APPS_PATH } from '../device-rpc/routes.js';

// The door's own paths. Apps do not use a path that starts with a dot folder like this one,
// so the door can keep it on every app name.
export const DOOR_PATH_PREFIX = '/.idk-door/';
export const CHECK_PATH = `${DOOR_PATH_PREFIX}check`;
export const CODE_PATH = `${DOOR_PATH_PREFIX}code`;
export const CALLBACK_PATH = `${DOOR_PATH_PREFIX}callback`;
export const TRUST_PATH = `${DOOR_PATH_PREFIX}trust`;
export const ENROLL_PATH = `${DOOR_PATH_PREFIX}enroll`;
export const JSQR_PATH = `${DOOR_PATH_PREFIX}jsqr.js`;

/**
 * Where the admin page keeps the device key in the browser (client lib/idb.ts and
 * lib/device-key.ts). The pages here use the same names, so a key made on either one works
 * on both. A test checks these against the client's code.
 */
export const PWA_KEY_STORE = {
  dbName: 'idknet-pwa',
  dbVersion: 1,
  stores: ['credential', 'config'],
  keyStore: 'credential',
  keyName: 'device-key',
} as const;

/** What the trust page says when a code does not work. A used code can mean someone else used it. */
export const CODE_USED_MESSAGE =
  'This code was used already, or it ran out. Make a new code on your admin page at home. ' +
  'If you did not use this code, someone else may have: check Trusted devices, and revoke any device you do not know.';

/** What the check page says when the device's clock is off, or the signature does not check out. */
export const CLOCK_MESSAGE = "Your device's clock may be wrong. Check the date and time, then open the app again.";

/** What the trust page says when the camera does not work. */
export const NO_CAMERA_MESSAGE = 'The camera is not available. Type the code instead.';

const NO_SCRIPT_MESSAGE = 'This page needs JavaScript to check your device.';
const CHECK_FAILED_MESSAGE = 'The device check did not work. Open the app again.';
const TRUST_FAILED_MESSAGE = 'That did not work. Try again.';
const NOT_A_CODE_MESSAGE = 'That QR code is not an enrollment code. Scan the code from your admin page.';

// The path to go on to after the trust page is the device check, with only these characters
// in its query, so nothing in it can mean more than a path, or the road screen.
const TRUST_NEXT_PATTERN = /^(\/\.idk-door\/check(\?[A-Za-z0-9/?=&%._~+-]*)?|\/admin\/)$/;
const TRUST_NEXT_MAX_LENGTH = 2048;

// The characters that could end a script or start markup, and the two line ends JavaScript
// reads as new lines inside a string.
const SCRIPT_UNSAFE = /[<>&\u2028\u2029]/g;
const HTML_UNSAFE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const PAGE_STYLE =
  'body{font-family:system-ui,sans-serif;margin:1rem;max-width:32rem;line-height:1.4}' +
  'input,button{min-height:44px;font-size:16px;box-sizing:border-box}' +
  'label{display:block;margin:.75rem 0}input{display:block;width:100%}' +
  'button{margin:.25rem .5rem .25rem 0;padding:0 1rem}video{width:100%;max-height:50vh}';

/**
 * A value as a JavaScript literal that is safe inside an inline script: JSON, with `<`, `>`,
 * `&`, and the two line separators written as `\u` escapes.
 *
 * @complexity O(n) where n is the length of the JSON
 */
export function scriptValue(value: unknown): string {
  return JSON.stringify(value).replace(SCRIPT_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * Text that is safe inside HTML text or a quoted attribute.
 *
 * @complexity O(n) where n is the length of the text
 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML_UNSAFE[c]);
}

/**
 * The page to go to after the trust page, if it is the device check or the road screen on
 * this name, or null.
 *
 * @complexity O(n) where n is the length of the path
 */
export function safeTrustNext(next: unknown): string | null {
  if (typeof next !== 'string' || next.length > TRUST_NEXT_MAX_LENGTH) return null;

  return TRUST_NEXT_PATTERN.test(next) ? next : null;
}

/**
 * The enrollment code in a scanned QR code: the admin page's enroll link or trust link (its
 * `code`), or a bare code. Null when it is neither. It runs in the trust page too, written
 * out with toString, so it must use nothing but itself and the browser's URL.
 *
 * @complexity O(n) where n is the length of the text
 */
export function codeFromScan(text: string): string | null {
  const trimmed = text.trim();

  if (/^[A-Za-z0-9_-]{6,64}$/.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    const isLink = url.pathname.endsWith('/enroll') || url.pathname === '/.idk-door/trust';
    const code = url.searchParams.get('code');

    return (url.protocol === 'https:' || url.protocol === 'http:') && isLink && code ? code : null;
  } catch {
    return null;
  }
}

/** One page: its title, its body markup, and an optional script. */
interface PageParts {
  title: string;
  body: string;
  script?: string;
}

/**
 * The whole HTML document for a page, with its style and script under the page's nonce.
 *
 * @complexity O(n) where n is the length of the page
 */
function _document(nonce: string, parts: PageParts): string {
  const safeNonce = escapeHtml(nonce);

  return (
    '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${escapeHtml(parts.title)}</title><style nonce="${safeNonce}">${PAGE_STYLE}</style>` +
    parts.body +
    (parts.script ? `<script nonce="${safeNonce}">${parts.script}</script>` : '') +
    '</html>'
  );
}

/**
 * A page with one short message and no script.
 *
 * @complexity O(n) where n is the length of the text
 */
export function messagePage(title: string, text: string): (nonce: string) => string {
  return (nonce) => _document(nonce, { title, body: `<p>${escapeHtml(text)}</p>` });
}

/** The page for a code that ran out or was used. */
export const CODE_GONE_PAGE = messagePage('Link ran out', 'This link ran out. Open the app again.');

/** The page for a device that you revoked after the check. Sending it to the check again would loop. */
export const DEVICE_REVOKED_PAGE = messagePage(
  'Device not trusted',
  'This device is not trusted any more. To use it again, trust it again with a new code from your admin page at home.',
);

// The script part that opens this device's key store. Shared by the check and the trust page.
const OPEN_KEY_STORE = `const KEYS = ${scriptValue(PWA_KEY_STORE)};`;

// The script part that sends a request signed by the device key, the same way as the road
// screen (client lib/device-rpc.ts). Shared by the check and the trust page.
const SIGNED_FETCH = `const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const signedFetch = async (key, method, path, body) => {
    const ts = Date.now();
    const nonce = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
    const bodyHash = body === null ? '' : hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
    const signed = [method, path, ts, nonce, bodyHash].join('\\n');
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, new TextEncoder().encode(signed));
    const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', key.publicKey));
    const headers = {
      'x-device-signature': hex(signature),
      'x-device-public-key': jwk,
      'x-device-timestamp': String(ts),
      'x-device-nonce': nonce,
    };
    if (body !== null) headers['content-type'] = 'application/json';
    return fetch(path, { method, headers, body: body === null ? undefined : body });
  };`;

/**
 * The device check page at the bare Duck DNS name. Its script reads this device's key, which
 * the trust page or the admin page made for this name, signs a request for a code, and
 * follows the answer. With no key, or a key the node does not know, it goes to the trust page
 * first. The key never leaves the browser.
 *
 * @complexity O(1)
 */
export function checkPage(nonce: string): string {
  const script = `(async () => {
  const say = (text) => { document.getElementById('msg').textContent = text; };
  ${OPEN_KEY_STORE}
  ${SIGNED_FETCH}
  const CLOCK = ${scriptValue(CLOCK_MESSAGE)};
  const FAILED = ${scriptValue(CHECK_FAILED_MESSAGE)};
  const toTrust = () => location.replace(${scriptValue(TRUST_PATH)} + '?next=' + encodeURIComponent(location.pathname + location.search));
  try {
    const query = new URLSearchParams(location.search);
    const body = JSON.stringify({ host: query.get('host') || '', next: query.get('next') || '/' });
    const key = await new Promise((resolve) => {
      const open = indexedDB.open(KEYS.dbName);
      // No key store on this name: stop, and leave no empty store behind.
      open.onupgradeneeded = () => open.transaction.abort();
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(KEYS.keyStore)) { db.close(); resolve(null); return; }
        const get = db.transaction(KEYS.keyStore).objectStore(KEYS.keyStore).get(KEYS.keyName);
        get.onsuccess = () => resolve(get.result || null);
        get.onerror = () => resolve(null);
      };
    });
    if (!key) { toTrust(); return; }
    const res = await signedFetch(key, 'POST', ${scriptValue(CODE_PATH)}, body);
    if (res.status === 401) {
      const reason = (await res.json().catch(() => ({}))).reason;
      if (reason === 'unknown-device') { toTrust(); return; }
      say(reason === 'bad-time' || reason === 'bad-signature' ? CLOCK : FAILED);
      return;
    }
    if (!res.ok) { say(FAILED); return; }
    location.replace((await res.json()).url);
  } catch {
    say(FAILED);
  }
})();`;

  return _document(nonce, {
    title: 'Checking your device',
    body:
      `<noscript><p>${escapeHtml(NO_SCRIPT_MESSAGE)}</p></noscript>` +
      '<p id="msg" role="status">Checking your device…</p>',
    script,
  });
}

/**
 * The trust page at the bare Duck DNS name. You scan the QR code from your admin page, or
 * type the code. The script makes this device's key, which can sign but never leave the
 * browser, redeems the code, keeps the key for this name, and goes on to `next`. With no
 * `next` and the road screen on, it links to the road screen and, with a call signed by the
 * new key, to each of your apps.
 *
 * @complexity O(1)
 */
export function trustPage(
  nonce: string,
  next: string | null,
  /** True when the door serves the road screen and its signed calls at this name. */
  roadScreen = false,
): string {
  const script = `(() => {
  const form = document.getElementById('trust');
  const video = document.getElementById('preview');
  const scanButton = document.getElementById('scan');
  const stopButton = document.getElementById('stop');
  const say = (text) => { document.getElementById('msg').textContent = text; };
  ${OPEN_KEY_STORE}
  ${SIGNED_FETCH}
  const NEXT = ${scriptValue(next)};
  const ROAD = ${scriptValue(roadScreen)};
  const APPS = ${scriptValue(DEVICE_RPC_APPS_PATH)};
  const USED = ${scriptValue(CODE_USED_MESSAGE)};
  const FAILED = ${scriptValue(TRUST_FAILED_MESSAGE)};
  const NO_CAMERA = ${scriptValue(NO_CAMERA_MESSAGE)};
  const NOT_A_CODE = ${scriptValue(NOT_A_CODE_MESSAGE)};
  const JSQR = ${scriptValue(JSQR_PATH)};
  const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
  const codeFromScan = ${codeFromScan.toString()};
  form.elements.code.value = new URLSearchParams(location.search).get('code') || '';

  // The scanner: the browser's own QR reader when it has one, and jsQR from this door when not.
  let stream = null;
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = true;
    stopButton.hidden = true;
    scanButton.hidden = false;
  };
  const loadJsQR = () => window.jsQR ? Promise.resolve(window.jsQR) : new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = JSQR;
    tag.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('no jsQR')));
    tag.onerror = reject;
    document.head.appendChild(tag);
  });
  const makeReader = async () => {
    if ('BarcodeDetector' in window) {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      return async () => ((await detector.detect(video))[0] || {}).rawValue || null;
    }
    const jsQR = await loadJsQR();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    return async () => {
      if (!context || !video.videoWidth) return null;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      context.drawImage(video, 0, 0);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(image.data, image.width, image.height);
      return found ? found.data : null;
    };
  };
  scanButton.addEventListener('click', async () => {
    say('');
    let read;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream;
      video.hidden = false;
      stopButton.hidden = false;
      scanButton.hidden = true;
      await video.play();
      read = await makeReader();
    } catch {
      stop();
      say(NO_CAMERA);
      return;
    }
    const tick = async () => {
      if (!stream) return;
      let text = null;
      try { text = await read(); } catch { text = null; }
      const code = text ? codeFromScan(text) : null;
      if (code) {
        stop();
        form.elements.code.value = code;
        form.requestSubmit();
        return;
      }
      if (text) say(NOT_A_CODE);
      timer = setTimeout(tick, 250);
    };
    void tick();
  });
  stopButton.addEventListener('click', stop);

  // The same store and names as the admin page.
  const keep = (keyPair) => new Promise((resolve, reject) => {
    const open = indexedDB.open(KEYS.dbName, KEYS.dbVersion);
    open.onupgradeneeded = () => {
      for (const name of KEYS.stores) {
        if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const put = open.result.transaction(KEYS.keyStore, 'readwrite').objectStore(KEYS.keyStore).put(keyPair, KEYS.keyName);
      put.onsuccess = () => resolve();
      put.onerror = () => reject(put.error);
    };
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    say('Trusting this device…');
    try {
      const made = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']);
      const pkcs8 = await crypto.subtle.exportKey('pkcs8', made.privateKey);
      const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, P256, false, ['sign']);
      const publicKeyJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', made.publicKey));
      const res = await fetch(${scriptValue(ENROLL_PATH)}, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: form.elements.code.value, nickname: form.elements.nickname.value, publicKeyJwk }),
      });
      if (!res.ok) {
        const answer = await res.json().catch(() => ({}));
        say(res.status === 403 ? USED : answer.message || FAILED);
        return;
      }
      const key = { publicKey: made.publicKey, privateKey };
      await keep(key);
      if (NEXT) { location.replace(NEXT); return; }
      if (!ROAD) { say('This device is trusted. Open your app again.'); return; }
      say('This device is trusted.');
      await showLinks(key);
    } catch {
      say(FAILED);
    }
  });

  // After a trust with nowhere to go on to: the road screen, and each of your apps. The list
  // needs a signed call, so the new key signs it at once. Links are made with the DOM, so a
  // name can never be markup.
  const showLinks = async (key) => {
    form.hidden = true;
    scanButton.hidden = true;
    document.getElementById('done').hidden = false;
    try {
      const res = await signedFetch(key, 'GET', APPS, null);
      if (!res.ok) return;
      const { apps } = await res.json();
      const list = document.getElementById('apps');
      for (const app of Array.isArray(apps) ? apps : []) {
        if (typeof app.name !== 'string' || typeof app.url !== 'string' || !app.url.startsWith('https://')) continue;
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = app.url;
        link.textContent = 'Open ' + app.name;
        item.append(link);
        list.append(item);
      }
      document.getElementById('apps-title').hidden = list.children.length === 0;
    } catch {
      // The road screen link is enough: it lists your apps too.
    }
  };
})();`;

  return _document(nonce, {
    title: 'Trust this device',
    body:
      '<h1>Trust this device</h1>' +
      `<noscript><p>${escapeHtml(NO_SCRIPT_MESSAGE)}</p></noscript>` +
      '<p>Make a code on your admin page at home, under Settings, Trusted devices. Scan its QR code here, or type the code.</p>' +
      '<button type="button" id="scan">Scan the code</button><button type="button" id="stop" hidden>Stop</button>' +
      '<video id="preview" hidden playsinline muted></video>' +
      '<form id="trust">' +
      '<label>Code <input name="code" required autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
      '<label>Name for this device <input name="nickname" required maxlength="64"></label>' +
      '<button type="submit">Trust this device</button></form>' +
      '<p id="msg" role="status"></p>' +
      (roadScreen ? DONE_LINKS : ''),
    script,
  });
}

// What the trust page shows after a trust with nowhere to go on to. The script fills the apps.
const DONE_LINKS =
  '<section id="done" hidden>' +
  '<p><a href="/">Open your road screen</a>. There, install this app from your browser\'s menu.</p>' +
  '<h2 id="apps-title" hidden>Your apps</h2><ul id="apps"></ul></section>';

/**
 * Send one of the door's pages: a fresh nonce, the strict policy, and no caching, sniffing,
 * or referrer. Used for every page the door sends.
 *
 * @complexity O(n) where n is the length of the page
 */
export function sendPage(reply: FastifyReply, status: number, page: (nonce: string) => string): FastifyReply {
  const nonce = randomBytes(16).toString('base64');

  return reply
    .status(status)
    .header(
      'content-security-policy',
      `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; ` +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'no-store')
    .header('referrer-policy', 'no-referrer')
    .type('text/html; charset=utf-8')
    .send(page(nonce));
}
