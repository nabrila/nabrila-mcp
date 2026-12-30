// Bundles the server, the shared engine modules (engine/, a link to src/lib/engine in the monorepo
// and a copy in the public mirror) and the libraries they use into one file. The viewer and this
// server read reports with the same code, and `npx` downloads one package instead of about 100.
//
//   node build.mjs [folder]     dist/ when no folder is given
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const outdir = process.argv[2] ?? 'dist';

const { metafile } = await build({
  entryPoints: ['src/index.ts'],
  outfile: join(outdir, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: { js: '#!/usr/bin/env node' },
  // Not minified: a stack trace keeps the names of the functions. The licenses go in their own file.
  legalComments: 'none',
  metafile: true,
  logLevel: 'info',
});

/** Folder of each library with code in the bundle, `node_modules/zod`. esbuild writes `/` on every system. */
const libraries = new Set(
  Object.values(metafile.outputs)
    .flatMap(({ inputs }) => Object.entries(inputs))
    .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
    .flatMap(([path]) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path) ?? [])
);

// Their licenses ask for the text to travel with the code. A library without one stops the build.
const licenses = [...libraries].sort().map((folder) => {
  const { name, version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  const files = readdirSync(folder).filter((file) => /^(licen[cs]e|notice)/i.test(file));
  if (!files.length) throw new Error(`${name} is in the bundle and has no license file`);
  const texts = files.sort().map((file) => readFileSync(join(folder, file), 'utf8').trim());
  return [`${name} ${version} (${license})`, ...texts].join('\n\n');
});
writeFileSync(
  join(outdir, 'THIRD-PARTY-LICENSES.txt'),
  `index.js includes code of these libraries, each one under its own license.\n\n${licenses.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`
);
