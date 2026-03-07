// Default max body size for proxy body accumulation (1 MB).
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/**
 * Read a Node.js readable stream into a UTF-8 string with size limit.
 * Prevents unbounded memory usage from large request bodies.
 * Used by inbound/outbound proxies and auth middleware for body collection.
 *
 * @complexity O(n) where n is body length
 */
async function _collectBody(
  stream: AsyncIterable<Buffer | string>,
  /** Maximum allowed body size in bytes. */
  maxBytes: number = DEFAULT_MAX_BODY_BYTES,
): Promise<string> {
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

  return Buffer.concat(chunks).toString('utf-8');
}

export { _collectBody as collectBody };

// Implementation details exposed for unit testing
export const _test = { collectBody: _collectBody };
