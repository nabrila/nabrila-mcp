import { mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DATA_NOTICE } from '../src/format.ts';
import {
  b64,
  baseManifest,
  connect,
  exampleReport,
  jpeg,
  KEY,
  mp4,
  OTHER_KEY,
  PNG,
  REPORT_ID,
  seal,
  serve,
  textOf,
  vectors,
} from './helpers.ts';

const link = (key: string | null = KEY, id = REPORT_ID) =>
  `https://nabrila.com/r/${id}${key ? `#k=${key}` : ''}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('open_report with the NBR1 vectors', () => {
  const opened = vectors.filter((v) => v.expect.ok);
  const refused = vectors.filter((v) => !v.expect.ok);

  it.each(opened.map((v) => [v.name, v] as const))('%s opens offline', async (_name, v) => {
    const { fetch, calls } = serve(b64(v.envelopeB64), {
      'x-report-expires-at': '2026-12-26T14:03:07Z',
    });
    const { call } = await connect({ fetch });
    const result = await call('open_report', { link: link(v.keyB64url) });
    const text = textOf(result);
    expect(result.isError).toBeFalsy();
    expect(text.startsWith(DATA_NOTICE)).toBe(true);
    expect(text).toContain('App: Tienda Demo 2.4.0 (build 118) · Flutter 3.38.1');
    expect(text).toContain('Steps to reproduce');
    expect(text).toContain('Events: 5');
    expect(text).toContain('Link expires: 2026-12-26T14:03:07Z');
    expect(text).toContain(
      v.expect.ok && v.expect.imageB64 ? 'Screenshot: yes' : 'Screenshot: none'
    );

    // Zero knowledge: one GET of the id, nothing of the key anywhere in it.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://nabrila.com/api/v1/reports/${REPORT_ID}`);
    expect(JSON.stringify(calls)).not.toContain(v.keyB64url);
    expect(calls[0]?.url).not.toContain('#');
  });

  it.each(refused.map((v) => [v.name, v] as const))(
    '%s fails with a clear message',
    async (_n, v) => {
      const { fetch } = serve(b64(v.envelopeB64));
      const { call } = await connect({ fetch });
      const result = await call('open_report', { link: link(v.keyB64url) });
      expect(result.isError).toBe(true);
      const problem = v.expect.ok ? '' : v.expect.problem;
      expect(textOf(result)).toMatch(
        problem === 'decrypt' ? /key in the link does not open/ : /not a readable/
      );
    }
  );
});

