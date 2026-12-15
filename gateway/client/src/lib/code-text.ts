// The code text: what your QR code shows, and what you send to a friend far away.
// `IDK4:<node code>;<address>;<nickname>`. The node checks the code; the screen reads it
// only to say who you are about to add, and to catch your own code.

const CODE_TEXT_PATTERN = /IDK4:([A-Za-z0-9_-]{64});(https?:\/\/[^;\s]+);([^\s]*)/;

export interface CodeText {
  /** The whole `IDK4:` part, as the node takes it. */
  text: string;
  nodeCode: string;
  address: string;
  nickname: string;
}

/**
 * Find the code text in a scan or in a pasted message. Null when there is none.
 * The paste box accepts a whole message, so the code may sit inside other text.
 *
 * @complexity O(n) in the text length
 */
export function parseCodeText(text: string): CodeText | null {
  const match = CODE_TEXT_PATTERN.exec(text);

  if (!match) return null;

  try {
    return { text: match[0], nodeCode: match[1], address: match[2], nickname: decodeURIComponent(match[3]) };
  } catch {
    return null;
  }
}

/**
 * The message that "Share my code" sends.
 *
 * @complexity O(1)
 */
export function shareMessage(codeText: string): string {
  return `Add me on idk-net: ${codeText}`;
}
