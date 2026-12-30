// Asks npm's advisory database about the libraries inside the bundle, at the versions it carries.
// `npm audit` of the package a user installs has nothing to look at: they are not dependencies.
// Any known vulnerability ends with an error, and so does a list or an answer it cannot read.
//
//   node audit-bundle.mjs [folder]     dist/ when no folder is given; also that of an installed copy
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REGISTRY = (process.env.npm_config_registry ?? 'https://registry.npmjs.org').replace(
  /\/$/,
  ''
);

// build.mjs writes one part per library, and each one starts with `zod 4.6.7 (MIT)`.
const text = readFileSync(join(process.argv[2] ?? 'dist', 'THIRD-PARTY-LICENSES.txt'), 'utf8');
const libraries = text
  .slice(text.indexOf('\n\n') + 2)
  .split(`\n\n${'-'.repeat(80)}\n\n`)
  .map((part) => {
    const [line] = part.split('\n', 1);
    const found = /^(\S+) (\d+\.\d+\.\S+) \(.+\)$/.exec(line);
    if (!found) throw new Error(`This is not a library and its version: ${line}`);
    return { name: found[1], version: found[2] };
  });

const response = await fetch(`${REGISTRY}/-/npm/v1/security/advisories/bulk`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(Object.fromEntries(libraries.map((l) => [l.name, [l.version]]))),
  signal: AbortSignal.timeout(60_000),
});
if (!response.ok) throw new Error(`npm did not answer about vulnerabilities (${response.status})`);
const advisories = await response.json();

console.log(`In the bundle: ${libraries.map((l) => `${l.name} ${l.version}`).join(', ')}`);
let known = 0;
for (const { name, version } of libraries) {
  for (const { severity, title, url } of advisories[name] ?? []) {
    known++;
    console.error(`${name} ${version}: ${severity}, ${title} (${url})`);
  }
}
if (known) {
  console.error(
    'Update the library in packages/nabrila-mcp and release a new version of @nabrila/mcp.'
  );
  process.exitCode = 1;
} else {
  console.log('No known vulnerability in them.');
}