describe('open_report errors', () => {
  const cases: [string, Response, RegExp][] = [
    ['404', json(404, { error: 'not_found' }), /not found/],
    ['410 removed', json(410, { error: 'removed' }), /was removed/],
    ['410 expired', json(410, { error: 'expired' }), /has expired/],
    ['429', json(429, { error: 'rate_limited' }), /limiting requests/],
    ['500', json(500, {}), /HTTP 500/],
  ];

  it.each(cases)('maps %s', async (_name, response, message) => {
    const { call } = await connect({ fetch: serve(response).fetch });
    const result = await call('open_report', { link: link() });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(message);
  });

  it('explains a network failure', async () => {
    const { call } = await connect({
      fetch: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')),
    });
    expect(textOf(await call('open_report', { link: link() }))).toMatch(
      /Could not download.*ENOTFOUND/
    );
  });

  it('asks for the full link when the key is missing', async () => {
    const { call } = await connect({ fetch: serve(await seal(baseManifest, PNG)).fetch });
    expect(textOf(await call('open_report', { link: link(null) }))).toMatch(/has no key.*#k=/);
  });

  it('says so when the key is wrong', async () => {
    const { call } = await connect({ fetch: serve(await seal(baseManifest, PNG)).fetch });
    expect(textOf(await call('open_report', { link: link(OTHER_KEY) }))).toMatch(/does not open/);
  });

  it('refuses a bad link without any request', async () => {
    const { fetch, calls } = serve(new Uint8Array());
    const { call } = await connect({ fetch });
    const result = await call('open_report', { link: `http://evil.test/r/${REPORT_ID}#k=${KEY}` });
    expect(textOf(result)).toMatch(/only https/);
    expect(calls).toHaveLength(0);
  });

  it('refuses a download larger than an envelope can be', async () => {
    const { call } = await connect({ fetch: serve(new Uint8Array(2_097_153)).fetch });
    expect(textOf(await call('open_report', { link: link() }))).toMatch(
      /larger than Nabrila allows/
    );
  });

  it('asks to open a report before reading it by id', async () => {
    const { call } = await connect({ fetch: serve(new Uint8Array()).fetch });
    expect(textOf(await call('get_events', { id: REPORT_ID }))).toMatch(/not open in this session/);
  });
});

describe('a full report', () => {
  const frames = Array.from({ length: 9 }, (_, i) => jpeg(i, 30 + i));
  const withFrames = {
    ...baseManifest,
    screenshotBytes: PNG.length,
    replay: {
      format: 'images',
      frames: frames.map((f, i) => ({
        tMs: i * 400,
        bytes: f.length,
        format: 'jpeg',
        width: 10,
        height: 20,
      })),
    },
  };

  async function opened(manifest: unknown = withFrames, blobs: Uint8Array[] = frames) {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'nabrila-mcp-test-'));
    const session = await connect({
      fetch: serve(await seal(manifest, PNG, blobs)).fetch,
      tmpRoot,
    });
    const summary = textOf(await session.call('open_report', { link: link() }));
    return { ...session, summary, tmpRoot };
  }

  it('summarizes what an agent needs first', async () => {
    const { summary } = await opened();
    expect(summary).toContain('Kind: bug');
    expect(summary).toContain('  > The Pay button does nothing after choosing the card');
    expect(summary).toContain(
      'Pointed element: ElevatedButton "Pay" at lib/checkout/pay_button.dart:42:7 (x 0.50, y 0.91 on the screenshot)'
    );
    expect(summary).toContain('  environment = staging');
    expect(summary).toContain('  beta = true');
    expect(summary).toContain('  1. Open the app on /cart');
    expect(summary).toContain('  2. Go to /checkout');
    expect(summary).toContain('  4. POST /v1/payments fails with 502');
    expect(summary).toContain(
      'Events: 5 (2 taps, 1 navigation, 1 request, 1 log) · failures: 2 (1 request, 1 log)'
    );
    expect(summary).toMatch(
      /First failure:\n {2}#3 t=2\.210s http POST .* -> 502 \(1290 ms\) \[FAIL\]/
    );
    expect(summary).toContain('Replay: still frames, 9 frames covering t=0.000s..3.200s');
  });

  it('lists events and filters failures', async () => {
    const { call } = await opened();
    const all = textOf(await call('get_events', { id: REPORT_ID }));
    expect(all.startsWith(DATA_NOTICE)).toBe(true);
    expect(all).toContain(
      '#2 t=1.840s tap "Visa 4242" at (0.50, 0.62) · marker 1 on the screenshot'
    );
    const errors = textOf(await call('get_events', { id: REPORT_ID, only_errors: true }));
    expect(errors).toContain('2 of 5 events (all, failures only)');
    expect(errors).toContain('#5 t=3.611s log error: PaymentException: gateway timeout [FAIL]');
    expect(errors).toContain('    #00 abs 00000070001a2b3c');
    const taps = textOf(await call('get_events', { id: REPORT_ID, kind: 'tap' }));
    expect(taps).toContain('2 of 5 events (tap)');
  });

  it('shows one request with a curl', async () => {
    const { call } = await opened();
    const text = textOf(await call('get_request', { id: REPORT_ID, index: 3 }));
    expect(text).toContain('POST https://api.example.com/v1/payments?token=[REDACTED]');
    expect(text).toContain('  authorization: [REDACTED]');
    expect(text).toContain('  {"error":"bad_gateway"}');
    expect(text).toContain(
      "curl --proto '=http,https' -X 'POST' --url 'https://api.example.com/v1/payments?token=[REDACTED]'"
    );
    expect(textOf(await call('get_request', { id: REPORT_ID, index: 2 }))).toMatch(/is a tap/);
    expect(textOf(await call('get_request', { id: REPORT_ID, index: 99 }))).toMatch(/no event #99/);
  });

  it('returns the screenshot as an image', async () => {
    const { call } = await opened();
    const result = await call('get_screenshot', { id: REPORT_ID });
    expect(result.content[1]).toEqual({
      type: 'image',
      data: Buffer.from(PNG).toString('base64'),
      mimeType: 'image/png',
    });
  });

  it('writes still frames privately and attaches 6 of them', async () => {
    const { call, tmpRoot } = await opened();
    const result = await call('get_replay', { id: REPORT_ID });
    const dir = join(tmpRoot, REPORT_ID);
    expect(textOf(result)).toContain(`9 still frames in ${dir}`);
    const files = (await readdir(dir)).sort();
    expect(files[0]).toBe('frame-1-t000000ms.jpg');
    expect(new Uint8Array(await readFile(join(dir, files[8] ?? '')))).toEqual(frames[8]);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    const images = result.content.filter((c) => c.type === 'image');
    expect(images).toHaveLength(6);
    // First and last frames are always among them.
    expect(images[0]).toMatchObject({
      data: Buffer.from(frames[0]!).toString('base64'),
      mimeType: 'image/jpeg',
    });
    expect(images[5]).toMatchObject({ data: Buffer.from(frames[8]!).toString('base64') });
  });

  it('writes an MP4 with its frame times', async () => {
    const video = mp4(96);
    const manifest = {
      ...baseManifest,
      screenshotBytes: PNG.length,
      replay: {
        format: 'mp4',
        bytes: video.length,
        width: 360,
        height: 780,
        frames: [
          { tMs: 1000, vMs: 0 },
          { tMs: 3500, vMs: 400 },
        ],
      },
    };
    const { call, tmpRoot, summary } = await opened(manifest, [video]);
    expect(summary).toContain('Replay: MP4 video 360x780, 2 frames covering t=1.000s..3.500s');
    const text = textOf(await call('get_replay', { id: REPORT_ID }));
    const file = join(tmpRoot, REPORT_ID, 'replay.mp4');
    expect(text).toContain(`File: ${file}`);
    expect(text).toContain('frame 2: t=3.500s -> video 0.400s');
    expect(new Uint8Array(await readFile(file))).toEqual(video);
  });

  it('says when there is no replay', async () => {
    const { call } = await opened(baseManifest, []);
    expect(textOf(await call('get_replay', { id: REPORT_ID }))).toMatch(/has no replay/);
  });
});

