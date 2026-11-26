/**
 * Downloads an encrypted report and opens it on this machine. Only the report id reaches the
 * server; the key from `#k=` is used here and nowhere else (D10).
 */
import { fromBase64url } from '../engine/base64url.ts';
import { MAX_ENVELOPE_BYTES, readEnvelope } from '../engine/envelope.ts';
import { parseManifest, type ReportManifest } from '../engine/report-schema.ts';
import { problems } from './errors.ts';
import type { ReportLink } from './link.ts';
import { splitAttachments, splitJsonSegment, type ReplayBlobs } from './payload.ts';

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Same cap as the viewer: a hostile report cannot inflate into gigabytes of JSON. */
const MAX_JSON_BYTES = 4 * 1024 * 1024;

export type Download = {
  bytes: Uint8Array;
  expiresAt: string | null;
  /** `server`: a Team workspace also holds the key. */
  custody: 'none' | 'server';
};

export type DecryptedReport = {
  manifest: ReportManifest;
  image: Uint8Array | null;
  replay: ReplayBlobs | null;
};

/** A copy backed by a plain ArrayBuffer, which Web Crypto and Blob accept everywhere. */
const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > max) return null;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return concat(chunks, total);
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function errorName(response: Response): Promise<string | null> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof body.error === 'string'
    ? body.error
    : null;
}

/** GET of the encrypted file, with the API's status codes turned into friendly problems. */
export async function downloadReport(fetcher: Fetcher, link: ReportLink): Promise<Download> {
  let response: Response;
  try {
    response = await fetcher(link.downloadUrl, {
      headers: { accept: 'application/octet-stream' },
    });
  } catch (error) {
    throw problems.network(error instanceof Error ? error.message : 'the request failed');
  }
  if (response.status === 404) throw problems.notFound();
  if (response.status === 429) throw problems.rateLimited();
  if (response.status === 410) {
    throw (await errorName(response)) === 'removed' ? problems.removed() : problems.expired();
  }
  if (!response.ok) throw problems.server(response.status);
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(response, MAX_ENVELOPE_BYTES);
  } catch (error) {
    throw problems.network(error instanceof Error ? error.message : 'the download was cut');
  }
  if (!bytes) throw problems.tooLarge();
  return {
    bytes,
    expiresAt: response.headers.get('x-report-expires-at'),
    custody: response.headers.get('x-report-key-custody') === 'server' ? 'server' : 'none',
  };
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([own(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_JSON_BYTES) {
        await reader.cancel();
        throw problems.tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'ReportError') throw error;
    throw problems.invalid();
  }
  return concat(chunks, total);
}

/** AES-256-GCM with the first 6 bytes as AAD, then the manifest, screenshot and replay. */
export async function decryptReport(bytes: Uint8Array, keyText: string): Promise<DecryptedReport> {
  const raw = fromBase64url(keyText);
  if (!raw || raw.length !== 32) throw problems.wrongKey();
  const read = readEnvelope(bytes);
  if (!read.ok) throw read.problem === 'too_large' ? problems.tooLarge() : problems.invalid();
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
    throw problems.wrongKey();
  }

  const parts = splitJsonSegment(plain);
  if (!parts) throw problems.invalid();
  let json = parts.json;
  if (envelope.gzip) json = await gunzip(json);
  else if (json.length > MAX_JSON_BYTES) throw problems.tooLarge();

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw problems.invalid();
  }
  const manifest = parseManifest(value);
  if (!manifest) throw problems.invalid();
  return { manifest, ...splitAttachments(parts.rest, manifest) };
}
