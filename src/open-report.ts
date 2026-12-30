/**
 * Downloads an encrypted report and opens it on this machine. Only the report id reaches the
 * server; the key from `#k=` is used here and nowhere else (D10).
 */
import { MAX_ENVELOPE_BYTES } from '../engine/envelope.ts';
import { openReport, type OpenedReport } from '../engine/report-crypto.ts';
import { problems } from './errors.ts';
import type { ReportLink } from './link.ts';

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export type Download = {
  bytes: Uint8Array;
  expiresAt: string | null;
};

export type DecryptedReport = OpenedReport;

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
  if (response.status === 404) throw link.fresh ? problems.notArrived() : problems.notFound();
  if (response.status === 429) throw problems.rateLimited();
  if (response.status === 410) {
    if ((await errorName(response)) === 'removed') throw problems.removed();
    // Sent days ago at most, so not expired: its row is written and its file is still on its way.
    throw link.fresh ? problems.notArrived() : problems.expired();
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
  };
}

/** The viewer and the MCP validate and open exactly the same bytes. */
export async function decryptReport(bytes: Uint8Array, keyText: string): Promise<DecryptedReport> {
  const result = await openReport(bytes, keyText);
  if (result.ok) return result.report;
  if (result.problem === 'key' || result.problem === 'decrypt') throw problems.wrongKey();
  if (result.problem === 'too_large' || bytes.length > MAX_ENVELOPE_BYTES)
    throw problems.tooLarge();
  throw problems.invalid();
}
