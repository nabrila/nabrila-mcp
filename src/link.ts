/**
 * Reads a report link (`https://nabrila.com/r/<id>#k=<key>`). The key stays in this process:
 * the download URL built here carries only the id.
 */
import { keyFromHash } from '../engine/report-link.ts';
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
};

/** Plain http only for a Nabrila running on this machine. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const badLink = (why: string) =>
  new ReportError('bad_link', `That is not a Nabrila report link: ${why}. Expected ${LINK_SHAPE}.`);

export function parseReportLink(input: string): ReportLink {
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

  const match = /^\/r\/([^/]+)\/?$/.exec(url.pathname);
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
  return { id, origin: url.origin, key, downloadUrl };
}

/** True when the text looks like a link rather than a bare id. */
export const looksLikeLink = (text: string): boolean => /^\s*<?https?:\/\//i.test(text);
