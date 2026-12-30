import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DATA_NOTICE } from '../src/format.ts';
import { changesSince } from '../src/changes.ts';
import { runCommand, symbolizeTrace, type RunCommand } from '../src/symbolize.ts';
import {
  b64,
  baseManifest,
  connect,
  exampleReport,
  jpeg,
  KEY,
  mp4,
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

describe('get_performance', () => {
  const measured = {
    ...baseManifest,
    performance: {
      build: 'release',
      hz: 60,
      screens: [
        {
          route: '/checkout',
          tMs: 0,
          ms: 5000,
          readyMs: 300,
          frames: 90,
          tapMs: 1290,
          memoryMb: 140,
        },
      ],
      stalls: [{ tMs: 2300, ms: 640, in: 'busy' }],
    },
  };

  const open = async (manifest: unknown) => {
    const { call } = await connect({ fetch: serve(await seal(manifest, PNG)).fetch });
    return { call, summary: textOf(await call('open_report', { link: link() })) };
  };

  it('says what was slow, where, when and after what', async () => {
    const { call, summary } = await open(measured);
    expect(summary).toContain('How the app ran (get_performance):');
    expect(summary).toContain('t=2.300s /checkout: frozen for 640 ms');
    const text = textOf(await call('get_performance', { id: REPORT_ID }));
    expect(text.startsWith(DATA_NOTICE)).toBe(true);
    expect(text).toContain(
      'meanwhile: the thread of the app (in React Native, the JavaScript one) was busy'
    );
    expect(text).toContain('just answered: POST https://api.example.com/v1/payments');
    expect(text).toMatch(/\/checkout: .*froze 640 ms \[poor\] · 140 MB/);
  });

  it('puts the freezes among the events, and only in the whole timeline', async () => {
    const { call } = await open(measured);
    const all = textOf(await call('get_events', { id: REPORT_ID }));
    expect(all).toMatch(
      /#3 t=2\.210s http POST[^]*\(measured\) t=2\.300s the app froze for 640 ms \(busy\)[^]*#4 t=3\.605s tap/
    );
    expect(textOf(await call('get_events', { id: REPORT_ID, kind: 'tap' }))).not.toContain('froze');
  });

  it('says how much there is to ask for when none of it was bad next to a failure', async () => {
    const [screen] = measured.performance.screens;
    const calm = { ...measured.performance, stalls: [{ tMs: 4200, ms: 140, in: 'busy' }] };
    const screens = [{ ...screen, tapMs: undefined }];
    const { call, summary } = await open({ ...measured, performance: { ...calm, screens } });
    expect(summary).toContain('How the app ran: 2 minor findings (get_performance)');
    const text = textOf(await call('get_performance', { id: REPORT_ID }));
    expect(text).toContain('[fair] t=4.200s /checkout: frozen for 140 ms');
  });

  it('says it is a debug build wherever it says that something was slow', async () => {
    const debug = { ...measured, performance: { ...measured.performance, build: 'debug' } };
    const { call, summary } = await open(debug);
    expect(summary).toContain('This is a debug build, much slower than the one people get');
    expect(textOf(await call('get_events', { id: REPORT_ID }))).toContain(
      '(measured in a slow debug build) t=2.300s the app froze for 640 ms'
    );
  });

  it('still judges the requests of a report that measured nothing', async () => {
    const { call, summary } = await open(baseManifest);
    expect(summary).not.toContain('How the app ran: nothing slow');
    const text = textOf(await call('get_performance', { id: REPORT_ID }));
    expect(text).toContain('does not measure the app');
    expect(text).toContain('1.29 s to answer: POST https://api.example.com/v1/payments');
  });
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

  it('says that a report sent just now may still arrive, and only then', async () => {
    const fresh = `https://nabrila.com/r/${'r'.repeat(22)}#k=${KEY}&at=${Math.floor(Date.now() / 1000)}`;
    // The second one is what the server says while the report's file is still being stored.
    for (const answer of [json(404, { error: 'not_found' }), json(410, { error: 'expired' })]) {
      const { call } = await connect({ fetch: serve(answer).fetch });
      const text = textOf(await call('open_report', { link: fresh }));
      expect(text).toMatch(/has not arrived yet.*try the same link again/);
      expect(text).not.toMatch(/not found|expired/i);
    }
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

  async function opened(manifest: unknown = withFrames, blobs: Uint8Array[] = frames, shot = PNG) {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'nabrila-mcp-test-'));
    const session = await connect({
      fetch: serve(await seal(manifest, shot, blobs)).fetch,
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
      'Pointed element:\n```text\nElevatedButton "Pay" at lib/checkout/pay_button.dart:42:7 (x 0.50, y 0.91 on the screenshot)\n```'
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
      /First failure:\n```text\n {2}#3 t=2\.210s http POST .* -> 502 \(1290 ms\) \[FAIL\]/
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
      "curl --globoff --proto '=http,https' -X 'POST' --url 'https://api.example.com/v1/payments?token=[REDACTED]'"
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

  it('returns a screenshot of 16 bits per channel, from a wide-color screen', async () => {
    const deep = new Uint8Array(PNG);
    deep[24] = 16;
    const { call } = await opened(baseManifest, [], deep);
    const result = await call('get_screenshot', { id: REPORT_ID });
    expect(result.content[1]).toMatchObject({ data: Buffer.from(deep).toString('base64') });
  });

  it('returns a JPEG screenshot with its own type, next to a replay', async () => {
    const shot = jpeg(7, 60);
    const manifest = { ...withFrames, screenshotBytes: shot.length };
    const { call, summary } = await opened(manifest, frames, shot);
    expect(summary).toContain('Screenshot: yes');
    const result = await call('get_screenshot', { id: REPORT_ID });
    expect(result.content[1]).toEqual({
      type: 'image',
      data: Buffer.from(shot).toString('base64'),
      mimeType: 'image/jpeg',
    });
    expect(textOf(await call('get_replay', { id: REPORT_ID }))).toContain('9 still frames');
  });

  it('says there is no screenshot when it is not a picture it can name', async () => {
    const { call, summary } = await opened(baseManifest, [], new Uint8Array(PNG.length));
    expect(summary).toContain('Screenshot: none');
    const result = await call('get_screenshot', { id: REPORT_ID });
    expect(result.content).toHaveLength(1);
    expect(textOf(result)).toContain('has no screenshot');
  });

  it('drops a replay with undeclared trailing bytes but keeps its screenshot', async () => {
    const { call, summary } = await opened(withFrames, [...frames, Uint8Array.of(0)]);
    expect(summary).toContain('its bytes are missing or damaged');
    const screenshot = await call('get_screenshot', { id: REPORT_ID });
    expect(screenshot.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
  });

  it('skips an unsafe image without shifting the safe frames', async () => {
    const damaged = [...frames];
    damaged[0] = new Uint8Array(frames[0]!.length);
    const { call, tmpRoot } = await opened(withFrames, damaged);
    const result = await call('get_replay', { id: REPORT_ID });
    expect(textOf(result)).toContain('8 still frames');
    expect((await readdir(join(tmpRoot, REPORT_ID))).sort()[0]).toBe('frame-2-t000400ms.jpg');
    expect(result.content.filter((c) => c.type === 'image')[0]).toMatchObject({
      data: Buffer.from(frames[1]!).toString('base64'),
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

  it('puts back in time the frames that old SDKs left at zero, like the viewer', async () => {
    const video = mp4(96);
    const times = [
      [0, 0],
      [0, 1000],
      [0, 2500],
      [400, 2900],
    ];
    const { call, summary } = await opened(
      {
        ...baseManifest,
        screenshotBytes: PNG.length,
        replay: {
          format: 'mp4',
          bytes: video.length,
          width: 360,
          height: 780,
          frames: times.map(([tMs, vMs]) => ({ tMs, vMs })),
        },
      },
      [video]
    );
    expect(summary).toContain('4 frames covering t=-2.500s..0.400s');
    const text = textOf(await call('get_replay', { id: REPORT_ID }));
    expect(text).toContain('frame 2: t=-1.500s -> video 1.000s');
  });

  it('says when the phone stopped recording, so the gap is not read as a frozen app', async () => {
    const pace = [{ tMs: 2400, ms: 900, why: 'memory', paused: true }];
    const held = { ...withFrames, replay: { ...withFrames.replay, pace } };
    const { call, summary } = await opened(held);
    expect(summary).toContain('the phone stopped recording 1 time, see get_events');
    const said = '(measured) t=2.400s for 900 ms the replay recorded nothing';
    expect(textOf(await call('get_events', { id: REPORT_ID }))).toContain(said);
    expect(textOf(await call('get_replay', { id: REPORT_ID }))).toContain(said);
    expect(textOf(await call('get_events', { id: REPORT_ID, kind: 'tap' }))).not.toContain(said);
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

  it('uses a fixed batch invocation on Windows, even for shell metacharacters in a path', async () => {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'nabrila-mcp-test-'));
    const symbols = join(tmpRoot, 'app & echo %PATH%.symbols');
    await writeFile(symbols, 'ELF');
    const platform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const text = await symbolizeTrace('trace', symbols, {
        tmpRoot,
        run: async (file, args, cwd) => {
          expect(file).toBe(process.env.ComSpec || 'cmd.exe');
          expect(args).toEqual([
            '/d',
            '/s',
            '/c',
            'flutter.bat',
            'symbolize',
            '--debug-info=app.symbols',
            '--input=trace.txt',
            '--output=symbolized.txt',
          ]);
          expect(await readFile(join(cwd, 'app.symbols'), 'utf8')).toBe('ELF');
          return { code: 0, stdout: 'readable', stderr: '' };
        },
      });
      expect(text).toBe('readable');
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });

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
    expect(text).toContain('Symbolized stack trace:\n```text\nreadable\n```');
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

describe('get_changes', () => {
  const sh = (cwd: string, ...args: string[]) =>
    runCommand('git', args, cwd).then((r) => {
      if (r.code !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    });

  /** A real repository: two commits in the tester's build, two after it. */
  async function repo() {
    const dir = await mkdtemp(join(tmpdir(), 'nabrila-mcp-git-'));
    await sh(dir, 'init', '-q', '-b', 'main');
    await sh(dir, 'config', 'user.email', 'dev@example.com');
    await sh(dir, 'config', 'user.name', 'Dev');
    await sh(dir, 'config', 'commit.gpgsign', 'false');
    const commit = async (file: string, body: string, message: string) => {
      await writeFile(join(dir, file), body);
      await sh(dir, 'add', file);
      await sh(dir, 'commit', '-q', '-m', message);
      return sh(dir, 'rev-parse', 'HEAD');
    };
    await commit('pay.dart', 'v1', 'Add the pay button');
    const build = await commit('pay.dart', 'v2', 'Retry the payment');
    await commit('cart.dart', 'cart', 'New cart screen');
    await commit('pay.dart', 'v3', 'Fix the 502 on pay');
    return { dir, build };
  }

  async function session(commit?: string, cwd?: string, run: RunCommand = runCommand) {
    const manifest = { ...baseManifest, app: { ...baseManifest.app, commit } };
    const s = await connect({ fetch: serve(await seal(manifest, PNG)).fetch, run, cwd });
    await s.call('open_report', { link: link() });
    return s;
  }

  it('lists what changed since the build, and the diff of one file', async () => {
    const { dir, build } = await repo();
    const { call } = await session(build.toUpperCase(), dir);
    const text = textOf(await call('get_changes', { id: REPORT_ID, repo: dir, path: 'pay.dart' }));
    // Everything from git is data for the agent, fenced like the report content.
    expect(text.startsWith(DATA_NOTICE)).toBe(true);
    expect(text).toMatch(/\n```text\nThe tester's build came from commit/);
    expect(text).toContain(`commit ${build.slice(0, 12)}`);
    expect(text).toMatch(/since that build[^\n]*\n\s+\w+ \d{4}-\d\d-\d\d Dev: Fix the 502 on pay/);
    expect(text).toContain('Dev: New cart screen');
    expect(text).toMatch(/last commits in that build[^\n]*\n\s+\w+ [\d-]+ Dev: Retry the payment/);
    expect(text).toContain('cart.dart');
    expect(text).toContain('-v2');
    expect(text).toContain('+v3');
  });

  it('says how to turn it on when the report has no commit', async () => {
    const { call } = await session();
    const text = textOf(await call('get_changes', { id: REPORT_ID }));
    expect(text).toContain('--dart-define=NABRILA_COMMIT=$(git rev-parse HEAD)');
  });

  it('explains a commit this checkout does not have', async () => {
    const { dir } = await repo();
    const { call } = await session('0123456789abcdef0123456789abcdef01234567', dir);
    const result = await call('get_changes', { id: REPORT_ID, repo: dir });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('git fetch');
  });

  it('resolves a listed path from the checkout root even in a subfolder', async () => {
    const { dir, build } = await repo();
    await mkdir(join(dir, 'app'));
    const { call } = await session(build, join(dir, 'app'));
    const changes = (path: string) => call('get_changes', { id: REPORT_ID, path }).then(textOf);
    expect(await changes('pay.dart')).toContain('+v3');
    expect(await changes('typo.dart')).not.toContain('did not change');
    expect(await changes('*.dart')).not.toContain('+v3');
  });

  it('reads a folder inside the server folder, but not one outside or behind a symlink', async () => {
    const { dir, build } = await repo();
    const outside = await mkdtemp(join(tmpdir(), 'nabrila-mcp-outside-'));
    await mkdir(join(dir, 'app'));
    await symlink(outside, join(dir, 'link'));
    const { call } = await session(build, join(dir, 'app'));
    const escape = textOf(await call('get_changes', { id: REPORT_ID, repo: '..' }));
    expect(escape).toContain('outside the folder this server runs in');
    const away = await session(build, dir);
    for (const target of [outside, '../' + outside.split('/').pop(), 'link']) {
      const result = await away.call('get_changes', { id: REPORT_ID, repo: target });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('outside the folder this server runs in');
    }
    const inside = await session(build, dir);
    await mkdir(join(dir, 'sub'));
    expect(textOf(await inside.call('get_changes', { id: REPORT_ID, repo: 'sub' }))).toContain(
      'Dev: Fix the 502 on pay'
    );
  });

  it('says a folder is missing instead of blaming git', async () => {
    const { dir, build } = await repo();
    const { call } = await session(build, dir, () => Promise.reject(new Error('not expected')));
    const result = await call('get_changes', { id: REPORT_ID, repo: 'nope' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/nope does not exist/);
    expect(textOf(result)).not.toContain('git` command was not found');
  });

  it('tells an ambiguous short commit from an unknown one', async () => {
    const { dir } = await repo();
    const run: RunCommand = async (file, args, cwd) =>
      args.includes('cat-file')
        ? {
            code: 128,
            stdout: '',
            stderr: 'error: short object ID 0123456 is ambiguous\nfatal: Not a valid object name',
          }
        : runCommand(file, args, cwd);
    const { call } = await session('0123456', dir, run);
    const result = await call('get_changes', { id: REPORT_ID });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('matches more than one object');
    expect(textOf(result)).not.toContain('git fetch');
  });

  it('says so when the checkout is behind the build, instead of "no commits"', async () => {
    const { dir } = await repo();
    const tip = await sh(dir, 'rev-parse', 'HEAD');
    await sh(dir, 'checkout', '-q', 'HEAD~2');
    const { call } = await session(tip, dir);
    const text = textOf(await call('get_changes', { id: REPORT_ID, path: 'pay.dart' }));
    expect(text).toContain('2 commits behind the build');
    expect(text).toContain('git pull');
    expect(text).not.toContain('No commits since that build');
    expect(text).not.toContain('+v');
  });

  it('says so when the checkout has diverged from the build', async () => {
    const { dir, build } = await repo();
    await sh(dir, 'checkout', '-q', '-b', 'other', build);
    await writeFile(join(dir, 'x.dart'), 'x');
    await sh(dir, 'add', 'x.dart');
    await sh(dir, 'commit', '-q', '-m', 'Side work');
    const tip = await sh(dir, 'rev-parse', 'main');
    const { call } = await session(tip, dir);
    const text = textOf(await call('get_changes', { id: REPORT_ID }));
    expect(text).toContain('diverged from the build');
    expect(text).not.toContain('No commits since that build');
  });

  it('says there is nothing newer only when git succeeded', async () => {
    const { dir } = await repo();
    const tip = await sh(dir, 'rev-parse', 'HEAD');
    const same = await session(tip, dir);
    expect(textOf(await same.call('get_changes', { id: REPORT_ID }))).toContain(
      'No commits since that build'
    );
    // A git that times out comes back as code 1 with nothing on stdout.
    const run: RunCommand = async (file, args, cwd) =>
      args.includes('log') ? { code: 1, stdout: '', stderr: '' } : runCommand(file, args, cwd);
    const failing = await session(tip, dir, run);
    const result = await failing.call('get_changes', { id: REPORT_ID });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('git could not');
    expect(textOf(result)).not.toContain('No commits since that build');
  });

  it('refuses a commit that could be read as an option, even called directly', async () => {
    const { dir } = await repo();
    const run: RunCommand = () => Promise.reject(new Error('git must not run'));
    for (const commit of ['--output=x', '-n1', 'abc', 'main', `${'a'.repeat(41)}`, 'ABCDEF1']) {
      await expect(changesSince(commit, { run, base: dir })).rejects.toMatchObject({
        message: expect.stringContaining('not a git commit id'),
      });
    }
  });

  it('does not run programs configured in the repository', async () => {
    const { dir, build } = await repo();
    const marker = join(dir, '..', `marker-${Date.now()}`);
    const script = join(dir, '..', `hook-${Date.now()}.sh`);
    await writeFile(script, `#!/bin/sh\ntouch "${marker}"\n`);
    await chmod(script, 0o755);
    await sh(dir, 'config', 'diff.external', script);
    await sh(dir, 'config', 'diff.evil.textconv', script);
    await sh(dir, 'config', 'core.fsmonitor', script);
    await writeFile(join(dir, '.gitattributes'), '*.dart diff=evil\n');
    const { call } = await session(build, dir);
    const text = textOf(await call('get_changes', { id: REPORT_ID, path: 'pay.dart' }));
    expect(text).toContain('+v3');
    expect(await stat(marker).catch(() => null)).toBeNull();
    // The same repository does run it when git is called without the protections.
    await sh(dir, 'diff', build, 'HEAD', '--', 'pay.dart');
    expect(await stat(marker).catch(() => null)).not.toBeNull();
  });
});

describe('get_flow', () => {
  it('drafts a flow from the recorded taps and says it was not run', async () => {
    const { fetch } = serve(b64(vectors.find((v) => v.expect.ok)!.envelopeB64));
    const { call } = await connect({ fetch });
    await call('open_report', { link: link(vectors.find((v) => v.expect.ok)!.keyB64url) });
    const text = textOf(await call('get_flow', { id: REPORT_ID }));
    expect(text.startsWith(DATA_NOTICE)).toBe(true);
    expect(text).toContain('It has not been run');
    expect(text).toContain('appId: ${APP_ID}\n---\n- launchApp:');
    expect(text).toContain('- tapOn:');
  });
});
