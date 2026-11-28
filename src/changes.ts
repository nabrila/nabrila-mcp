/**
 * What changed in the code since the build the tester used. The SDK keeps the commit of the
 * build (`--dart-define=NABRILA_COMMIT=$(git rev-parse HEAD)`), and this runs `git` in the
 * developer's own checkout: nothing about the repository leaves this machine.
 */
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { visibleText } from '../engine/safe-text.ts';
import { ReportError } from './errors.ts';
import type { RunCommand, RunResult } from './symbolize.ts';

/** Enough for an agent to read; a longer list or diff is cut with a note. */
const MAX_COMMITS_AFTER = 40;
const MAX_COMMITS_BEFORE = 10;
const MAX_STAT_CHARS = 8_000;
const MAX_DIFF_CHARS = 40_000;
const LOG_FORMAT = '--format=%h %ad %an: %s';

export const COMMIT_HINT =
  'Build the app for testers with `--dart-define=NABRILA_COMMIT=$(git rev-parse HEAD)` so each report carries the commit it was built from.';

/** What a build can carry as its commit: hex only, so it can never be read as an option. */
const COMMIT_SHAPE = /^[0-9a-f]{7,40}$/;

const cut = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max)}\n… (cut at ${max} characters)` : value;

/**
 * Runs `git` with the repository's own config unable to start programs: no fsmonitor hook here,
 * and callers pass `--no-ext-diff --no-textconv` to anything that could render a diff.
 */
async function git(run: RunCommand, repo: string, args: string[]): Promise<RunResult> {
  try {
    return await run('git', ['-c', 'core.fsmonitor=false', ...args], repo);
  } catch {
    throw new ReportError(
      'git_missing',
      'The `git` command was not found. Install git and make sure it is on the PATH of the program that runs this MCP server.'
    );
  }
}

/** The real path of `repo`, only when it is `base` or a folder inside it. */
async function confinedRepo(base: string, repo: string): Promise<string> {
  const root = await realpath(resolve(base)).catch(() => resolve(base));
  const wanted = resolve(root, repo);
  const info = await stat(wanted).catch(() => null);
  if (!info) {
    throw new ReportError('repo_missing', `The folder ${wanted} does not exist.`);
  }
  if (!info.isDirectory()) {
    throw new ReportError('repo_missing', `${wanted} is not a folder.`);
  }
  const real = await realpath(wanted);
  const rel = relative(root, real);
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
    throw new ReportError(
      'repo_outside',
      `${wanted} is outside the folder this server runs in (${root}), so it was not read. Start the MCP server from the app's folder, or pass a folder inside it.`
    );
  }
  return real;
}

export type ChangesOptions = {
  run: RunCommand;
  /** The folder the server runs in: the default checkout, and the limit for `repo`. */
  base: string;
  /** The checkout to read, relative to `base` or inside it; `base` itself by default. */
  repo?: string;
  /** Only the diff of this path (a file or folder of the repository). */
  path?: string;
};

/** Commits and files changed between the tester's build and the current `HEAD`. */
export async function changesSince(commit: string, options: ChangesOptions): Promise<string> {
  if (!COMMIT_SHAPE.test(commit)) {
    throw new ReportError(
      'unknown_commit',
      'The commit in this report is not a git commit id (7 to 40 hex characters), so it was not used.'
    );
  }
  const repo = await confinedRepo(options.base, options.repo ?? '.');
  const inside = await git(options.run, repo, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    throw new ReportError(
      'not_a_repo',
      `${repo} is not a git checkout. Pass repo= with the folder of the app's repository.`
    );
  }
  const known = await git(options.run, repo, ['cat-file', '-e', `${commit}^{commit}`]);
  if (known.code !== 0 && /ambiguous/i.test(`${known.stderr}\n${known.stdout}`)) {
    throw new ReportError(
      'ambiguous_commit',
      `The short commit ${commit} matches more than one object in ${repo}, so it cannot be told apart. Ask for a build made with the full commit (\`git rev-parse HEAD\`).`
    );
  }
  if (known.code !== 0) {
    throw new ReportError(
      'unknown_commit',
      `Commit ${commit} is not in ${repo}. Run \`git fetch\` (the build may come from a branch you do not have) or pass repo= with the right checkout.`
    );
  }

  const head = (await git(options.run, repo, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
  const after = await git(options.run, repo, [
    'log',
    '--no-merges',
    '--no-ext-diff',
    '--no-textconv',
    '--date=short',
    LOG_FORMAT,
    `-n${MAX_COMMITS_AFTER + 1}`,
    '--end-of-options',
    `${commit}..HEAD`,
  ]);
  const before = await git(options.run, repo, [
    'log',
    '--no-merges',
    '--no-ext-diff',
    '--no-textconv',
    '--date=short',
    LOG_FORMAT,
    `-n${MAX_COMMITS_BEFORE}`,
    '--end-of-options',
    commit,
  ]);
  const stat = await git(options.run, repo, [
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--stat=120',
    '--end-of-options',
    commit,
    'HEAD',
  ]);

  const afterLines = after.stdout.split('\n').filter(Boolean);
  const out: string[] = [
    `The tester's build came from commit ${commit.slice(0, 12)}; this checkout is at ${head || 'HEAD'}.`,
    '',
  ];
  if (!afterLines.length) {
    out.push('No commits since that build: the bug is in the code as it is now.');
  } else {
    out.push(
      `Commits since that build (newest first${afterLines.length > MAX_COMMITS_AFTER ? `, first ${MAX_COMMITS_AFTER}` : ''}); one of them may already touch or fix the bug:`,
      ...afterLines.slice(0, MAX_COMMITS_AFTER).map((line) => `  ${line}`)
    );
  }
  const beforeLines = before.stdout.split('\n').filter(Boolean);
  if (beforeLines.length) {
    out.push(
      '',
      'The last commits in that build (the bug may come from one of them):',
      ...beforeLines.map((line) => `  ${line}`)
    );
  }
  if (stat.stdout.trim()) {
    out.push('', 'Files changed since that build:', cut(stat.stdout.trimEnd(), MAX_STAT_CHARS));
  }
  if (options.path) {
    const diff = await git(options.run, repo, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--end-of-options',
      commit,
      'HEAD',
      '--',
      options.path,
    ]);
    out.push(
      '',
      diff.stdout.trim()
        ? `Diff of ${options.path} since that build:\n${cut(diff.stdout.trimEnd(), MAX_DIFF_CHARS)}`
        : `${options.path} did not change since that build.`
    );
  }
  // Commit messages and diffs are someone's text too: no invisible or reordering characters.
  return visibleText(out.join('\n'));
}
