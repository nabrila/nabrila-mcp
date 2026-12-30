/**
 * Reads a report link (`https://nabrila.com/r/<id>#k=<key>`). The key stays in this process:
 * the download URL built here carries only the id.
 */
import { keyFromHash, mayStillArrive } from '../engine/report-link.ts';
import {
  EXAMPLE_REPORT_FILE,
  EXAMPLE_REPORT_ID,
  EXAMPLE_REPORT_KEY,
  isReportId,
} from '../engine/report-rules.ts';
import { LINK_SHAPE, ReportError } from './errors.ts';

export type ReportLink = {
  id: string;
  origin: string;
  /** base64url key from the fragment; null when the link has none. */
  key: string | null;
  /** Where the encrypted file is downloaded from: no fragment, no key. */
  downloadUrl: string;
  /** Shared as it was sent, so a report that is not there may still arrive. */
  fresh: boolean;
};

/** Plain http only for a Nabrila running on this machine. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The only public origin whose links are opened, unless `NABRILA_ORIGIN` adds one. */
const NABRILA_ORIGIN = 'https://nabrila.com';

/** The origin the person added with `NABRILA_ORIGIN` (a self-hosted Nabrila), or null. */
function extraOrigin(env: Record<string, string | undefined>): string | null {
  const raw = env.NABRILA_ORIGIN?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = LOCAL_HOSTS.has(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const badLink = (why: string) =>
  new ReportError(`That is not a Nabrila report link: ${why}. Expected ${LINK_SHAPE}.`);

export function parseReportLink(
  input: string,
  env: Record<string, string | undefined> = process.env
): ReportLink {
  // Links pasted from Markdown or chat often come wrapped in <…> or quotes.
  const text = input.trim().replace(/^[<"'(]+|[>"')]+$/g, '');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw badLink('it is not a URL');
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw badLink('only https links are opened (plain http only for localhost)');
  }
  if (url.username || url.password) throw badLink('it carries a user name or password');
  // The download goes to the link's own origin, so a link can name only a Nabrila the person
  // trusts: the public one, this machine, or the one set in NABRILA_ORIGIN.
  if (url.origin !== NABRILA_ORIGIN && !local && url.origin !== extraOrigin(env)) {
    throw badLink(
      `only links to ${NABRILA_ORIGIN} and localhost are opened (set NABRILA_ORIGIN to add your own Nabrila)`
    );
  }

  // The page of the example report lives under a language (`/en/r/example`); the links the SDK
  // makes do not.
  const match = /^(?:\/(?:en|es|pt))?\/r\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) throw badLink('the path is not /r/<id>');
  let id: string;
  try {
    id = decodeURIComponent(match[1] ?? '');
  } catch {
    throw badLink('the report id is malformed');
  }
  const example = id === EXAMPLE_REPORT_ID;
  if (!example && !isReportId(id)) throw badLink('the report id is malformed');

  const key = keyFromHash(url.hash) ?? (example ? EXAMPLE_REPORT_KEY : null);
  const downloadUrl = example
    ? `${url.origin}${EXAMPLE_REPORT_FILE}`
    : `${url.origin}/api/v1/reports/${encodeURIComponent(id)}`;
  const fresh = mayStillArrive(id, url.hash, Date.now());
  return { id, origin: url.origin, key, downloadUrl, fresh };
}

/** True when the text looks like a link rather than a bare id. */
export const looksLikeLink = (text: string): boolean => /^\s*<?https?:\/\//i.test(text);
