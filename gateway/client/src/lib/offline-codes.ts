// What the road screen keeps on the phone for times it can not reach your node: your own
// code, to show a friend, and the friends' codes you added, to send later. Both live in
// the app's IndexedDB "config" store, next to the home address.

import { idbGet, idbSet } from './idb.ts';
import { parseCodeText } from './code-text.ts';

const MY_CODE_KEY = 'myCode';
const HELD_CODES_KEY = 'heldCodes';

/** Your own code text, and when the phone saved it from a sign-in. */
export interface SavedCode {
  codeText: string;
  savedAt: string;
}

/** A friend's code that the phone holds until it can send it to your node. */
export interface HeldCode {
  codeText: string;
  nickname: string;
  heldAt: string;
}

/**
 * Read your saved code, or null when there is none or storage is closed (private mode).
 * Used by the road screen at start, before sign-in answers.
 *
 * @complexity O(1)
 */
export async function loadMyCode(): Promise<SavedCode | null> {
  try {
    return (await idbGet<SavedCode>('config', MY_CODE_KEY)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Save your code from a sign-in, so the road screen can show it with no connection.
 *
 * @complexity O(1)
 */
export async function saveMyCode(codeText: string, now: Date = new Date()): Promise<void> {
  try {
    await idbSet('config', MY_CODE_KEY, { codeText, savedAt: now.toISOString() } satisfies SavedCode);
  } catch {
    // The live code still shows; only the offline copy is lost.
  }
}

/**
 * Read the friends' codes that wait for your node, oldest first.
 *
 * @complexity O(n) in the number of held codes
 */
export async function loadHeldCodes(): Promise<HeldCode[]> {
  try {
    return (await idbGet<HeldCode[]>('config', HELD_CODES_KEY)) ?? [];
  } catch {
    return [];
  }
}

/**
 * Hold a friend's code until the phone reaches your node. A second scan of the same node
 * code replaces the first, so a fresh address wins. Returns the new list.
 *
 * @complexity O(n) in the number of held codes
 */
export async function holdCode(codeText: string, nickname: string, now: Date = new Date()): Promise<HeldCode[]> {
  const nodeCode = parseCodeText(codeText)?.nodeCode;
  const others = (await loadHeldCodes()).filter((held) => parseCodeText(held.codeText)?.nodeCode !== nodeCode);
  const list = [...others, { codeText, nickname, heldAt: now.toISOString() }];

  await idbSet('config', HELD_CODES_KEY, list);
  return list;
}

/**
 * Stop holding a code: your node answered it, or you removed it. Returns the new list.
 *
 * @complexity O(n) in the number of held codes
 */
export async function dropHeldCode(codeText: string): Promise<HeldCode[]> {
  const list = (await loadHeldCodes()).filter((held) => held.codeText !== codeText);

  try {
    await idbSet('config', HELD_CODES_KEY, list);
  } catch {
    // The code shows again at the next start; sending it twice gives "already added".
  }

  return list;
}
