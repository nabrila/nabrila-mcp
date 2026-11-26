// Bundles the server and the shared engine modules (engine/, a link to src/lib/engine in the
// monorepo and a copy in the public mirror) into one file,
// so the viewer and this server read reports with the same code.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // The SDK and zod stay as installed dependencies; only our code and the engine are bundled.
  packages: 'external',
  banner: { js: '#!/usr/bin/env node' },
  legalComments: 'none',
  logLevel: 'info',
});
