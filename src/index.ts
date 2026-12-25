/** Entry point: the Nabrila MCP server over stdio, for Claude Code, Cursor and other clients. */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.ts';
import { runCommand } from './symbolize.ts';

const server = createServer({
  fetch: (url, init) => fetch(url, init),
  tmpRoot: await mkdtemp(join(tmpdir(), 'nabrila-mcp-')),
  run: runCommand,
  cwd: process.cwd(),
});

await server.connect(new StdioServerTransport());
