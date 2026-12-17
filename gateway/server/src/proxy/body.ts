/**
 * Read a Node.js readable stream into raw bytes, with a size limit.
 * The relay forwards these bytes as they are, so a signed body is never changed.
 * Used by the inbound and outbound proxies (through readRelayBody in relay.ts).
 *
 * @complexity O(n) where n is body length
 */
export async function collectBodyBytes(
  stream: AsyncIterable<Buffer | string>,
  /** Maximum allowed body size in bytes. A larger body throws. */
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalLength = 0;

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalLength += buffer.length;

    if (totalLength > maxBytes) {
      throw new Error('Body too large');
    }

    chunks.push(buffer);
  }

  return Buffer.concat(chunks);
}

/**
 * Read a Node.js readable stream into a UTF-8 string, with a size limit.
 * Never use it for a body the relay forwards: decoding changes bytes that are not valid
 * UTF-8, and a signature over the body then fails. Used by the auth middleware, which
 * parses the body as JSON.
 *
 * @complexity O(n) where n is body length
 */
export async function collectBodyText(
  stream: AsyncIterable<Buffer | string>,
  /** Maximum allowed body size in bytes. A larger body throws. */
  maxBytes: number,
): Promise<string> {
  return (await collectBodyBytes(stream, maxBytes)).toString('utf-8');
}
