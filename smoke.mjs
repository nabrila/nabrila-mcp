// Runs the package as a user does: packs it, installs it in an empty folder with the network of npm
// off, starts it through the command npm makes, and talks to it over stdio. No dependencies, so it
// runs on the oldest Node the package supports. Build first.
//
//   node smoke.mjs                                    packs this folder
//   node smoke.mjs nabrila-mcp-1.2.3.tgz              a tarball packed before
//   node smoke.mjs -- docker run --rm -i nabrila-mcp  any other command that starts the server
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXAMPLE = 'https://nabrila.com/en/r/example';
const TIMEOUT_MS = 60_000;

const root = fileURLToPath(new URL('.', import.meta.url));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
/** npm and npx are batch files on Windows, which only cmd can start (README, "Install"). */
const viaShell = (name, args) =>
  process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', name, ...args]] : [name, args];
const npm = (args, cwd) => {
  const [file, all] = viaShell('npm', args);
  return execFileSync(file, all, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
};

/** Installs the tarball in `app`, which must end up with this package and nothing else. */
function install(tarball, work, app) {
  if (tarball) copyFileSync(tarball, join(work, 'package.tgz'));
  else {
    npm(['pack', '--ignore-scripts', '--pack-destination', work], root);
    const [packed] = readdirSync(work).filter((name) => name.endsWith('.tgz'));
    renameSync(join(work, packed), join(work, 'package.tgz'));
  }
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), '{}');
  npm(['install', '--offline', '--no-audit', '--no-fund', '../package.tgz'], app);
  const modules = join(app, 'node_modules');
  assert.deepEqual(
    readdirSync(modules).filter((name) => !name.startsWith('.')),
    ['@nabrila']
  );
  const licenses = join(modules, '@nabrila', 'mcp', 'dist', 'THIRD-PARTY-LICENSES.txt');
  assert.match(readFileSync(licenses, 'utf8'), /^@modelcontextprotocol\/sdk \d/m);
  // A checkout for get_changes: git has to start, wherever this system keeps it.
  execFileSync('git', ['init', '--quiet'], { cwd: app });
  return json(join(modules, '@nabrila', 'mcp', 'package.json')).version;
}

/** Starts the server and returns `request`, `notify` and `close`. */
function start([file, args], cwd) {
  const child = spawn(file, args, { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  const exited = new Promise((done) => child.once('close', done));
  child.once('error', (error) => waiting.forEach(({ fail }) => fail(error)));
  void exited.then((code) =>
    waiting.forEach(({ fail }) => fail(new Error(`the server ended with code ${code}`)))
  );
  let buffer = '';
  child.stdout.setEncoding('utf8').on('data', (data) => {
    const lines = (buffer + data).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const message = JSON.parse(line);
      waiting.get(message.id)?.done(message.result ?? message);
      waiting.delete(message.id);
    }
  });
  const send = (message) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const inTime = (promise, what) => {
    let timer;
    const late = new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error(`${what} took over a minute`)), TIMEOUT_MS);
    });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };
  let id = 0;
  return {
    notify: (method) => send({ method }),
    request(method, params) {
      const answer = new Promise((done, fail) => waiting.set(++id, { done, fail }));
      send({ id, method, params });
      return inTime(answer, method);
    },
    /** What a client does when it closes: the server has to end by itself. */
    close() {
      child.stdin.end();
      return inTime(exited, 'ending');
    },
    kill: () => child.kill(),
  };
}

const split = process.argv.indexOf('--');
const command = split < 0 ? null : process.argv.slice(split + 1);
// With a space, like the folder of many Windows users.
const work = mkdtempSync(join(tmpdir(), 'nabrila mcp '));
let server;
try {
  const app = join(work, 'app');
  const version = command
    ? json(join(root, 'package.json')).version
    : install(process.argv[2], work, app);
  server = start(
    command ? [command[0], command.slice(1)] : viaShell('npx', ['--no-install', 'nabrila-mcp']),
    command ? work : app
  );
  const call = async (name, args) => {
    const { content, isError } = await server.request('tools/call', { name, arguments: args });
    return { isError, text: content?.[0]?.text ?? '' };
  };

  const hello = await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '0' },
  });
  assert.deepEqual(hello.serverInfo, { name: 'nabrila', version });
  server.notify('notifications/initialized');
  const { tools } = await server.request('tools/list', {});
  assert.ok(tools.some(({ name }) => name === 'open_report'));

  let opened;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((done) => setTimeout(done, 5000));
    opened = await call('open_report', { link: EXAMPLE });
    if (!opened.isError) break;
  }
  assert.ok(!opened.isError, opened.text);
  assert.match(opened.text, /^Report example /m);
  const events = await call('get_events', { id: 'example' });
  assert.match(events.text, /^#1 t=/m);

  if (!command) {
    // Its temporary folder and its paths, as this system writes them.
    const replay = await call('get_replay', { id: 'example' });
    const file = /^File: (.+)$/m.exec(replay.text)?.[1];
    assert.ok(file && existsSync(file), replay.text);
    // The example comes from another app: git ran and did not find its commit in this checkout.
    const changes = await call('get_changes', { id: 'example' });
    assert.match(changes.text, /^Commit [0-9a-f]+ is not in /m);
  }
  assert.equal(await server.close(), 0);
  console.log(
    `@nabrila/mcp ${version}: ${tools.length} tools, the example opens (${process.platform} ${process.arch}, Node ${process.version}${command ? `, ${command.join(' ')}` : ''})`
  );
} finally {
  server?.kill();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
