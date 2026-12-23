/**
 * A request of a report as a developer reads it: the class and the standard phrase of its
 * status, where it sits among the other requests, and its body made readable. Pure: no DOM,
 * no Svelte.
 */

import type { HttpEvent } from './report-schema';
import { startOf } from './timeline-story';

/** What kind of answer it got; `none` when no answer arrived. */
export type StatusClass = 'ok' | 'redirect' | 'client' | 'server' | 'none';

export function statusClass(code: number | null): StatusClass {
  if (code === null) return 'none';
  if (code >= 500) return 'server';
  if (code >= 400) return 'client';
  if (code >= 300) return 'redirect';
  return 'ok';
}

/** The reason phrase of RFC 9110 for the usual codes; a protocol term, never translated. */
const PHRASES: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export const statusPhrase = (code: number | null): string | null =>
  code === null ? null : (PHRASES[code] ?? null);

/** What it came to, in English, for the agent and the Markdown. */
export function statusText({ statusCode, pending }: HttpEvent): string {
  if (statusCode === null) return pending ? 'no answer yet' : 'no answer';
  return pending ? `${statusCode}, still arriving` : String(statusCode);
}

/** From when the first request left to when the last answer came, in ms of the session. */
export type NetworkSpan = { from: number; to: number };

export function networkSpan(events: readonly HttpEvent[]): NetworkSpan | null {
  if (events.length === 0) return null;
  // When each began, as the rows say it: a request already on its way at the start begins at 0.
  const from = Math.min(...events.map(startOf));
  const to = Math.max(...events.map((e) => e.tMs));
  // A single instant request still gets a span to be drawn on.
  return { from, to: Math.max(to, from + 1) };
}

/** Where a request sits on the span, as shares of its length (0 to 1). */
export function spanShare(event: HttpEvent, span: NetworkSpan): { left: number; width: number } {
  const length = span.to - span.from;
  const start = startOf(event);
  return { left: clamp((start - span.from) / length), width: clamp((event.tMs - start) / length) };
}

const clamp = (share: number): number => Math.min(1, Math.max(0, share));

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const JSON_STRING = /"(?:[^"\\]|\\.)*"/g;
/** 16 digits or more in a row, outside any string: past what a double keeps exactly. */
const LONG_NUMBER = /\d{16,}/;

/**
 * A body that is a JSON object or array, read so the viewer can show it as a tree; null for
 * anything else, a bare value, or a preview cut short (the viewer then shows it as it came).
 */
export function jsonBody(text: string): JsonValue[] | { [key: string]: JsonValue } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  // A number this long would come back rounded (an id past 2^53): the body stays as it came.
  if (LONG_NUMBER.test(trimmed.replace(JSON_STRING, '""'))) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value !== null && typeof value === 'object'
      ? (value as { [key: string]: JsonValue })
      : null;
  } catch {
    return null;
  }
}

/** A leaf as it goes to the clipboard: a string without its quotes, anything else as JSON. */
export function jsonLeafText(value: JsonValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** The URL cut where the app hid a value, so the viewer can mark each `[REDACTED]`. */
export function redactedParts(url: string): { text: string; hidden: boolean }[] {
  return url
    .split(/(\[REDACTED\])/)
    .filter((text) => text !== '')
    .map((text) => ({ text, hidden: text === '[REDACTED]' }));
}

/** All a request holds as plain text: what the browser's own search finds in a closed row. */
export function plainText(event: HttpEvent): string {
  const headers = [...event.reqHeaders, ...event.resHeaders].map(
    ([name, value]) => `${name}: ${value}`
  );
  return [event.sanitizedUrl, ...headers, event.reqBodyPreview, event.resBodyPreview]
    .filter(Boolean)
    .join('\n');
}
