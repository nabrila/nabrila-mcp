/**
 * A cURL command for a captured request. Every value comes from someone else's phone, so the
 * command is built for bash, zsh and fish only: PowerShell and `cmd.exe` quote differently and
 * the viewer says so next to the button (AUD-09).
 */
import { HEADER_NAME, type HttpEvent } from './report-schema';

/**
 * Quotes one argument the same way for bash, zsh and fish. Text goes inside single quotes, and
 * each `'` and `\` goes outside them escaped with a backslash: inside single quotes fish still
 * reads `\'` and `\\` as escapes while bash and zsh do not, so no backslash is ever left inside.
 */
export function shellQuote(value: string): string {
  if (value === '') return "''";
  return value
    .split(/(['\\])/)
    .filter((part) => part !== '')
    .map((part) => (part === "'" || part === '\\' ? `\\${part}` : `'${part}'`))
    .join('');
}

const METHOD = /^[A-Z]{1,16}$/;
/** Only http and https, and nothing a shell or curl could read as a second line. */
const SAFE_URL = /^https?:\/\/[^\s\p{Cc}]+$/iu;
/** Everything up to the last `@` of the authority (before any `/`, `?` or `#`). */
const USER_INFO = /^(https?:\/\/)[^/?#]*@/i;

/**
 * Null when the request cannot be replayed safely: a method that is not a plain word, or a URL
 * that is not http(s) or holds a line break or a space.
 */
export function buildCurl(
  request: Pick<HttpEvent, 'method' | 'sanitizedUrl' | 'reqHeaders' | 'reqBodyPreview'>
): string | null {
  if (!METHOD.test(request.method) || !SAFE_URL.test(request.sanitizedUrl)) return null;
  // A `user:password@` in the URL is a credential: it never goes into a command to paste.
  const url = request.sanitizedUrl.replace(USER_INFO, '$1');
  // `--url` keeps the URL from being read as an option (`-o ~/.bashrc`), `--proto` refuses
  // file:// and friends after a redirect, and `--globoff` keeps `[1-65535]` or `{a,b}` in the
  // URL from turning one request into thousands.
  const parts = [
    'curl',
    '--globoff',
    '--proto',
    shellQuote('=http,https'),
    '-X',
    shellQuote(request.method),
    '--url',
    shellQuote(url),
  ];
  for (const [name, value] of request.reqHeaders) {
    if (!HEADER_NAME.test(name)) continue;
    parts.push('-H', shellQuote(`${name}: ${value.replace(/[\r\n]+/g, ' ')}`));
  }
  if (request.reqBodyPreview !== null) parts.push('--data-raw', shellQuote(request.reqBodyPreview));
  return parts.join(' ');
}
