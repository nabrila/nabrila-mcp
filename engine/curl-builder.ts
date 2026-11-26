/** A cURL command for a captured request, with POSIX single-quote escaping of every argument. */
import type { HttpEvent } from './report-schema';

/** `'` cannot appear inside single quotes, so it closes them, adds `\'` and reopens them. */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

export function buildCurl(
  request: Pick<HttpEvent, 'method' | 'sanitizedUrl' | 'reqHeaders' | 'reqBodyPreview'>
): string {
  // The URL comes from someone else's phone. Quoting alone does not stop curl from reading
  // `-o ~/.bashrc` as an option, so it goes after `--url`; `--proto` refuses file:// and friends.
  const parts = [
    'curl',
    '--proto',
    shellQuote('=http,https'),
    '-X',
    shellQuote(request.method),
    '--url',
    shellQuote(request.sanitizedUrl),
  ];
  for (const [name, value] of request.reqHeaders) {
    parts.push('-H', shellQuote(`${name}: ${value}`));
  }
  if (request.reqBodyPreview !== null) parts.push('--data-raw', shellQuote(request.reqBodyPreview));
  return parts.join(' ');
}
