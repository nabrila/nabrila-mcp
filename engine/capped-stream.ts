/** Counts the bytes that arrive, including when the sender never gave a length. */
export async function readStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  max: number
): Promise<Uint8Array | 'too_large'> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      return 'too_large';
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
