/** Opens an NBR1 report locally. The key from the link never travels to the server (D10). */
import { readStream } from './capped-stream';
import { fromBase64url } from './base64url';
import { readEnvelope, splitMedia, splitPayload, type ReplayBlobs } from './envelope';
import { parseManifest, type ReportManifest } from './report-schema';

/** A report that inflates past this is refused, so a hostile one cannot fill memory. */
const MAX_JSON_BYTES = 4 * 1024 * 1024;

export type OpenProblem = 'key' | 'envelope' | 'decrypt' | 'payload' | 'too_large' | 'manifest';

export type OpenedReport = {
  manifest: ReportManifest;
  image: Uint8Array | null;
  replay: ReplayBlobs | null;
};

/** A copy backed by a plain ArrayBuffer, the only kind Web Crypto and Blob accept. */
const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

async function gunzip(bytes: Uint8Array): Promise<Uint8Array | 'too_large' | null> {
  const stream = new Blob([own(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  try {
    return await readStream(stream.getReader(), MAX_JSON_BYTES);
  } catch {
    return null;
  }
}

export async function openReport(
  bytes: Uint8Array,
  keyText: string
): Promise<{ ok: true; report: OpenedReport } | { ok: false; problem: OpenProblem }> {
  const raw = fromBase64url(keyText);
  if (!raw || raw.length !== 32) return { ok: false, problem: 'key' };
  const read = readEnvelope(bytes);
  if (!read.ok) return { ok: false, problem: 'envelope' };
  const { envelope } = read;

  let plain: Uint8Array;
  try {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: own(envelope.iv), additionalData: own(envelope.aad), tagLength: 128 },
      key,
      own(envelope.sealed)
    );
    plain = new Uint8Array(decrypted);
  } catch {
    return { ok: false, problem: 'decrypt' };
  }

  const parts = splitPayload(plain);
  if (!parts.ok) return { ok: false, problem: 'payload' };
  let json: Uint8Array = parts.json;
  if (envelope.gzip) {
    const inflated = await gunzip(parts.json);
    if (inflated === 'too_large') return { ok: false, problem: 'too_large' };
    if (!inflated) return { ok: false, problem: 'payload' };
    json = inflated;
  } else if (json.length > MAX_JSON_BYTES) {
    return { ok: false, problem: 'too_large' };
  }

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    return { ok: false, problem: 'manifest' };
  }
  const manifest = parseManifest(value);
  if (!manifest) return { ok: false, problem: 'manifest' };
  // The manifest says where the screenshot ends and the replay starts.
  const { image, replay } = splitMedia(parts.media, manifest);
  return { ok: true, report: { manifest, image, replay } };
}
