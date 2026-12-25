/**
 * Turns an obfuscated Flutter release stack trace back into file:line frames with
 * `flutter symbolize --debug-info=<symbols> --input=<trace> --output=<file>`. The symbols file
 * comes from building the app with `--split-debug-info=<dir>` (and usually `--obfuscate`).
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ReportError } from './errors.ts';

export type RunResult = { code: number; stdout: string; stderr: string };
/**
 * Runs a program without a shell, in `cwd` (Flutter drops crash logs in its working folder);
 * rejects with an `ENOENT` code when it is not installed.
 */
export type RunCommand = (file: string, args: string[], cwd: string) => Promise<RunResult>;

const TIMEOUT_MS = 120_000;

export const runCommand: RunCommand = (file, args, cwd) =>
  new Promise((done, fail) => {
    execFile(
      file,
      args,
      { cwd, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          fail(error);
          return;
        }
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        done({ code, stdout: String(stdout), stderr: String(stderr) });
      }
    );
  });

const BUILD_HINT =
  "Build the release with `flutter build <apk|appbundle|ipa> --obfuscate --split-debug-info=<dir>` and pass the matching `app.<platform>-<arch>.symbols` file from that folder (same build as the tester's app).";

/** The symbols file to use: the path itself, or the only `.symbols` file in a folder. */
async function symbolsFile(path: string): Promise<string> {
  const full = resolve(path);
  const info = await stat(full).catch(() => null);
  if (!info) {
    throw new ReportError(`Symbols file not found: ${full}. ${BUILD_HINT}`);
  }
  if (!info.isDirectory()) return full;
  const found = (await readdir(full)).filter((name) => name.endsWith('.symbols'));
  if (found.length === 1) return join(full, found[0]!);
  if (!found.length) {
    throw new ReportError(`No .symbols file in ${full}. ${BUILD_HINT}`);
  }
  throw new ReportError(
    `Several symbols files in ${full}; pass the one for the tester's device architecture: ${found.join(', ')}.`
  );
}

/** Dart's non-symbolic traces have `abs <hex> virt <hex>` frames; a readable trace has none. */
export const looksObfuscated = (trace: string): boolean => /\babs [0-9a-f]+\b/.test(trace);

export async function symbolizeTrace(
  trace: string,
  debugInfoPath: string,
  options: { run: RunCommand; tmpRoot: string }
): Promise<string> {
  const symbols = await symbolsFile(debugInfoPath);
  await mkdir(options.tmpRoot, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(options.tmpRoot, 'symbolize-'));
  try {
    const input = join(dir, 'trace.txt');
    const output = join(dir, 'symbolized.txt');
    await writeFile(input, trace, { mode: 0o600 });
    // A batch file needs cmd on Windows. Nothing supplied by the caller goes into its command.
    const windows = process.platform === 'win32';
    if (windows) await copyFile(symbols, join(dir, 'app.symbols'));
    let result: RunResult;
    try {
      result = windows
        ? await options.run(
            process.env.ComSpec || 'cmd.exe',
            [
              '/d',
              '/s',
              '/c',
              'flutter.bat',
              'symbolize',
              '--debug-info=app.symbols',
              '--input=trace.txt',
              '--output=symbolized.txt',
            ],
            dir
          )
        : await options.run(
            'flutter',
            ['symbolize', `--debug-info=${symbols}`, `--input=${input}`, `--output=${output}`],
            dir
          );
    } catch {
      throw new ReportError(
        'The `flutter` command was not found. Install Flutter (https://docs.flutter.dev/get-started/install) and make sure `flutter` is on the PATH of the program that runs this MCP server.'
      );
    }
    if (result.code !== 0) {
      // Flutter's crash output ends with a huge prefilled issue URL: keep the first lines only.
      const why = (result.stderr || result.stdout)
        .split('\n')
        // The crash log it mentions lives in the scratch folder, removed below.
        .filter((line) => line.trim() && !/crash report has been written/i.test(line))
        .slice(0, 3)
        .map((line) => (line.length > 300 ? `${line.slice(0, 300)}…` : line))
        .join('\n');
      throw new ReportError(
        `flutter symbolize failed (exit ${result.code}). Check that the symbols match the exact build the tester used.\n${why}`
      );
    }
    const text = await readFile(output, 'utf8').catch(() => result.stdout);
    return text.trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
