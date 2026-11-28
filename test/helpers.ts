/** Builds real NBR1 envelopes in the tests, the way the Flutter SDK seals them. */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type ServerDeps } from '../src/server.ts';

export type Vector = {
  name: string;
  keyB64url: string;
  envelopeB64: string;
  expect:
    | { ok: true; manifest: Record<string, unknown>; imageB64: string | null }
    | { ok: false; problem: string };
};

// In the monorepo these are links to packages/nabrila/test/vectors/ and static/; the public
// mirror carries copies.
const fixtures = new URL('./fixtures/', import.meta.url);
export const vectors = (
  JSON.parse(readFileSync(new URL('vectors.json', fixtures), 'utf8')) as {
    vectors: Vector[];
  }
).vectors;
export const exampleReport = new Uint8Array(readFileSync(new URL('example-report.nbr', fixtures)));

export const b64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));

/** 1×1 PNG, the same one the vectors carry. */
export const PNG = b64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
);
/** SOI, an APP0 segment and a baseline SOF0 (10×20, 8-bit), then `fill`: the viewer measures it. */
export const jpeg = (fill: number, length = 40) => {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 20, 0x00, 10];
  return new Uint8Array([
    ...head,
    ...sof,
    ...Array.from({ length: length - head.length - sof.length }, () => fill),
  ]);
};
export const mp4 = (length = 64) => {
  const out = new Uint8Array(length);
  out.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ....ftypisom
  return out;
};

export const KEY = 'EBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8';
export const OTHER_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
export const REPORT_ID = 'Zm9vYmFyYmF6cXV4cXV1eDEy';

/** `[u32 json_length][gzip json][png][blobs…]`, sealed with AES-256-GCM and AAD = bytes 0..5. */
export async function seal(
  manifest: unknown,
  png: Uint8Array | null,
  blobs: Uint8Array[] = [],
  keyB64url = KEY
): Promise<Uint8Array> {
  const json = gzipSync(Buffer.from(JSON.stringify(manifest)));
  const parts = [json, ...(png ? [png] : []), ...blobs];
  const plain = new Uint8Array(4 + parts.reduce((n, p) => n + p.length, 0));
  new DataView(plain.buffer).setUint32(0, json.length, false);
  let at = 4;
  for (const part of parts) {
    plain.set(part, at);
    at += part.length;
  }
  const head = new Uint8Array([0x4e, 0x42, 0x52, 0x31, 0x01, 0x01]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = new Uint8Array(Buffer.from(keyB64url, 'base64url'));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, plain)
  );
  return new Uint8Array([...head, ...iv, ...sealed]);
}

export const baseManifest = {
  schemaVersion: 1,
  capturedAt: '2026-11-26T14:03:07.120Z',
  note: 'The Pay button does nothing after choosing the card',
  kind: 'bug',
  element: {
    xNorm: 0.5,
    yNorm: 0.91,
    widget: 'ElevatedButton',
    label: 'Pay',
    source: { file: 'lib/checkout/pay_button.dart', line: 42, column: 7 },
  },
  context: { user: 'test-42', environment: 'staging', beta: true },
  app: {
    appName: 'Shop Demo',
    appVersion: '2.4.0',
    buildNumber: '118',
    flutterVersion: '3.38.1',
    sdkVersion: '0.2.0',
    activeRoute: '/checkout',
  },
  device: {
    platform: 'android',
    osVersion: '15',
    logicalWidth: 412,
    logicalHeight: 915,
    pixelRatio: 2.625,
    textScaleFactor: 1,
    locale: 'en-US',
  },
  events: [
    { kind: 'navigation', tMs: 0, action: 'push', fromRoute: '/cart', toRoute: '/checkout' },
    { kind: 'tap', tMs: 1840, xNorm: 0.5, yNorm: 0.62, targetHint: 'Visa 4242' },
    {
      kind: 'http',
      tMs: 2210,
      method: 'POST',
      sanitizedUrl: 'https://api.example.com/v1/payments?token=[REDACTED]',
      statusCode: 502,
      durationMs: 1290,
      reqBytes: 312,
      resBytes: 58,
      reqHeaders: { authorization: '[REDACTED]', 'content-type': 'application/json' },
      resHeaders: { 'content-type': 'application/json' },
      reqBodyPreview: '{"amount":1999,"card":"[REDACTED]"}',
      resBodyPreview: '{"error":"bad_gateway"}',
    },
    { kind: 'tap', tMs: 3605, xNorm: 0.5, yNorm: 0.91, targetHint: 'Pay' },
    {
      kind: 'log',
      tMs: 3611,
      level: 'error',
      message: 'PaymentException: gateway timeout',
      stackTrace:
        "*** *** *** *** *** *** *** *** *** *** *** *** *** *** *** ***\npid: 1, tid: 2, name 1.ui\nbuild_id: 'abc'\nisolate_dso_base: 7000000000, vm_dso_base: 7000000000\n#00 abs 00000070001a2b3c virt 00000000001a2b3c _kDartIsolateSnapshotInstructions+0x1a2b3c",
    },
  ],
};

/** A connected MCP client talking to a server with the given fetch. */
export async function connect(deps: Partial<ServerDeps> & Pick<ServerDeps, 'fetch'>) {
  const server = createServer({
    tmpRoot: deps.tmpRoot ?? '/nonexistent',
    run: deps.run ?? (() => Promise.reject(new Error('not expected'))),
    fetch: deps.fetch,
    cwd: deps.cwd,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, call };
}

/** First text block of a tool result. */
export const textOf = (result: CallToolResult): string => {
  const block = result.content.find((c) => c.type === 'text');
  return block && block.type === 'text' ? block.text : '';
};

/** A fetch that serves one file for the report download URL and records every call. */
export function serve(body: Uint8Array | Response, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (body instanceof Response) return body.clone();
    return new Response(new Uint8Array(body), {
      headers: { 'content-type': 'application/octet-stream', ...headers },
    });
  };
  return { fetch, calls };
}
