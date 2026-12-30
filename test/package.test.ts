/** The published package: one file that needs nothing else installed, so `npx` starts it fast. */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, exampleReport, serve, textOf } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('the published package', () => {
  let built = '';
  let code = '';

  beforeAll(async () => {
    // Outside the repository: no node_modules in it or above it.
    built = await mkdtemp(join(tmpdir(), 'nabrila-mcp-package-'));
    await promisify(execFile)(process.execPath, ['build.mjs', built], { cwd: root });
    code = await readFile(join(built, 'index.js'), 'utf8');
  });
  afterAll(() => rm(built, { recursive: true, force: true }));

  it('asks npm for no other package', async () => {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      expect(manifest[field] ?? {}, field).toEqual({});
    }
    expect(manifest.files).toEqual(['dist']);
  });

  it('imports only what comes with Node', () => {
    const imported = [...code.matchAll(/^(?:import|export)\b[^'"\n]*["']([^"'\n]+)["'];$/gm)].map(
      (match) => match[1]!
    );
    expect(imported).toContain('node:path');
    expect(imported.filter((name) => !name.startsWith('node:'))).toEqual([]);
    // What esbuild leaves for a `require` it could not resolve; it throws when it runs.
    expect(code).not.toMatch(/__require\(["']/);
  });

  it('starts with a line that npm turns into a command on every system', () => {
    // npm reads it to write `nabrila-mcp.cmd` on Windows; a `\r` in it breaks the other systems.
    expect(code.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(code).not.toContain('\r');
  });

  it('carries the license of every library in it', async () => {
    const licenses = await readFile(join(built, 'THIRD-PARTY-LICENSES.txt'), 'utf8');
    // esbuild names the source of each part: `// node_modules/zod/v4/core/core.js`.
    const names = new Set(
      [...code.matchAll(/^\s*\/\/ \S*node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//gm)].map((m) => m[1]!)
    );
    expect(names).toContain('@modelcontextprotocol/sdk');
    expect(names).toContain('zod');
    // At the version of the lockfile, which is the file Dependabot watches.
    const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
    for (const name of names) {
      const { version } = lock.packages[`node_modules/${name}`];
      expect(licenses).toContain(`\n${name} ${version} (`);
    }
  });

  it('fails the audit for a vulnerability in a library, and when npm does not answer', async () => {
    let status = 200;
    let known: Record<string, unknown[]> = {};
    let asked: Record<string, string[]> = {};
    const npm = createServer((request, response) => {
      let body = '';
      request.on('data', (data) => (body += data));
      request.on('end', () => {
        asked = JSON.parse(body);
        response.writeHead(status).end(JSON.stringify(known));
      });
    });
    await new Promise<void>((ready) => npm.listen(0, '127.0.0.1', ready));
    const { port } = npm.address() as AddressInfo;
    const env = { ...process.env, npm_config_registry: `http://127.0.0.1:${port}/` };
    const audit = () =>
      promisify(execFile)(process.execPath, ['audit-bundle.mjs', built], { cwd: root, env });
    try {
      expect((await audit()).stdout).toContain('No known vulnerability');
      expect(Object.keys(asked)).toContain('@modelcontextprotocol/sdk');
      const [version] = asked.zod!;
      expect(version).toMatch(/^\d+\.\d+\.\d+/);
      known = { zod: [{ severity: 'low', title: 'A made-up one', url: 'https://example.com' }] };
      await expect(audit()).rejects.toMatchObject({
        stderr: expect.stringContaining(`zod ${version}: low, A made-up one`),
      });
      known = {};
      status = 503;
      await expect(audit()).rejects.toMatchObject({ stderr: expect.stringContaining('(503)') });
    } finally {
      npm.close();
    }
  });

  it('starts alone and answers like the server of these tests', async () => {
    const web = createServer((_, response) => response.end(exampleReport));
    await new Promise<void>((ready) => web.listen(0, '127.0.0.1', ready));
    const alone = await mkdtemp(join(tmpdir(), 'nabrila-mcp-alone-'));
    const client = new Client({ name: 'test', version: '0' });
    try {
      await cp(join(built, 'index.js'), join(alone, 'index.js'));
      await writeFile(join(alone, 'package.json'), '{"type":"module"}');
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [join(alone, 'index.js')],
          cwd: alone,
        })
      );
      const inside = await connect({ fetch: serve(exampleReport).fetch });
      expect(await client.listTools()).toEqual(await inside.client.listTools());

      const { port } = web.address() as AddressInfo;
      const args = { link: `http://127.0.0.1:${port}/en/r/example` };
      const opened = (await client.callTool({
        name: 'open_report',
        arguments: args,
      })) as CallToolResult;
      expect(opened.isError).toBeFalsy();
      expect(textOf(opened)).toBe(textOf(await inside.call('open_report', args)));
      // The schemas of the tools still check what the client sends.
      const wrong = { id: 'example', kind: 'nothing' };
      expect(await client.callTool({ name: 'get_events', arguments: wrong })).toEqual(
        await inside.call('get_events', wrong)
      );
    } finally {
      await client.close();
      web.close();
      await rm(alone, { recursive: true, force: true });
    }
  });
});