describe('symbolize', () => {
  async function session(run: Parameters<typeof connect>[0]['run']) {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'nabrila-mcp-test-'));
    const symbols = join(tmpRoot, 'app.android-arm64.symbols');
    await writeFile(symbols, 'ELF');
    const s = await connect({ fetch: serve(await seal(baseManifest, PNG)).fetch, tmpRoot, run });
    await s.call('open_report', { link: link() });
    return { ...s, symbols, tmpRoot };
  }

  it('runs flutter symbolize on the obfuscated traces of a report', async () => {
    const seen: string[][] = [];
    const { call, symbols, tmpRoot } = await session(async (file, args, cwd) => {
      seen.push([file, ...args, cwd]);
      const input = args.find((a) => a.startsWith('--input='))?.slice(8) ?? '';
      const output = args.find((a) => a.startsWith('--output='))?.slice(9) ?? '';
      expect(await readFile(input, 'utf8')).toContain('#00 abs 00000070001a2b3c');
      await writeFile(output, '#0 PaymentService.pay (package:shop/payment.dart:88:7)');
      return { code: 0, stdout: '', stderr: '' };
    });
    const text = textOf(await call('symbolize', { id: REPORT_ID, debug_info_path: symbols }));
    expect(seen[0]?.slice(0, 3)).toEqual(['flutter', 'symbolize', `--debug-info=${symbols}`]);
    // Flutter runs in a scratch folder, so its crash logs never land in the project.
    expect(seen[0]?.at(-1)?.startsWith(join(tmpRoot, 'symbolize-'))).toBe(true);
    expect(text).toContain('#5 t=3.611s log error: PaymentException: gateway timeout');
    expect(text).toContain('    #0 PaymentService.pay (package:shop/payment.dart:88:7)');
  });

  it('accepts a raw stack trace and a folder with one symbols file', async () => {
    const { call, tmpRoot } = await session(async (_f, args) => {
      await writeFile(args.find((a) => a.startsWith('--output='))?.slice(9) ?? '', 'readable');
      return { code: 0, stdout: '', stderr: '' };
    });
    const text = textOf(
      await call('symbolize', { stack_trace: '#00 abs 1 virt 1', debug_info_path: tmpRoot })
    );
    expect(text).toContain('Symbolized stack trace:\nreadable');
  });

  it('explains a missing flutter, a missing symbols file and a failed run', async () => {
    const missing = Object.assign(new Error('spawn flutter ENOENT'), { code: 'ENOENT' });
    const a = await session(() => Promise.reject(missing));
    expect(
      textOf(await a.call('symbolize', { id: REPORT_ID, debug_info_path: a.symbols }))
    ).toMatch(/`flutter` command was not found/);
    const b = await session(async () => ({ code: 0, stdout: '', stderr: '' }));
    expect(
      textOf(await b.call('symbolize', { id: REPORT_ID, debug_info_path: '/no/such/app.symbols' }))
    ).toMatch(/Symbols file not found: \/no\/such\/app.symbols.*--split-debug-info/);
    const c = await session(async () => ({
      code: 1,
      stdout: '',
      stderr: 'Failed to decode symbols',
    }));
    expect(
      textOf(await c.call('symbolize', { id: REPORT_ID, debug_info_path: c.symbols }))
    ).toMatch(/exit 1[\s\S]*Failed to decode symbols/);
  });
});

describe('the public example report', () => {
  it('opens from https://nabrila.com/r/example without a key in the link', async () => {
    const { fetch, calls } = serve(exampleReport);
    const { call } = await connect({ fetch });
    const result = await call('open_report', { link: 'https://nabrila.com/r/example' });
    expect(result.isError).toBeFalsy();
    expect(calls[0]?.url).toBe('https://nabrila.com/example-report.nbr');
    expect(textOf(result)).toContain('Report example');
  });
});
